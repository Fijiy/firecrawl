// Firecrawl's browser service, Kenward's version: what Firecrawl asks to open
// a page. It opens it the way a person's browser would. It is stealth-browser,
// a Chromium built from Clearcote that shows sites one coherent Windows machine
// from its C++ engine (persona.mjs), with a screen of its own (Xvfb, a screen in
// memory, screen.mjs), driven by Patchright, which keeps the marks of a program
// driving it out of the page. Where the stealth-browser image isn't there (an
// ARM chip, as a Mac's Docker has, or a computer that can't get the image), it
// is the Chromium that Patchright brings. Its profiles last as long as their
// folder, so a site's "you're not a robot" cookie is kept, as a person's
// browser keeps it.
//
// It answers as Firecrawl's own browser service (apps/playwright-service-ts)
// does, so Firecrawl uses it unchanged (PLAYWRIGHT_MICROSERVICE_URL):
//
//   POST /scrape  {url, wait_after_load?, timeout?, headers?, check_selector?, skip_tls_verification?,
//                  show_more?, optional?}
//              -> {content, pageStatusCode, contentType, url, pageError?, robotCheck, shownMore?, budgetUsed?}
//   GET  /health  -> {status, maxConcurrentPages, activePages}
//
// The fields past Firecrawl's own are this fork's: `show_more` opens a page's
// folded parts before it is read (expand.mjs); `optional` marks a visit that
// may be left out when its site's budget is used up (pace.mjs), answered with
// `budgetUsed`; `robotCheck` says a robot check still stood in place of the
// page when it was handed on.
//
// A robot check is stealth-checks' (checks.mjs): it waits for one that clears
// by itself, presses Cloudflare's box or a check's "Continue" button as a
// person would, reloads once a check that sits there, and hands on the page
// that came after the check, with that page's status. A check that cleared onto
// another page than the one asked for (Amazon's leaves its front page) has the
// asked one opened again, once. A check that doesn't clear is handed on as it
// is, with the status it came with, and `robotCheck`. It never signs in, and a
// puzzle is sent only to a solver the operator runs and named.
//
// Out through the proxies that stealth-browser's proxy router in the same
// container keeps (BROWSER_GATE, its forward proxy; router.mjs): before each
// page it asks the router which proxy that page's site goes through, and opens
// the page in a browser kept for that proxy, with a profile and a machine of its
// own. So every connection a page makes leaves from one address, and a site's
// cookies stay with the address it gave them to. With no proxies there is one
// browser, whose connections the router sends straight to each site. When a
// site refuses a page through a proxy, it tells the router, which moves the site
// on to the next. Every address is checked first (guard.mjs): a page never
// reaches the computer it runs on, the home network or a Tailscale network.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { chromium } from 'patchright';
import { checkStep, loadChecks } from './checks.mjs';
import { expandFolded } from './expand.mjs';
import { guardedLookup, startGuard } from './guard.mjs';
import { pacer } from './pace.mjs';
import { fingerprintSeed, STEALTH_LEFT_OUT, stealthArgs } from './persona.mjs';
import { gateFor, refusedThrough, routeFor, tellBlocked } from './router.mjs';
import { clearStaleScreen, isRunning, screenHolder } from './screen.mjs';
import { settingsFrom } from './settings.mjs';

const settings = settingsFrom(process.env);
const log = (...words) => console.log(new Date().toISOString(), ...words);

/** Visits to sites that block an address seen too often (pace.mjs). */
const pace = pacer();

const PORT = settings.port;
const MOST_PAGES = settings.mostPages;
const PROFILES = settings.profiles;
const GATE = settings.gate;
/** A proxy's browser that has opened no page for this long is closed. The one with no proxy stays. */
const IDLE_FOR = 10 * 60_000;
/** stealth-browser, where its image put it; otherwise null, and the Chromium Patchright brings. */
const STEALTH = settings.stealthChrome && existsSync(settings.stealthChrome) ? settings.stealthChrome : null;
/** How long a robot check may take to clear. In tests on 2026-11-26 Cloudflare's took about 6 seconds by itself. */
const CHECK_MAY_TAKE = settings.checkWait;
const MOST_ASKED = 64 * 1024;

/** The robot check step: stealth-checks from stealth-browser's image, or a wait for Cloudflare's check where it isn't there. */
const checks = checkStep({ loaded: await loadChecks({ dir: settings.checksDir }), solverUrl: settings.solverUrl, solverKey: settings.solverKey, log });

/**
 * The screen in memory the browser draws on: a browser with no screen is the
 * easiest kind to tell from a person's. The stealth-browser image has started
 * one already; otherwise it is started here. Either way, when it ends the
 * program ends, and Docker starts the container again.
 */
function startScreen() {
  if (process.env.DISPLAY && process.env.DISPLAY !== ':99') return;
  process.env.DISPLAY = ':99';
  if (clearStaleScreen()) {
    const holder = screenHolder();
    setInterval(() => {
      if (isRunning(holder)) return;
      log('The screen ended.');
      process.exit(1);
    }, 5_000).unref();
    return;
  }
  const screen = spawn('Xvfb', [':99', '-screen', '0', '1920x1080x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  screen.on('exit', (code) => {
    log(`The screen ended (${code}).`);
    process.exit(1);
  });
}
startScreen();

/** Each browser by the way it goes out: `direct`, or a proxy's id. */
const browsers = new Map();

/** The browser for a way out, started when first needed and started again if it ends. */
function browser(route = 'direct') {
  const known = browsers.get(route) ?? { context: null, starting: null, open: 0, usedAt: Date.now() };
  browsers.set(route, known);
  known.usedAt = Date.now();
  if (known.context) return Promise.resolve(known.context);
  known.starting ??= (async () => {
    // The screen takes a moment to be ready to draw on.
    for (let tries = 0; process.env.DISPLAY === ':99' && !existsSync('/tmp/.X11-unix/X99') && tries < 50; tries += 1) await wait(100);
    const guard = await startGuard({ log, gate: gateFor(GATE, route) });
    const profile = join(PROFILES, route === 'direct' ? 'direct' : `through-${route}`);
    mkdirSync(profile, { recursive: true });
    // A profile left locked by a browser that didn't end cleanly would keep the next from starting.
    for (const lock of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) rmSync(join(profile, lock), { force: true });
    const opened = await chromium.launchPersistentContext(profile, {
      ...(STEALTH ? { executablePath: STEALTH, ignoreDefaultArgs: STEALTH_LEFT_OUT } : {}),
      headless: false,
      viewport: null,
      proxy: { server: `http://127.0.0.1:${guard.port}` },
      args: [
        '--window-size=1920,1080',
        // Docker gives /dev/shm 64 MB, which a big page outgrows. Sites can't see this.
        '--disable-dev-shm-usage',
        // Calls and video chats (WebRTC) would go around the address guard.
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        // The machine sites see: one of its own for each profile.
        ...(STEALTH ? stealthArgs(fingerprintSeed(profile)) : []),
      ],
    });
    opened.on('close', () => {
      log(route === 'direct' ? 'The browser ended.' : 'A proxy’s browser ended.');
      known.context = null;
      known.starting = null;
      guard.close();
    });
    // The first tab, which a persistent profile always opens, stays empty.
    known.context = opened;
    log(`Started ${STEALTH ? 'stealth-browser' : 'Chromium'} ${opened.browser()?.version() ?? ''}${route === 'direct' ? '' : ' for a proxy'}`.trim());
    return opened;
  })().catch((error) => {
    known.starting = null;
    throw error;
  });
  return known.starting;
}

// A proxy's browser that isn't used is closed, so only the ones in use take memory.
setInterval(() => {
  for (const [route, known] of browsers) {
    if (route === 'direct' || known.open > 0 || !known.context || Date.now() - known.usedAt < IDLE_FOR) continue;
    void known.context.close().catch(() => {});
  }
}, 60_000).unref();

let open = 0;
const waiting = [];
async function aPage() {
  if (open >= MOST_PAGES) await new Promise((resolve) => waiting.push(resolve));
  open += 1;
}
function pageDone() {
  open -= 1;
  waiting.shift()?.();
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function read(request, route) {
  const { url, wait_after_load: waitAfterLoad = 0, timeout = 15_000, headers, check_selector: checkSelector, show_more: showMore = false } = request;
  const opened = await browser(route);
  const known = browsers.get(route);
  await aPage();
  known.open += 1;
  const page = await opened.newPage();
  try {
    // The last answer that was a whole page in the tab: after a check clears, the page that came after it.
    let last = null;
    page.on('response', (response) => {
      if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) last = response;
    });
    // Its own name and its own cookies stay the browser's: a name that isn't the browser's own gives a robot away.
    const extra = Object.fromEntries(Object.entries(headers ?? {}).filter(([name]) => !/^(user-agent|cookie)$/i.test(name)));
    if (Object.keys(extra).length > 0) await page.setExtraHTTPHeaders(extra);

    const first = await page.goto(url, { waitUntil: 'load', timeout });
    last ??= first;
    // The page as it landed, after any redirect: a check that leaves the tab elsewhere is told from it.
    const askedUrl = first?.url() ?? url;
    const mayTake = Math.min(CHECK_MAY_TAKE, Math.max(timeout, 1_000));
    let check = await checks.run(page, { askedUrl, mayTake, lastResponse: () => last });
    // A check that cleared onto another page, as Amazon's leaves the site's front page after its "Continue": the page asked for is opened again, once.
    if (check.cleared && check.movedAway && first && last !== first) {
      log(`The check on ${new URL(url).hostname} left another page in place: opening the one asked for again.`);
      const again = await page.goto(url, { waitUntil: 'load', timeout }).catch(() => null);
      if (again) last = again;
      check = await checks.run(page, { askedUrl, mayTake, lastResponse: () => last });
    }
    const cleared = check.cleared;
    const tried = check.acted.length > 0 ? ` (${check.acted.map((one) => one.solver ?? one.kind).join(', ')})` : '';
    if (!cleared) log(`A robot check stayed on ${new URL(url).hostname}${check.kind && check.kind !== 'quiet' ? `: ${check.kind}` : ''}${tried}.`);
    else if (last !== first && last.status() < 400) log(`A robot check cleared on ${new URL(url).hostname}${tried}.`);
    // A check that cleared loads the page anew: let it finish.
    await page.waitForLoadState('load', { timeout: 10_000 }).catch(() => {});
    if (waitAfterLoad > 0) await page.waitForTimeout(waitAfterLoad);
    if (checkSelector) await page.waitForSelector(checkSelector, { timeout });
    // show_more: this fork's, not Firecrawl's own service's; the fork's Firecrawl asks for it. The page's folded parts are opened before it is read (expand.mjs).
    let unfolded = null;
    if (showMore && cleared) unfolded = await expandFolded(page, { log }).catch(() => null);

    let content = await page.content();
    let landed = page.url();
    const status = last ? last.status() : null;
    const contentType = last ? ((await last.allHeaders())['content-type'] ?? undefined) : undefined;
    if (last && contentType && /application\/json|text\/plain/i.test(contentType)) {
      // A file of text or data is handed on as the site sent it, not as the browser draws it.
      content = (await last.body().catch(() => Buffer.from(''))).toString('utf8');
      landed = last.url();
    }
    // robotCheck: a check still stood in place of the page when it was handed on. Firecrawl's own service has no such field; it is this fork's.
    return { content, pageStatusCode: status, contentType, url: landed, robotCheck: !cleared, ...(unfolded ? { shownMore: unfolded } : {}), ...(status !== 200 && status !== null ? { pageError: http.STATUS_CODES[status] ?? 'Unknown Error' } : {}) };
  } finally {
    await page.close().catch(() => {});
    known.open -= 1;
    known.usedAt = Date.now();
    pageDone();
  }
}

function answer(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

const server = http.createServer(async (request, response) => {
  try {
    if (request.method === 'GET' && request.url === '/health') {
      await browser();
      return answer(response, 200, { status: 'healthy', maxConcurrentPages: MOST_PAGES, activePages: open });
    }
    if (request.method !== 'POST' || request.url !== '/scrape') return answer(response, 404, { error: 'Not found' });

    let text = '';
    for await (const piece of request) {
      text += piece;
      if (text.length > MOST_ASKED) return answer(response, 413, { error: 'Too much was asked' });
    }
    let asked;
    try {
      asked = JSON.parse(text);
    } catch {
      return answer(response, 400, { error: 'Not JSON' });
    }
    let address;
    try {
      address = new URL(asked?.url);
    } catch {
      return answer(response, 400, { error: asked?.url ? 'Invalid URL' : 'URL is required' });
    }
    if (address.protocol !== 'http:' && address.protocol !== 'https:') return answer(response, 400, { error: 'Invalid URL' });

    const isOpen = await new Promise((resolve) => guardedLookup(address.hostname, {}, (error) => resolve(error?.code !== 'ECLOSEDADDRESS')));
    if (!isOpen) {
      // As Firecrawl's own service says it.
      log(`Refused ${address.hostname}: not on the open internet`);
      return answer(response, 200, { content: '', pageStatusCode: 403, pageError: 'navigation to private/internal resource is not allowed' });
    }

    // A site that blocks an address it sees too often is visited at its pace; an optional visit over its budget isn't made.
    if (!(await pace.visit(address.hostname, { optional: asked.optional === true }))) {
      log(`Not reading ${address.hostname}: its visits for now are used up`);
      return answer(response, 200, { content: '', pageStatusCode: 429, pageError: 'Visit budget used', budgetUsed: true });
    }
    const route = await routeFor(GATE, address.hostname);
    if (route === null) {
      // The user has Proxies and none can be used: the page is never read without them.
      log(`Not reading ${address.hostname}: none of the proxies can be used`);
      return answer(response, 200, { content: '', pageStatusCode: 502, pageError: 'Proxy Unreachable' });
    }
    log(`Reading ${address.hostname}${route === 'direct' ? '' : ' through a proxy'}`);
    try {
      const page = await read(asked, route);
      // A site that refused the page through a proxy goes through the next one from now on: the router keeps that.
      if (route !== 'direct' && refusedThrough(page)) await tellBlocked({ api: settings.routerApi, token: settings.routerToken, site: address.hostname, proxy: route, log });
      log(`${page.pageStatusCode} from ${address.hostname}`);
      return answer(response, 200, page);
    } catch (error) {
      log(`Couldn't read ${address.hostname}: ${String(error?.message ?? error).split('\n')[0]}`);
      return answer(response, 500, { error: 'An error occurred while fetching the page.' });
    }
  } catch (error) {
    log(`The browser couldn't start: ${String(error?.message ?? error).split('\n')[0]}`);
    if (!response.headersSent) answer(response, 503, { status: 'unhealthy', error: 'The browser could not start.' });
  }
});

server.listen(PORT, () => log(`The browser service answers on port ${PORT}.`));
browser().catch((error) => log(`The browser couldn't start: ${String(error?.message ?? error).split('\n')[0]}`));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    server.close();
    for (const known of browsers.values()) await known.context?.close().catch(() => {});
    process.exit(0);
  });
}

// Opening a page's folded parts before it is read: a Reddit thread shows its
// post and top comments and folds the rest behind "more replies" and "view more
// comments"; forums, Q&A sites and comment sections do the same. One rule for
// every site, by the words a person reads, never by one site's markup:
//
//   1. click buttons and links whose words mean "show more";
//   2. scroll to the bottom while the page keeps loading more;
//   3. again, until the page's text stops growing or a limit is reached.
//
// It never clicks something that would take it to another page, nor sign-in,
// sign-up, "open the app", cookie or ad buttons.

/** The words of a "show more" button or link. */
export const SHOW_MORE =
  /^\s*(?:\+\s*)?(?:(?:show|load|view|see|read|expand)\s+(?:\d+\s+)?(?:more|all|the rest|previous|older|hidden|remaining)\b.*|\d+\s+more\s+(?:repl(?:y|ies)|comments?|answers?|posts?|messages?)\b.*|more\s+(?:repl(?:y|ies)|comments?|answers?)\b.*|continue\s+(?:this\s+)?thread\b.*|expand\s+(?:comments?|thread|all)\b.*|read\s+more|show\s+more|see\s+more|load\s+more)\s*$/i;

/** Words a "show more" button must never have. */
export const NEVER =
  /\b(?:sign\s*in|log\s*in|sign\s*up|register|join|subscribe|open\s+(?:in\s+)?(?:the\s+)?app|get\s+the\s+app|download|install|cookies?|accept|agree|consent|advert\w*|sponsor\w*|buy|cart|checkout|shop\s+now|premium|upgrade|translate)\b/i;

/** Whether a button's or link's words mean "show more", and nothing it must never be. */
export function meansShowMore(words) {
  const text = String(words ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 0 && text.length <= 60 && SHOW_MORE.test(text) && !NEVER.test(text);
}

/** Whether a link would take the page somewhere else: another address, not a part of this one. */
export function leavesPage(href, here) {
  if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return false;
  try {
    const to = new URL(href, here);
    const from = new URL(here);
    return to.origin !== from.origin || to.pathname.replace(/\/+$/, '') !== from.pathname.replace(/\/+$/, '');
  } catch {
    return true;
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** How much text the page shows. */
const textLength = (page) => page.evaluate(() => (document.body?.innerText ?? '').length).catch(() => 0);

/**
 * Finds, in the page itself, the "show more" buttons and links not tried yet,
 * inside the parts a page builds as its own components (open shadow roots)
 * too. With `mark`, numbers them for clicking and marks them tried; without,
 * only counts them. One call for the whole page, not one for each element.
 */
function findInPage({ show, never, mark, next }) {
  const showMore = new RegExp(show, 'i');
  const neverWords = new RegExp(never, 'i');
  const means = (words) => {
    const text = String(words ?? '').replace(/\s+/g, ' ').trim();
    return text.length > 0 && text.length <= 60 && showMore.test(text) && !neverWords.test(text);
  };
  const leaves = (href) => {
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return false;
    try {
      const to = new URL(href, location.href);
      return to.origin !== location.origin || to.pathname.replace(/\/+$/, '') !== location.pathname.replace(/\/+$/, '');
    } catch {
      return true;
    }
  };
  const found = [];
  let elsewhere = 0;
  const walk = (root) => {
    for (const element of root.querySelectorAll('*')) {
      if (element.shadowRoot) walk(element.shadowRoot);
      if (!element.matches('button, a, [role="button"], summary') || element.hasAttribute('data-show-more-tried')) continue;
      if (element.getClientRects().length === 0 || element.closest('[aria-hidden="true"]')) continue;
      const words = element.innerText || element.getAttribute('aria-label') || '';
      if (!means(words)) continue;
      if (leaves(element.getAttribute('href'))) {
        elsewhere += 1;
        continue;
      }
      if (mark) {
        element.setAttribute('data-show-more-tried', '');
        element.setAttribute('data-show-more-id', String(next + found.length));
      }
      found.push(next + found.length);
    }
  };
  walk(document);
  return { found, elsewhere };
}

/**
 * Opens the page's folded parts, within the limits. Says what it did: the
 * clicks, the time, what stopped it, how many "show more" buttons were still
 * closed then, and how many were links to other pages, which it never follows.
 */
export async function expandFolded(page, { mostClicks = 60, mostMs = 30_000, log = () => {} } = {}) {
  const began = Date.now();
  const here = page.url();
  const patterns = { show: SHOW_MORE.source, never: NEVER.source };
  let clicks = 0;
  let next = 0;
  let stopped = 'the page stopped growing';
  let before = await textLength(page);
  const timeUp = () => Date.now() - began > mostMs;
  for (;;) {
    if (timeUp()) {
      stopped = 'the time limit';
      break;
    }
    const { found } = await page.evaluate(findInPage, { ...patterns, mark: true, next }).catch(() => ({ found: [] }));
    next += found.length;
    let clickedThisRound = 0;
    for (const id of found) {
      if (clicks >= mostClicks || timeUp()) break;
      const button = page.locator(`[data-show-more-id="${id}"]`).first();
      try {
        await button.scrollIntoViewIfNeeded({ timeout: 1_500 });
        await button.click({ timeout: 1_500 });
        clicks += 1;
        clickedThisRound += 1;
        await wait(250 + Math.random() * 250);
      } catch {
        // It moved or went away as the page changed.
      }
      if (page.url() !== here && leavesPage(page.url(), here)) {
        // A button that went to another page: back to the one asked for, and no more clicking.
        await page.goBack({ waitUntil: 'load', timeout: 10_000 }).catch(() => {});
        stopped = 'a button took it to another page';
        clicks = mostClicks;
        break;
      }
    }
    // Pages that load more as a person scrolls.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => {});
    const after = await textLength(page);
    if (clicks >= mostClicks) {
      if (stopped === 'the page stopped growing') stopped = 'the click limit';
      break;
    }
    if (after <= before && clickedThisRound === 0) break;
    before = after;
  }
  const left = await page.evaluate(findInPage, { ...patterns, mark: false, next }).catch(() => ({ found: [], elsewhere: 0 }));
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  const done = { clicks, ms: Date.now() - began, stopped, leftClosed: left.found.length, elsewhere: left.elsewhere };
  log(`Opened folded parts on ${new URL(here).hostname}: ${clicks} clicks in ${(done.ms / 1000).toFixed(1)} s; stopped by ${stopped}; ${done.leftClosed} left closed, ${done.elsewhere} on other pages.`);
  return done;
}

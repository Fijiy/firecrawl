// The service's own parts, with no browser and no Docker: its address guard,
// which keeps a page from making the browser reach the computer it runs on or
// the home network; the machine each profile shows sites; the screen left
// locked by a hard stop; the "show more" words; the pace for a site that blocks
// an address it sees too often; and its questions to stealth-browser's proxy
// router in the same container. Moved here, with the service, from Kenward's
// test/web-helpers/browser-program.test.ts.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { leavesPage, meansShowMore } from '../expand.mjs';
import { isOpenAddress, startGuard } from '../guard.mjs';
import { pacedSite, pacer } from '../pace.mjs';
import { EARLIER_SEED_FILES, fingerprintSeed, SEED_FILE, stealthArgs } from '../persona.mjs';
import { gateFor, refusedThrough, routeFor, tellBlocked } from '../router.mjs';
import { clearStaleScreen, screenHolder } from '../screen.mjs';
import { RouterStandIn } from './router-stand-in.mjs';

const closing = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

/** Closes a stand-in server with every connection it still has, a tunnel left half open too. */
function closesWhole(server) {
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  closing.push(() => {
    server.close();
    for (const socket of sockets) socket.destroy();
  });
}

for (const [address, open] of [
  ['127.0.0.1', false],
  ['10.1.2.3', false],
  ['172.20.0.5', false],
  ['192.168.1.20', false],
  ['169.254.169.254', false],
  ['100.85.97.26', false], // a Tailscale address
  ['0.0.0.0', false],
  ['::1', false],
  ['fe80::1', false],
  ['fd7a:115c:a1e0::1', false], // Tailscale's IPv6
  ['::ffff:127.0.0.1', false],
  ['::ffff:7f00:1', false],
  ['64:ff9b::10.0.0.1', false],
  ['not an address', false],
  ['93.184.215.14', true],
  ['8.8.8.8', true],
  ['2606:4700:4700::1111', true],
  ['::ffff:8.8.8.8', true],
]) {
  test(`${address} is on the open internet: ${open}`, () => {
    assert.equal(isOpenAddress(address), open);
  });
}

/** A site on this computer that the guard must never let the browser reach. */
async function siteAtHome() {
  const site = http.createServer((_request, response) => response.end('the home network'));
  closesWhole(site);
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  return site.address().port;
}

async function guard() {
  const refused = [];
  const started = await startGuard({ log: (words) => refused.push(words) });
  closing.push(started.close);
  return { port: started.port, refused };
}

/** Asks the guard to open a tunnel, as Chrome does for an https:// page, and says what it answered. */
function tunnel(port, to) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n\r\n`));
    socket.once('data', (data) => {
      resolve(data.toString().split('\r\n')[0]);
      socket.destroy();
    });
    socket.on('error', reject);
  });
}

/** Asks the guard for an http:// page, as Chrome does through a proxy, and says the status. */
function plain(port, address) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: address, headers: { host: new URL(address).host } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', reject);
    request.end();
  });
}

test('the guard refuses a tunnel to this computer, by number or by a name that leads there', async () => {
  const home = await siteAtHome();
  const { port, refused } = await guard();

  assert.equal(await tunnel(port, `127.0.0.1:${home}`), 'HTTP/1.1 403 Forbidden');
  assert.equal(await tunnel(port, `[::1]:${home}`), 'HTTP/1.1 403 Forbidden');
  assert.equal(await tunnel(port, `localhost:${home}`), 'HTTP/1.1 403 Forbidden');
  assert.equal(refused.length, 3);
});

test('the guard refuses a plain http:// page on this computer, however its address is written', async () => {
  const home = await siteAtHome();
  const { port } = await guard();

  assert.equal(await plain(port, `http://127.0.0.1:${home}/`), 403);
  assert.equal(await plain(port, `http://2130706433:${home}/`), 403);
  assert.equal(await plain(port, `http://localhost:${home}/`), 403);
});

/** The proxy router's forward proxy, as a stand-in: it notes what it was asked, then reads back what the page says. */
async function gateHere() {
  const asked = [];
  const gate = http.createServer((request, response) => {
    asked.push(`${request.method} ${request.url} ${request.headers['proxy-authorization']}`);
    response.end('through the gate');
  });
  gate.on('connect', (request, socket) => {
    asked.push(`CONNECT ${request.url} ${request.headers['proxy-authorization']}`);
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    socket.on('data', (data) => socket.write(`heard ${data.toString()}`));
  });
  closesWhole(gate);
  await new Promise((resolve) => gate.listen(0, '127.0.0.1', resolve));
  return { address: `http://pages:local@127.0.0.1:${gate.address().port}`, asked };
}

test('given the gate, the guard goes out through it to the address it checked, signed in as pages', async () => {
  const gate = await gateHere();
  const started = await startGuard({ gate: gate.address });
  closing.push(started.close);
  const signIn = `Basic ${Buffer.from('pages:local').toString('base64')}`;

  const heard = await new Promise((resolve, reject) => {
    const socket = net.connect(started.port, '127.0.0.1', () => socket.write('CONNECT 93.184.215.14:443 HTTP/1.1\r\nHost: 93.184.215.14:443\r\n\r\n'));
    socket.once('data', () => {
      socket.once('data', (data) => (resolve(data.toString()), socket.destroy()));
      socket.write('hello');
    });
    socket.on('error', reject);
  });
  assert.equal(heard, 'heard hello');
  assert.equal(await plain(started.port, 'http://93.184.215.14/page'), 200);
  assert.deepEqual(gate.asked, [`CONNECT 93.184.215.14:443 ${signIn}`, `GET http://93.184.215.14/page ${signIn}`]);

  // A closed address is refused before the gate is asked.
  const home = await siteAtHome();
  assert.equal(await tunnel(started.port, `127.0.0.1:${home}`), 'HTTP/1.1 403 Forbidden');
  assert.equal(await plain(started.port, `http://localhost:${home}/`), 403);
  assert.equal(gate.asked.length, 2);
});

test('the guard answers a tunnel it can’t make with 400, not by hanging', async () => {
  const { port } = await guard();

  assert.equal(await tunnel(port, 'no port here'), 'HTTP/1.1 400 Bad Request');
});

function aFolder() {
  const folder = mkdtempSync(join(tmpdir(), 'browser-service-'));
  closing.push(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test('each profile shows sites a machine of its own, the same one on every start', () => {
  const profiles = aFolder();
  const direct = join(profiles, 'direct');
  const throughOne = join(profiles, 'through-one');
  mkdirSync(direct);
  mkdirSync(throughOne);

  const first = fingerprintSeed(direct);

  assert.match(first, /^[1-9][0-9]{0,9}$/);
  assert.ok(Number(first) < 2 ** 32);
  assert.equal(fingerprintSeed(direct), first);
  assert.equal(readFileSync(join(direct, SEED_FILE), 'utf8').trim(), first);
  assert.notEqual(fingerprintSeed(throughOne), first);
  const args = stealthArgs(first);
  assert.ok(args.includes(`--fingerprint=${first}`));
  assert.ok(args.includes('--fingerprint-platform=windows'));
});

test('a seed file that holds something else is replaced by a new seed', () => {
  const profile = aFolder();
  writeFileSync(join(profile, SEED_FILE), 'not a number\n');

  assert.match(fingerprintSeed(profile), /^[1-9][0-9]{0,9}$/);
});

test('a profile Kenward’s Browser made keeps its machine: its seed file had another name', () => {
  const profile = aFolder();
  assert.deepEqual(EARLIER_SEED_FILES, ['kenward-fingerprint-seed']);
  writeFileSync(join(profile, 'kenward-fingerprint-seed'), '123456789\n');

  assert.equal(fingerprintSeed(profile), '123456789');
  assert.equal(existsSync(join(profile, SEED_FILE)), false);
});

test('a screen lock left by a screen that is no longer running is taken away, and a running one is kept', () => {
  const tmp = aFolder();
  mkdirSync(join(tmp, '.X11-unix'));
  // A process number that was in use and has ended.
  const ended = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(tmp, '.X99-lock'), `${ended.padStart(10)}\n`);
  writeFileSync(join(tmp, '.X11-unix', 'X99'), '');

  assert.equal(screenHolder(99, tmp), null);
  assert.equal(clearStaleScreen(99, tmp), false);
  assert.equal(existsSync(join(tmp, '.X99-lock')), false);
  assert.equal(existsSync(join(tmp, '.X11-unix', 'X99')), false);

  writeFileSync(join(tmp, '.X99-lock'), `${String(process.pid).padStart(10)}\n`);

  assert.equal(screenHolder(99, tmp), process.pid);
  assert.equal(clearStaleScreen(99, tmp), true);
  assert.equal(existsSync(join(tmp, '.X99-lock')), true);
});

for (const words of ['View more comments', '3 more replies', 'More replies', 'Show more', 'Load more', 'See all answers', 'Read more', 'Show 5 more comments', 'Continue this thread', '+ 12 more replies']) {
  test(`"${words}" opens a folded part`, () => {
    assert.equal(meansShowMore(words), true);
  });
}

for (const words of ['Sign in to see more', 'Open the app to see more', 'Accept all cookies', 'More', 'Shop now', 'Log in', '', 'Show more from this advertiser']) {
  test(`"${words}" is never clicked to open a folded part`, () => {
    assert.equal(meansShowMore(words), false);
  });
}

test('a link to another address leaves the page; one to a part of it doesn’t', () => {
  const here = 'https://www.reddit.com/r/Swimming/comments/abc/goggles/';
  assert.equal(leavesPage('#comments', here), false);
  assert.equal(leavesPage(null, here), false);
  assert.equal(leavesPage('/r/Swimming/comments/abc/goggles?sort=top', here), false);
  assert.equal(leavesPage('/r/Swimming/comments/abc/goggles/def/', here), true);
  assert.equal(leavesPage('https://example.com/', here), true);
});

test('Reddit is visited at most once every 5 seconds, with no budget of visits', async () => {
  let clock = 0;
  const slept = [];
  const pace = pacer({
    now: () => clock,
    sleep: async (ms) => {
      slept.push(ms);
      clock += ms;
    },
  });

  assert.equal(pacedSite('www.reddit.com'), 'reddit.com');
  assert.equal(pacedSite('notreddit.com'), null);
  assert.equal(await pace.visit('www.reddit.com'), true);
  clock += 2_000;
  assert.equal(await pace.visit('www.reddit.com'), true);
  assert.deepEqual(slept, [3_000]);
  // Fifty more, each 5 seconds after the last: none is refused.
  for (let visit = 0; visit < 50; visit += 1) assert.equal(await pace.visit('www.reddit.com'), true);
  assert.equal(slept.length, 51);
  assert.ok(slept.slice(1).every((ms) => ms === 5_000));
  // Another site isn't paced.
  assert.equal(await pace.visit('www.example.com'), true);
  assert.equal(slept.length, 51);
});

// ---------------------------------------------------------------- its questions to the proxy router beside it

test('it asks the proxy router which proxy a site goes through, and goes out signed in for that proxy', async () => {
  const router = new RouterStandIn();
  const ports = await router.listen();
  closing.push(() => ports.close());
  const gate = `http://pages:local@127.0.0.1:${ports.proxy}`;

  assert.equal(await routeFor(gate, 'www.example.com'), 'direct');
  assert.equal(gateFor(gate, 'direct'), gate);
  router.listed = ['home'];
  assert.equal(await routeFor(gate, 'www.example.com'), 'home');
  assert.equal(gateFor(gate, 'home'), `http://pages~home:local@127.0.0.1:${ports.proxy}/`);
  router.down('home');
  // None can be used: the page isn't opened at all.
  assert.equal(await routeFor(gate, 'www.example.com'), null);
  // A router that doesn't answer is taken as direct; it still sends each connection on through the proxy its site keeps, or nowhere.
  assert.equal(await routeFor('http://pages:local@127.0.0.1:1', 'www.example.com'), 'direct');
  // With no gate at all, every page goes straight to its site.
  assert.equal(await routeFor(null, 'www.example.com'), 'direct');
});

test('a page a site refused through a proxy is told to the router, with its token, and the site goes through the next', async () => {
  const router = new RouterStandIn();
  const ports = await router.listen();
  closing.push(() => ports.close());
  router.listed = ['one', 'two'];
  const api = `http://127.0.0.1:${ports.api}`;

  assert.equal(refusedThrough({ robotCheck: true, pageStatusCode: 200 }), true);
  assert.deepEqual(
    [403, 429, 999, 200, 404].map((pageStatusCode) => refusedThrough({ pageStatusCode })),
    [true, true, true, false, false],
  );
  assert.equal(router.route('reddit.com'), 'one');
  assert.equal(await tellBlocked({ api, token: 'not-it', site: 'www.reddit.com', proxy: 'one' }), false);
  assert.equal(await tellBlocked({ api, token: router.token, site: 'www.reddit.com', proxy: 'one' }), true);
  assert.deepEqual(router.blocked, [{ site: 'reddit.com', proxy: 'one' }]);
  assert.equal(router.route('reddit.com'), 'two');
  // With no token it says nothing.
  assert.equal(await tellBlocked({ api, token: undefined, site: 'www.reddit.com', proxy: 'two' }), false);
});

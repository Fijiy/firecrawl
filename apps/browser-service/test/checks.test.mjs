// The robot check step (checks.mjs): stealth-checks when the image has it, the
// wait for Cloudflare's check when it hasn't, and a solver only at the address
// the operator named. stealth-checks itself is tested in its own repo; here a
// stand-in takes its place, so these run with no browser, no Docker and no
// copy of it. With one at hand (STEALTH_CHECKS_DIR=<its folder>), the last
// tests load the real one too.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkStep, loadChecks, waitForCloudflare } from '../checks.mjs';

/** stealth-checks as a stand-in: it notes how it was asked, and answers what it is told to. */
function standIn({ answer = { cleared: true, kind: 'quiet', acted: [], solverUsed: false, movedAway: false, ms: 3 } } = {}) {
  const asked = [];
  const made = [];
  return {
    asked,
    made,
    checks: {
      async solveCheck(page, options) {
        asked.push({ page, ...options });
        return answer;
      },
    },
    solvers: {
      remoteSolver(options) {
        made.push(options);
        return { name: `solver:${new URL(options.url).host}`, solve: async () => null };
      },
      // Reads every key and address in the surroundings: the service must never ask it.
      fromEnvironment() {
        throw new Error('fromEnvironment was asked');
      },
    },
  };
}

const importerOf = (modules) => async (specifier) => {
  if (specifier in modules) return modules[specifier];
  throw Object.assign(new Error(`Cannot find package '${specifier}'`), { code: 'ERR_MODULE_NOT_FOUND' });
};

test('stealth-checks is loaded by its name, with its solvers', async () => {
  const kit = standIn();
  const loaded = await loadChecks({ importer: importerOf({ 'stealth-checks': kit.checks, 'stealth-checks/solvers': kit.solvers }) });

  assert.equal(loaded.checks, kit.checks);
  assert.equal(loaded.solvers, kit.solvers);
});

test('where its name finds nothing, it is loaded from its folder (STEALTH_CHECKS_DIR)', async () => {
  const kit = standIn();
  const index = new URL('file:///opt/stealth-checks/index.mjs').href;
  const solvers = new URL('file:///opt/stealth-checks/solvers/index.mjs').href;
  const loaded = await loadChecks({ dir: '/opt/stealth-checks', importer: importerOf({ [index]: kit.checks, [solvers]: kit.solvers }) });

  assert.equal(loaded.checks, kit.checks);
});

test('with no stealth-checks, or something else by its name, there is none', async () => {
  assert.equal(await loadChecks({ importer: importerOf({}) }), null);
  assert.equal(await loadChecks({ dir: '/nowhere', importer: importerOf({}) }), null);
  assert.equal(await loadChecks({ importer: importerOf({ 'stealth-checks': { isCheck: () => false } }) }), null);
});

test('with stealth-checks it runs each page’s check, with the page asked for and the time it may take, and sends nothing anywhere', async () => {
  const kit = standIn({ answer: { cleared: false, kind: 'image-grid', acted: [{ kind: 'cloudflare-box' }], solverUsed: false, movedAway: false, ms: 25_000 } });
  const said = [];
  const step = checkStep({ loaded: { checks: kit.checks, solvers: kit.solvers, from: '/opt/stealth-checks', version: '0.1.0', revision: '8881e7e154f9' }, log: (words) => said.push(words) });
  const page = { url: () => 'https://example.com/' };

  const found = await step.run(page, { askedUrl: 'https://example.com/', mayTake: 25_000, lastResponse: () => null });

  assert.deepEqual(found, { cleared: false, movedAway: false, kind: 'image-grid', acted: [{ kind: 'cloudflare-box' }], solverUsed: false });
  assert.equal(kit.asked.length, 1);
  assert.equal(kit.asked[0].page, page);
  assert.equal(kit.asked[0].askedUrl, 'https://example.com/');
  assert.equal(kit.asked[0].mayTake, 25_000);
  assert.equal(kit.asked[0].solver, null);
  assert.equal(typeof kit.asked[0].log, 'function');
  // No answer from the site yet: no status to judge by.
  assert.equal(kit.asked[0].status(), null);
  assert.deepEqual(kit.made, []);
  // Once, as it starts: which stealth-checks, and that a puzzle stays.
  assert.deepEqual(said, ['stealth-checks 0.1.0 (8881e7e154f9) from /opt/stealth-checks: a robot check is waited on, pressed as a person presses it and reloaded once; a puzzle stays unsolved (no STEALTH_CHECKS_SOLVER_URL).']);
});

test('a check that cleared onto another page says so, for the page asked for to be opened again', async () => {
  const kit = standIn({ answer: { cleared: true, kind: 'continue-button', acted: [{ kind: 'continue-button' }], solverUsed: false, movedAway: true, ms: 6_000 } });
  const step = checkStep({ loaded: { checks: kit.checks, solvers: kit.solvers, from: 'stealth-checks' } });

  const found = await step.run({}, { askedUrl: 'https://www.amazon.com/dp/B0', mayTake: 25_000 });

  assert.equal(found.cleared, true);
  assert.equal(found.movedAway, true);
});

test('a puzzle goes to a solver only at the address the operator named, with its key, never a hosted service', async () => {
  const kit = standIn();
  const said = [];
  const step = checkStep({ loaded: { checks: kit.checks, solvers: kit.solvers, from: '/opt/stealth-checks' }, solverUrl: 'http://127.0.0.1:8100', solverKey: 'its-key', log: (words) => said.push(words) });

  await step.run({}, { askedUrl: 'https://example.com/', mayTake: 75_000 });

  assert.equal(kit.made.length, 1);
  assert.equal(kit.made[0].url, 'http://127.0.0.1:8100');
  assert.equal(kit.made[0].key, 'its-key');
  assert.equal(kit.asked[0].solver.name, 'solver:127.0.0.1:8100');
  assert.match(said[0], /a puzzle goes to the solver at 127\.0\.0\.1\.$/);
});

test('without stealth-checks it says so once, and only waits for Cloudflare’s own check', async () => {
  const said = [];
  const step = checkStep({ loaded: null, solverUrl: 'http://127.0.0.1:8100', log: (words) => said.push(words) });

  const found = await step.run({ url: () => 'https://example.com/' }, { askedUrl: 'https://example.com/', mayTake: 25_000, lastResponse: () => ({ headers: () => ({ 'content-type': 'text/html' }) }) });

  assert.deepEqual(found, { cleared: true, movedAway: false, kind: 'quiet', acted: [], solverUsed: false });
  assert.equal(said.length, 2);
  assert.match(said[0], /^stealth-checks isn't in this image/);
  assert.match(said[1], /STEALTH_CHECKS_SOLVER_URL is set, but without stealth-checks nothing is sent to it/);
});

/** A clock turned by hand: each sleep moves it on. */
function aClock() {
  let at = 0;
  return { now: () => at, sleep: async (ms) => void (at += ms) };
}

test('Cloudflare’s check, marked cf-mitigated: challenge, is waited on until the page after it comes', async () => {
  const clock = aClock();
  let last = { headers: () => ({ 'cf-mitigated': 'challenge' }) };
  let looks = 0;
  const said = [];
  const found = await waitForCloudflare(
    { url: () => 'https://example.com/' },
    {
      lastResponse: () => {
        looks += 1;
        if (looks === 4) last = { headers: () => ({ 'content-type': 'text/html' }) };
        return last;
      },
      mayTake: 25_000,
      log: (words) => said.push(words),
      ...clock,
    },
  );

  assert.equal(found.cleared, true);
  assert.equal(found.kind, 'cloudflare-box');
  assert.equal(clock.now(), 3_000);
  assert.deepEqual(said, ["Waiting for Cloudflare's check on example.com to clear by itself."]);
});

test('Cloudflare’s check that never clears stands once its time is up', async () => {
  const clock = aClock();
  const found = await waitForCloudflare({ url: () => 'https://example.com/' }, { lastResponse: () => ({ headers: () => ({ 'cf-mitigated': 'challenge' }) }), mayTake: 5_000, ...clock });

  assert.equal(found.cleared, false);
  assert.equal(clock.now(), 5_000);
});

// ---------------------------------------------------------------- the real stealth-checks, when there is one at hand

const realDir = process.env.STEALTH_CHECKS_DIR && existsSync(join(process.env.STEALTH_CHECKS_DIR, 'index.mjs')) ? process.env.STEALTH_CHECKS_DIR : null;
const skip = realDir ? false : 'no stealth-checks at hand: set STEALTH_CHECKS_DIR to its folder to run this';

/** A tab as Playwright answers, showing one title and words. Nothing in it can be pressed. */
function aTab({ title, words, url = 'https://example.com/a' }) {
  const nothing = () => ({ first: () => ({ boundingBox: async () => null, count: async () => 0, textContent: async () => null }), count: async () => 0 });
  return {
    url: () => url,
    evaluate: async () => ({ title, words }),
    frames: () => [],
    mainFrame: () => ({ url: () => url }),
    getByRole: nothing,
    locator: nothing,
    reload: async () => null,
  };
}

test('the real stealth-checks loads from its folder, and hands back a page that is no check at once', { skip }, async () => {
  const loaded = await loadChecks({ dir: realDir });
  assert.ok(loaded);
  const said = [];
  const step = checkStep({ loaded, log: (words) => said.push(words) });
  assert.match(said[0], /^stealth-checks \d+\.\d+\.\d+/);

  const found = await step.run(aTab({ title: 'Swim Cap - Etsy', words: 'Swim caps for every head. '.repeat(10) }), { askedUrl: 'https://example.com/a', mayTake: 5_000 });

  assert.deepEqual(found, { cleared: true, movedAway: false, kind: 'quiet', acted: [], solverUsed: false });
});

test('the real stealth-checks says a check that stays stays, and builds the solver at the address given', { skip }, async () => {
  const loaded = await loadChecks({ dir: realDir });
  const step = checkStep({ loaded, solverUrl: 'http://127.0.0.1:8100' });
  assert.equal(step.solver.name, 'solver:127.0.0.1:8100');

  const found = await step.run(aTab({ title: 'Just a moment...', words: 'Verifying you are human. This may take a few seconds.' }), { askedUrl: 'https://example.com/a', mayTake: 1_500 });

  assert.equal(found.cleared, false);
  assert.equal(found.solverUsed, false);
});

test("the site's last status reaches stealth-checks, which counts a check's words with a refusal as a check", async () => {
  const kit = standIn({ answer: { cleared: true, kind: 'quiet', acted: [], solverUsed: false, movedAway: false, ms: 1_000 } });
  const step = checkStep({ loaded: { checks: kit.checks, solvers: kit.solvers, from: 'stealth-checks' } });
  let status = 403;
  await step.run({ url: () => 'https://example.com/' }, { askedUrl: 'https://example.com/', mayTake: 25_000, lastResponse: () => ({ status: () => status }) });
  assert.equal(kit.asked[0].status(), 403);
  // Read when stealth-checks asks, so a page that came after the check is judged by its own status.
  status = 200;
  assert.equal(kit.asked[0].status(), 200);
});

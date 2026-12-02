// The service's settings: its own names, and the names Kenward gave them
// before the service moved here, so an install that sets those needs no change.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settingsFrom } from '../settings.mjs';

test('with nothing set: port 3000, four pages at once, /profile, no gate, 25 seconds for a check, no solver', () => {
  const settings = settingsFrom({});

  assert.equal(settings.port, 3000);
  assert.equal(settings.mostPages, 4);
  assert.equal(settings.profiles, '/profile');
  assert.equal(settings.gate, null);
  assert.equal(settings.routerApi, 'http://127.0.0.1:3129');
  assert.equal(settings.routerToken, null);
  assert.equal(settings.checkWait, 25_000);
  assert.equal(settings.solverUrl, null);
  assert.equal(settings.solverKey, null);
});

test('its own names', () => {
  const settings = settingsFrom({
    PORT: '3100',
    MAX_CONCURRENT_PAGES: '2',
    BROWSER_PROFILE: '/data/profiles',
    BROWSER_GATE: 'http://pages:local@127.0.0.1:3128',
    BROWSER_CHECK_WAIT: '40000',
    STEALTH_PROXY_API_PORT: '4129',
    STEALTH_PROXY_TOKEN: 'token',
    STEALTH_CHECKS_SOLVER_URL: 'http://solver:8000',
    STEALTH_CHECKS_SOLVER_KEY: 'key',
  });

  assert.equal(settings.port, 3100);
  assert.equal(settings.mostPages, 2);
  assert.equal(settings.profiles, '/data/profiles');
  assert.equal(settings.gate, 'http://pages:local@127.0.0.1:3128');
  assert.equal(settings.checkWait, 40_000);
  assert.equal(settings.routerApi, 'http://127.0.0.1:4129');
  assert.equal(settings.routerToken, 'token');
  assert.equal(settings.solverUrl, 'http://solver:8000');
  assert.equal(settings.solverKey, 'key');
});

test('Kenward’s names are read too, and its own name wins when both are set', () => {
  const kenward = settingsFrom({ KENWARD_GATE: 'http://pages:local@127.0.0.1:3128', KENWARD_BROWSER_PROFILE: '/kenward', KENWARD_BROWSER_CHECK_WAIT: '30000' });

  assert.equal(kenward.gate, 'http://pages:local@127.0.0.1:3128');
  assert.equal(kenward.profiles, '/kenward');
  assert.equal(kenward.checkWait, 30_000);
  assert.equal(settingsFrom({ BROWSER_GATE: 'http://a:b@127.0.0.1:1', KENWARD_GATE: 'http://c:d@127.0.0.1:2' }).gate, 'http://a:b@127.0.0.1:1');
  assert.equal(settingsFrom({ BROWSER_GATE: '', KENWARD_GATE: 'http://c:d@127.0.0.1:2' }).gate, 'http://c:d@127.0.0.1:2');
});

test('with a solver, a check is given 75 seconds, as stealth-checks gives it', () => {
  assert.equal(settingsFrom({ STEALTH_CHECKS_SOLVER_URL: 'http://127.0.0.1:8100' }).checkWait, 75_000);
});

test('a setting that isn’t a number keeps its default', () => {
  const settings = settingsFrom({ PORT: 'three thousand', MAX_CONCURRENT_PAGES: '0', BROWSER_CHECK_WAIT: '-1' });

  assert.equal(settings.port, 3000);
  assert.equal(settings.mostPages, 4);
  assert.equal(settings.checkWait, 25_000);
});

test('a hosted solving service’s key is never read: only an address the operator set', () => {
  const settings = settingsFrom({ TWOCAPTCHA_KEY: 'k', CAPSOLVER_KEY: 'k', OPENAI_KEY: 'k', CHECK_SOLVER_URL: 'http://elsewhere', CAPTCHA_KRAKEN_API_KEY: 'k' });

  assert.equal(settings.solverUrl, null);
  assert.equal(settings.checkWait, 25_000);
});

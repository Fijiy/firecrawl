// The machine the service shows sites when it runs stealth-browser, the
// Chromium built from Clearcote (https://github.com/Fijiy/stealth-browser).
// Its engine draws the hardware, screen, GPU, canvas, WebGL and audio a page
// sees from one seed, in C++, so a page reads them as Chrome's own values.
//
// Each profile keeps its own seed in a file beside it, made the first time the
// profile is used. So the browser with no proxy and the browser for each proxy
// are each one machine, the same on every start, and no two of them, nor two
// installs, are the same machine. A seed goes when its profile goes, as the
// profile's cookies do.

import { randomInt } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The file in a profile that holds its seed. */
export const SEED_FILE = 'fingerprint-seed';

/**
 * The names the seed file had before the service moved into Firecrawl's fork:
 * Kenward's Browser wrote `kenward-fingerprint-seed`. A profile that has one
 * keeps its machine.
 */
export const EARLIER_SEED_FILES = ['kenward-fingerprint-seed'];

/** A seed as the engine reads it: a whole number from 1 to below 2^32. */
const isSeed = (text) => /^[1-9][0-9]{0,9}$/.test(text) && Number(text) < 2 ** 32;

/** A profile's seed: a whole number below 2^32, as the engine reads it. */
export function fingerprintSeed(profile) {
  for (const name of [SEED_FILE, ...EARLIER_SEED_FILES]) {
    try {
      const kept = readFileSync(join(profile, name), 'utf8').trim();
      if (isSeed(kept)) return kept;
    } catch {
      // None by this name.
    }
  }
  const seed = String(randomInt(1, 2 ** 32));
  writeFileSync(join(profile, SEED_FILE), `${seed}\n`);
  return seed;
}

/**
 * The switches stealth-browser starts with, beside the service's own. The
 * machine is a Windows one, which the image's Windows fonts match. These follow
 * what Clearcote's own launcher passes for a Windows machine under a screen in
 * memory (sdk/node/src/launchopts.ts): SwiftShader for WebGL, as on a Windows
 * machine's software path, past Chromium's GPU blocklist, which would otherwise
 * turn WebGL off on a computer with no GPU; and third-party cookies allowed, as
 * Chrome allows them, which ungoogled-chromium doesn't.
 */
export function stealthArgs(seed) {
  return [`--fingerprint=${seed}`, '--fingerprint-platform=windows', '--use-angle=swiftshader-webgl', '--ignore-gpu-blocklist', '--allow-third-party-cookies'];
}

/**
 * Playwright's own switches that stealth-browser starts without, as Clearcote's
 * launcher leaves them out (DEFAULT_IGNORED_ARGS): each makes the browser act
 * in a way a page can tell from Chrome's.
 */
export const STEALTH_LEFT_OUT = ['--enable-automation', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--disable-popup-blocking', '--disable-ipc-flooding-protection'];

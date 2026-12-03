// Robot checks, while one stands where the page should be.
//
// stealth-checks (Fijiy/stealth-checks) does all of it: it notices a check by
// its words, waits for one that clears by itself, presses Cloudflare's "Verify
// you are human" box or a check's own "Continue" button as a hand would,
// reloads once a check that only sits there, and says whether a check stayed and
// whether the tab ended on another page than the one asked for. A puzzle is sent
// away only to a solver the operator runs and named (STEALTH_CHECKS_SOLVER_URL);
// with none, nothing leaves the machine and the puzzle stays.
//
// It is in stealth-browser's image, at /opt/stealth-checks, and the Dockerfile
// links it at node_modules/stealth-checks. Where the image has none (the build
// with Patchright's Chromium only), the service still runs: it waits only for
// Cloudflare's own check to clear by itself, the one whose answer is marked
// `cf-mitigated: challenge`, presses nothing, and says so in its log once.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Where a module that was found lives, and the version and commit of stealth-checks there. */
function about(specifier) {
  let folder = null;
  try {
    folder = dirname(fileURLToPath(import.meta.resolve(specifier)));
  } catch {
    return { from: specifier, version: null, revision: null };
  }
  const read = (file) => {
    try {
      return readFileSync(join(folder, file), 'utf8');
    } catch {
      return null;
    }
  };
  let version = null;
  try {
    version = JSON.parse(read('package.json') ?? 'null')?.version ?? null;
  } catch {
    // A folder with no package.json is still the package, if it loaded.
  }
  return { from: folder, version, revision: read('REVISION')?.trim().slice(0, 12) || null };
}

/**
 * stealth-checks, by its name (node_modules/stealth-checks), else from `dir`
 * (STEALTH_CHECKS_DIR, which stealth-browser's image sets). Null when neither is
 * there. `importer` is only ever replaced in tests.
 */
export async function loadChecks({ dir = null, importer = (specifier) => import(specifier) } = {}) {
  const places = [['stealth-checks', 'stealth-checks/solvers']];
  if (dir) places.push([pathToFileURL(join(dir, 'index.mjs')).href, pathToFileURL(join(dir, 'solvers', 'index.mjs')).href]);
  for (const [main, solvers] of places) {
    let checks;
    try {
      checks = await importer(main);
    } catch {
      continue;
    }
    if (typeof checks?.solveCheck !== 'function') continue;
    const solverKit = await Promise.resolve()
      .then(() => importer(solvers))
      .catch(() => null);
    return { checks, solvers: solverKit, ...about(main) };
  }
  return null;
}

const host = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return String(url);
  }
};

/**
 * Without stealth-checks: waits for Cloudflare's own check to clear by itself.
 * Cloudflare marks the answer that is a check with `cf-mitigated: challenge`,
 * and a check that clears loads the page in its place, so the check stands for
 * as long as the tab's last answer carries that mark. Any other check isn't
 * noticed here; whoever asked for the page judges what came back.
 */
export async function waitForCloudflare(page, { lastResponse, mayTake, log = () => {}, now = Date.now, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), lookAgain = 1_000 }) {
  const began = now();
  const standing = () => {
    try {
      return lastResponse()?.headers()?.['cf-mitigated'] === 'challenge';
    } catch {
      return false;
    }
  };
  const done = (cleared, kind = 'cloudflare-box') => ({ cleared, movedAway: false, kind, acted: [], solverUsed: false, ms: now() - began });
  if (!standing()) return done(true, 'quiet');
  log(`Waiting for Cloudflare's check on ${host(page.url())} to clear by itself.`);
  while (now() - began < mayTake) {
    await sleep(Math.min(lookAgain, Math.max(50, mayTake - (now() - began))));
    if (!standing()) return done(true);
  }
  return done(!standing());
}

/**
 * The check step, as the service runs it on each page: stealth-checks when it
 * was loaded, the wait for Cloudflare's check when it wasn't. Says in the log,
 * once, which it is and whether puzzles go to a solver.
 *
 * `run(page, { askedUrl, mayTake, lastResponse })` answers
 * `{ cleared, movedAway, kind, acted, solverUsed }`.
 */
export function checkStep({ loaded, solverUrl = null, solverKey = null, log = () => {} }) {
  if (!loaded) {
    log("stealth-checks isn't in this image (no /opt/stealth-checks): a robot check is only waited on, while Cloudflare's own check clears by itself. Nothing is pressed and no puzzle is solved.");
    if (solverUrl) log("STEALTH_CHECKS_SOLVER_URL is set, but without stealth-checks nothing is sent to it.");
    return {
      using: null,
      solver: null,
      async run(page, { mayTake, lastResponse }) {
        const { ms, ...found } = await waitForCloudflare(page, { mayTake, lastResponse, log });
        return found;
      },
    };
  }
  let solver = null;
  if (solverUrl) {
    if (typeof loaded.solvers?.remoteSolver === 'function') solver = loaded.solvers.remoteSolver({ url: solverUrl, key: solverKey ?? undefined, log });
    else log("STEALTH_CHECKS_SOLVER_URL is set, but this stealth-checks has no remote solver: puzzles stay unsolved.");
  }
  const which = `stealth-checks${loaded.version ? ` ${loaded.version}` : ''}${loaded.revision ? ` (${loaded.revision})` : ''} from ${loaded.from}`;
  log(`${which}: a robot check is waited on, pressed as a person presses it and reloaded once; ${solver ? `a puzzle goes to the solver at ${host(solverUrl)}` : 'a puzzle stays unsolved (no STEALTH_CHECKS_SOLVER_URL)'}.`);
  return {
    using: which,
    solver,
    async run(page, { askedUrl, mayTake, lastResponse = () => null }) {
      // The site's last status: a check's words with a refusal (403, 429, 503) are a check even when the page holds none of a check's parts.
      const status = () => {
        try {
          return lastResponse()?.status?.() ?? null;
        } catch {
          return null;
        }
      };
      const found = await loaded.checks.solveCheck(page, { askedUrl, mayTake, log, solver, status });
      return { cleared: found.cleared === true, movedAway: found.movedAway === true, kind: found.kind ?? null, acted: found.acted ?? [], solverUsed: found.solverUsed === true };
    },
  };
}

// The service's settings, read from its surroundings once, as it starts.
//
// Each has a name of its own. The names Kenward gave three of them before the
// service moved here (KENWARD_GATE, KENWARD_BROWSER_PROFILE,
// KENWARD_BROWSER_CHECK_WAIT) are read too, so an install that sets those needs
// no change; when both are set, the new name wins.

/** The first of these names that is set to something, or undefined. */
function either(env, ...names) {
  for (const name of names) if (env[name] !== undefined && env[name] !== '') return env[name];
  return undefined;
}

/** A whole number of at least `least`, or `fallback` when the setting isn't one. */
function number(text, fallback, least = 0) {
  const value = Number(text);
  return text !== undefined && Number.isFinite(value) && value >= least ? value : fallback;
}

export function settingsFrom(env = process.env) {
  const solverUrl = either(env, 'STEALTH_CHECKS_SOLVER_URL') ?? null;
  return {
    /** Where Firecrawl asks: POST /scrape and GET /health. */
    port: number(env.PORT, 3000, 1),
    /** Pages open at once; more wait their turn. */
    mostPages: Math.max(1, Math.floor(number(env.MAX_CONCURRENT_PAGES, 4, 1))),
    /** Where the profiles are: one for reading with no proxy, and one for each proxy, named by its id. */
    profiles: either(env, 'BROWSER_PROFILE', 'KENWARD_BROWSER_PROFILE') ?? '/profile',
    /**
     * stealth-browser's proxy router in the same container, as its forward
     * proxy, with the sign-in this service goes out as (`http://pages:local@127.0.0.1:3128`).
     * Unset: every page goes straight to its site.
     */
    gate: either(env, 'BROWSER_GATE', 'KENWARD_GATE') ?? null,
    /** The router's API, for telling it a site refused a page through a proxy, and the token it needs. */
    routerApi: `http://127.0.0.1:${number(env.STEALTH_PROXY_API_PORT, 3129, 1)}`,
    routerToken: either(env, 'STEALTH_PROXY_TOKEN') ?? null,
    /**
     * How long a robot check may take to clear, in ms, at most (Firecrawl's own
     * timeout for the page is the other limit). 25 seconds; 75 with a solver,
     * since each round of a puzzle is a request to it, as stealth-checks has it.
     */
    checkWait: number(either(env, 'BROWSER_CHECK_WAIT', 'KENWARD_BROWSER_CHECK_WAIT'), solverUrl ? 75_000 : 25_000, 1_000),
    /**
     * A solver the operator runs, at an address they chose: only then is a
     * puzzle sent anywhere, and only there (stealth-checks' remote solver:
     * POST <address>/solve). Never a hosted solving service.
     */
    solverUrl,
    solverKey: either(env, 'STEALTH_CHECKS_SOLVER_KEY') ?? null,
    /** stealth-checks' folder, for when it can't be found by its name (node_modules/stealth-checks). */
    checksDir: either(env, 'STEALTH_CHECKS_DIR') ?? null,
    /** stealth-browser's Chromium, where its image put it; otherwise the Chromium Patchright brings. */
    stealthChrome: either(env, 'STEALTH_CHROME_BIN') ?? null,
  };
}

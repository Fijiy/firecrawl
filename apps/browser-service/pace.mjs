// How often the service visits a site that blocks an address it sees too
// often. Every visit to such a site goes through here: a page asked for waits
// until the site's gap has passed; an optional visit (a page of hidden
// replies, asked for with `optional`) is refused when the site's budget for
// the window is used up, so the page it belongs to is read without it.
//
// One table, by site. Reddit blocked the home address after about 28 visits in
// 6 minutes (2026-11-29, 2026-11-30); its numbers are a margin under that, not
// a limit Reddit states.

export const PACES = {
  'reddit.com': { gapMs: 10_000, most: 20, windowMs: 10 * 60_000 },
};

/** The paced site an address's host belongs to, or null. */
export function pacedSite(host) {
  const name = String(host).toLowerCase();
  return Object.keys(PACES).find((site) => name === site || name.endsWith(`.${site}`)) ?? null;
}

/**
 * A pacer: `visit(host, { optional })` resolves when the visit may go ahead,
 * after waiting out the site's gap, or to false for an optional visit over the
 * site's budget. Visits to other sites go ahead at once.
 */
export function pacer({ now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), paces = PACES } = {}) {
  const visits = new Map();
  const queues = new Map();
  return {
    async visit(host, { optional = false } = {}) {
      const site = pacedSite(host);
      if (!site || !paces[site]) return true;
      const { gapMs, most, windowMs } = paces[site];
      // One at a time for each site, so the gap holds between visits asked for together.
      const before = queues.get(site) ?? Promise.resolve();
      let done;
      queues.set(site, new Promise((resolve) => (done = resolve)));
      await before;
      try {
        const times = (visits.get(site) ?? []).filter((at) => now() - at < windowMs);
        if (optional && times.length >= most) return false;
        const last = times.at(-1);
        if (last !== undefined && now() - last < gapMs) await sleep(gapMs - (now() - last));
        times.push(now());
        visits.set(site, times);
        return true;
      } finally {
        done();
      }
    },
  };
}

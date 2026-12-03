// How often the service visits a site that blocks an address it sees too
// often. Every visit to such a site goes through here and waits until the
// site's gap since its last visit has passed.
//
// One table, by site. Reddit blocked the home address after about 28 visits in
// 6 minutes (2026-11-29, 2026-11-30). Its gap was 10 seconds with at most 20
// pages of hidden replies in 10 minutes; on 2026-12-02 the user chose a
// 5-second gap and no limit on the number, which Reddit's own limit, not
// stated anywhere, may turn out to be under.

export const PACES = {
  'reddit.com': { gapMs: 5_000 },
};

/** The paced site an address's host belongs to, or null. */
export function pacedSite(host) {
  const name = String(host).toLowerCase();
  return Object.keys(PACES).find((site) => name === site || name.endsWith(`.${site}`)) ?? null;
}

/**
 * A pacer: `visit(host)` resolves to true when the visit may go ahead, after
 * waiting out the site's gap. Visits to other sites go ahead at once.
 */
export function pacer({ now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), paces = PACES } = {}) {
  const visits = new Map();
  const queues = new Map();
  return {
    async visit(host) {
      const site = pacedSite(host);
      if (!site || !paces[site]) return true;
      const { gapMs } = paces[site];
      // One at a time for each site, so the gap holds between visits asked for together.
      const before = queues.get(site) ?? Promise.resolve();
      let done;
      queues.set(site, new Promise((resolve) => (done = resolve)));
      await before;
      try {
        const last = visits.get(site);
        if (last !== undefined && now() - last < gapMs) await sleep(gapMs - (now() - last));
        visits.set(site, now());
        return true;
      } finally {
        done();
      }
    },
  };
}

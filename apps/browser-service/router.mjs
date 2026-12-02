// The service's questions to stealth-browser's proxy router, which runs in the
// same container (the image's entrypoint starts it): which proxy a site's page
// goes out through, and that a site refused a page through one. Kept apart
// from server.mjs so its tests can ask a stand-in router over real HTTP.
//
// The router answers the first on its forward proxy (`GET /route?site=`, with
// a sign-in; from inside the container no password is checked) and the second
// on its API (`POST /proxies/blocked`, with the token).

import http from 'node:http';

/** A proxy's id, as the router makes and takes them. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The gate's address for a way out: a proxy's id goes in the sign-in name, as `pages~<id>`. */
export function gateFor(gate, route) {
  if (!gate || route === 'direct') return gate;
  const through = new URL(gate);
  through.username = `${decodeURIComponent(through.username).split(/[+~]/)[0]}~${route}`;
  return through.href;
}

/**
 * Which way a site's page goes out, as the router says: `direct` with no
 * Proxies, a proxy's id, or null when none can be used. A router that doesn't
 * answer is asked nothing more for this page: the page goes out as `pages`,
 * and the router still sends each connection through the proxy its site keeps,
 * or nowhere.
 */
export function routeFor(gate, hostname) {
  if (!gate) return Promise.resolve('direct');
  const at = new URL(gate);
  const signIn = `Basic ${Buffer.from(`${decodeURIComponent(at.username)}:${decodeURIComponent(at.password)}`).toString('base64')}`;
  return new Promise((resolve) => {
    const asked = http.request(
      { host: at.hostname, port: Number(at.port || 80), path: `/route?site=${encodeURIComponent(hostname)}`, headers: { 'proxy-authorization': signIn }, timeout: 10_000 },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (piece) => (text += piece));
        response.on('end', () => {
          try {
            const { route } = JSON.parse(text);
            resolve(route === null || (typeof route === 'string' && ID.test(route)) ? route : 'direct');
          } catch {
            resolve('direct');
          }
        });
      },
    );
    asked.on('timeout', () => asked.destroy());
    asked.on('error', () => resolve('direct'));
    asked.end();
  });
}

/** Whether a page that came through a proxy was refused by its site: a robot check that stayed, or 403, 429 or 999. */
export const refusedThrough = (page) => page.robotCheck === true || [403, 429, 999].includes(page.pageStatusCode);

/**
 * Tells the router that a site refused a page through this proxy: its next
 * pages go through the next one. Says whether the router took it. It is
 * waited for before the page is handed on, so whoever asked for the page and
 * asks the router next finds the site moved on already.
 */
export async function tellBlocked({ api, token, site, proxy, log = () => {} }) {
  if (!token) return false;
  try {
    const answer = await fetch(`${api}/proxies/blocked`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ site, proxy }),
      signal: AbortSignal.timeout(5_000),
    });
    log(answer.ok ? `${site} refused the page through a proxy (${proxy}): it goes through the next from now on.` : `The router didn't take the block (${answer.status}).`);
    return answer.ok;
  } catch {
    log('The router could not be told of a block.');
    return false;
  }
}

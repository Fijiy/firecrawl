// A stand-in for stealth-browser's proxy router, in the service's container,
// with only what the service asks of it (stealth-browser's docker/README.md):
//
//   on its forward proxy, with a sign-in:  GET /route?site=<host>  -> {route}
//   on its API, with the token:            POST /proxies/blocked {site, proxy} -> {next}
//
// It keeps a list of proxy ids, each site's proxy, the proxies that are down
// and the blocks, by the router's rules: a site keeps its proxy while it can be
// used; a blocked or down proxy is passed over; with no proxies the route is
// `direct`, and with none usable it is null.

import http from 'node:http';
import net from 'node:net';

/** A site as the router keeps a proxy for it: `www.google.com` and `cse.google.com` are both `google.com`. */
export function siteKey(host) {
  const bare = String(host).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (net.isIP(bare)) return bare;
  const labels = bare.split('.');
  if (labels.length <= 2) return bare;
  const keep = labels.at(-1).length === 2 && labels.at(-2).length <= 3 ? 3 : 2;
  return labels.slice(-keep).join('.');
}

export class RouterStandIn {
  /** The proxies' ids, in order. */
  listed = [];
  /** Every block it was told of. */
  blocked = [];
  token = 'router-token';
  #down = new Set();
  #kept = new Map();
  #blockedFor = new Map();

  /** Which way a site goes: `direct`, a proxy's id, or null. */
  route(host) {
    const site = siteKey(host);
    if (this.listed.length === 0) return 'direct';
    const usable = this.listed.filter((id) => !this.#down.has(id) && !this.#blockedFor.get(site)?.has(id));
    const id = usable.find((one) => one === this.#kept.get(site)) ?? usable[0] ?? null;
    if (id) this.#kept.set(site, id);
    return id;
  }

  /** A proxy that can't be reached. */
  down(id) {
    this.#down.add(id);
  }

  #answer(method, url, authorization, body) {
    if (authorization !== `Bearer ${this.token}`) return [401, { error: 'A token is needed' }];
    if (method === 'POST' && url.pathname === '/proxies/blocked') {
      const site = siteKey(body?.site ?? '');
      if (!site || !this.listed.includes(body?.proxy)) return [400, { error: 'site and a listed proxy are required' }];
      this.blocked.push({ site, proxy: body.proxy });
      const ids = this.#blockedFor.get(site) ?? new Set();
      ids.add(body.proxy);
      this.#blockedFor.set(site, ids);
      if (this.#kept.get(site) === body.proxy) this.#kept.delete(site);
      return [200, { next: this.route(site) !== null }];
    }
    return [404, { error: 'Not found' }];
  }

  /** Both ports, on 127.0.0.1. */
  async listen() {
    const api = http.createServer((request, response) => {
      let text = '';
      request.on('data', (piece) => (text += piece));
      request.on('end', () => {
        const [status, answer] = this.#answer(request.method, new URL(request.url, 'http://router'), request.headers.authorization ?? null, text ? JSON.parse(text) : undefined);
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
      });
    });
    const proxy = http.createServer((request, response) => {
      if (!request.headers['proxy-authorization']) return void response.writeHead(407).end();
      const asked = new URL(request.url ?? '/', 'http://proxy');
      if (asked.pathname !== '/route') return void response.writeHead(404).end();
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ route: this.route(asked.searchParams.get('site') ?? '') }));
    });
    const on = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    const ports = { api: await on(api), proxy: await on(proxy) };
    return {
      ...ports,
      close() {
        api.close();
        proxy.close();
      },
    };
  }
}

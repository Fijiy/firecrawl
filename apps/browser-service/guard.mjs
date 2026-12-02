// The service's address guard: a small proxy on 127.0.0.1 that every request
// the browser makes goes through. It looks up each site's address itself and
// connects only to addresses on the open internet, so a page can never make the
// browser reach the computer it runs on, the home network, or a Tailscale
// network, however its address is written and whatever a redirect says. The
// name is looked up once, here, and the connection goes to the address that was
// checked, so a site can't answer one lookup with a public address and the next
// with a private one.
//
// Given a gate (BROWSER_GATE: stealth-browser's proxy router, in the same
// container), the guard goes out through it rather than straight to the site,
// so that the router counts the internet the browser uses and sends it on
// through the proxies it keeps. It still checks each address itself first. It
// hands the gate the site's name, not the address it found: through a proxy the
// name is looked up where the proxy is, as a person's browser there would, and
// the router checks the address again when it goes straight to the site.

import dns from 'node:dns';
import http from 'node:http';
import net from 'node:net';

/** Addresses that are not on the open internet. */
const NOT_OPEN = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], // this network
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // shared address space, which Tailscale uses
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, where clouds keep their metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and the broadcast address
]) {
  NOT_OPEN.addSubnet(address, prefix, 'ipv4');
}
for (const [address, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96], // IPv4 translated: checked as the IPv4 address it holds
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7], // unique local, which Tailscale uses too
  ['fe80::', 10],
  ['ff00::', 8],
]) {
  NOT_OPEN.addSubnet(address, prefix, 'ipv6');
}

/** Whether an address is on the open internet. An IPv4 address written as IPv6 is judged as itself. */
export function isOpenAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !NOT_OPEN.check(address, 'ipv4');
  if (family !== 6) return false;
  const lower = address.toLowerCase();
  const mapped = /^::ffff:(?:0:)?(\d+\.\d+\.\d+\.\d+)$/.exec(lower) ?? /^64:ff9b::(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped) return isOpenAddress(mapped[1]);
  if (/^::ffff:/.test(lower) || /^64:ff9b::/.test(lower)) return false;
  return !NOT_OPEN.check(address, 'ipv6');
}

export class ClosedAddress extends Error {
  constructor(host) {
    super(`${host} is not on the open internet`);
    this.code = 'ECLOSEDADDRESS';
  }
}

/** A lookup for `net.connect` and `http.request` that hands on only open addresses. */
export function guardedLookup(host, options, done) {
  if (typeof options === 'function') [options, done] = [{}, options];
  const bare = host.replace(/^\[|\]$/g, '');
  if (net.isIP(bare)) {
    if (!isOpenAddress(bare)) return done(new ClosedAddress(host));
    return options.all ? done(null, [{ address: bare, family: net.isIP(bare) }]) : done(null, bare, net.isIP(bare));
  }
  dns.lookup(bare, { all: true, verbatim: true }, (error, found) => {
    if (error) return done(error);
    // Any closed address among them is reason enough to refuse: the site is pointing somewhere it shouldn't.
    if (found.length === 0 || found.some((one) => !isOpenAddress(one.address))) return done(new ClosedAddress(host));
    return options.all ? done(null, found) : done(null, found[0].address, found[0].family);
  });
}

/** Node skips the lookup for an address written as numbers, so those are judged here first. */
function closedLiteral(host) {
  const bare = host.replace(/^\[|\]$/g, '');
  return net.isIP(bare) !== 0 && !isOpenAddress(bare);
}

/** Where a CONNECT asks to go: "host:port", with an IPv6 address in brackets. */
function target(authority) {
  const match = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(authority ?? '');
  if (!match) return null;
  const port = Number(match[2]);
  return port > 0 && port < 65536 ? { host: match[1], port } : null;
}

/** A guarded lookup as a promise: the open address a name leads to. */
function lookedUp(host) {
  return new Promise((resolve, reject) => guardedLookup(host.replace(/^\[|\]$/g, ''), {}, (error, address) => (error ? reject(error) : resolve(address))));
}

/** The gate's sign-in, as `Proxy-Authorization` takes it. */
const signInOf = (gate) => `Basic ${Buffer.from(`${decodeURIComponent(gate.username)}:${decodeURIComponent(gate.password)}`).toString('base64')}`;

/** Opens a tunnel through the gate to an address that was checked. A 403 from the gate is a closed address there too. */
function throughGate(gate, address, port) {
  return new Promise((resolve, reject) => {
    const at = net.isIPv6(address) ? `[${address}]:${port}` : `${address}:${port}`;
    const socket = net.connect({ host: gate.hostname, port: Number(gate.port || 80) });
    let seen = Buffer.alloc(0);
    const heard = (data) => {
      seen = Buffer.concat([seen, data]);
      const end = seen.indexOf('\r\n\r\n');
      if (end < 0) return;
      socket.off('data', heard);
      socket.off('error', reject);
      socket.pause();
      if (end + 4 < seen.length) socket.unshift(seen.subarray(end + 4));
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(seen.toString('latin1'))?.[1]);
      if (status === 200) return resolve(socket);
      socket.destroy();
      reject(status === 403 ? new ClosedAddress(address) : new Error(`The gate answered ${status}`));
    };
    socket.once('error', reject);
    socket.on('data', heard);
    socket.once('connect', () => socket.write(`CONNECT ${at} HTTP/1.1\r\nHost: ${at}\r\nProxy-Authorization: ${signInOf(gate)}\r\n\r\n`));
  });
}

/**
 * Starts the guard on a free port of 127.0.0.1, and says which. `gate` is the
 * address of the gate to go out through (the proxy router), or null to go
 * straight to each site.
 */
export function startGuard({ log = () => {}, gate = null } = {}) {
  const through = gate ? new URL(gate) : null;
  const server = http.createServer((request, response) => {
    // A plain http:// request, which a proxy is sent with the whole address.
    let url;
    try {
      url = new URL(request.url);
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (url.protocol !== 'http:') {
      response.writeHead(400).end();
      return;
    }
    if (closedLiteral(url.hostname)) {
      log(`Refused ${url.hostname}: not on the open internet`);
      response.writeHead(403).end();
      return;
    }
    const send = (options) => {
      const onward = http.request(options, (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
        answer.pipe(response);
      });
      onward.on('error', (error) => {
        if (error.code === 'ECLOSEDADDRESS') log(`Refused ${url.hostname}: ${error.message}`);
        if (!response.headersSent) response.writeHead(error.code === 'ECLOSEDADDRESS' ? 403 : 502);
        response.end();
      });
      request.pipe(onward);
    };
    if (!through) {
      send({ host: url.hostname, port: url.port || 80, method: request.method, path: `${url.pathname}${url.search}`, headers: request.headers, lookup: guardedLookup, setHost: false });
      return;
    }
    // Checked here first. The gate checks the address again as it goes out.
    lookedUp(url.hostname).then(
      () => send({ host: through.hostname, port: through.port || 80, method: request.method, path: url.href, headers: { ...request.headers, 'proxy-authorization': signInOf(through) }, setHost: false }),
      (error) => {
        if (error.code === 'ECLOSEDADDRESS') log(`Refused ${url.hostname}: ${error.message}`);
        response.writeHead(error.code === 'ECLOSEDADDRESS' ? 403 : 502).end();
      },
    );
  });

  server.on('connect', (request, socket, head) => {
    const to = target(request.url);
    if (!to) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    if (closedLiteral(to.host)) {
      log(`Refused ${to.host}: not on the open internet`);
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    if (through) {
      socket.on('error', () => {});
      lookedUp(to.host)
        .then(() => throughGate(through, to.host.replace(/^\[|\]$/g, ''), to.port))
        .then(
          (onward) => {
            onward.on('error', () => socket.destroy());
            socket.on('close', () => onward.destroy());
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length > 0) onward.write(head);
            onward.pipe(socket);
            socket.pipe(onward);
            onward.resume();
          },
          (error) => {
            if (error.code === 'ECLOSEDADDRESS') log(`Refused ${to.host}: ${error.message}`);
            socket.end(error.code === 'ECLOSEDADDRESS' ? 'HTTP/1.1 403 Forbidden\r\n\r\n' : 'HTTP/1.1 502 Bad Gateway\r\n\r\n');
          },
        );
      return;
    }
    const onward = net.connect({ host: to.host.replace(/^\[|\]$/g, ''), port: to.port, lookup: guardedLookup });
    onward.once('connect', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) onward.write(head);
      onward.pipe(socket);
      socket.pipe(onward);
    });
    onward.on('error', (error) => {
      if (error.code === 'ECLOSEDADDRESS') log(`Refused ${to.host}: ${error.message}`);
      socket.end(error.code === 'ECLOSEDADDRESS' ? 'HTTP/1.1 403 Forbidden\r\n\r\n' : 'HTTP/1.1 502 Bad Gateway\r\n\r\n');
    });
    socket.on('error', () => onward.destroy());
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close: () => server.close() }));
  });
}

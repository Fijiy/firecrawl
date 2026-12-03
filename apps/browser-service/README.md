# Browser service

Firecrawl's browser service, Kenward's version: what Firecrawl asks to open a page.

Firecrawl doesn't drive a browser itself. When a page needs one, it asks a browser
service at `PLAYWRIGHT_MICROSERVICE_URL` (`POST /scrape`). Firecrawl's own is
`apps/playwright-service-ts`, beside this folder. This one answers the same requests
and opens each page the way a person's browser would:

- **The browser** is [stealth-browser](https://github.com/Fijiy/stealth-browser), a
  Chromium built from Clearcote, which shows sites one coherent Windows machine from
  its C++ engine. Each profile keeps a machine of its own. It draws on a screen in
  memory (Xvfb), not headless, and Patchright drives it, which keeps the marks of a
  program driving it out of the page.
- **Robot checks** are [stealth-checks](https://github.com/Fijiy/stealth-checks)'s, from
  stealth-browser's image: it waits for a check that clears by itself, presses
  Cloudflare's box or a check's "Continue" button as a person would, and reloads once a
  check that only sits there. A puzzle is sent only to a solver you run and name.
- **Proxies** are stealth-browser's proxy router's, in the same container: before each
  page the service asks it which proxy the page's site goes through, and opens the page
  in a browser kept for that proxy. When a site refuses a page through a proxy, it tells
  the router, which moves the site on to the next.
- **Only the open internet:** every address is checked before it is reached, so a page
  can never make the browser reach the computer it runs on, the home network or a
  Tailscale network.
- **Pace:** a site that blocks an address it sees too often is visited at its own
  pace (`pace.mjs`, one table by site): Reddit, at least 5 seconds apart.
- **Folded parts:** with `show_more`, "more replies" and "view more comments" are opened
  before the page is read (`expand.mjs`). This fork's Firecrawl asks for it.

[Kenward](https://github.com/Fijiy/kenward) (its container `kenward-browser`) and
[stealth-web-mcp](https://github.com/Fijiy/stealth-web-mcp) (`stealth-web-mcp-browser`)
both run it. It used to live in each of them (`deploy/browser`, `browser/`).

## What it answers

```
POST /scrape  {url, wait_after_load?, timeout?, headers?, check_selector?, skip_tls_verification?, show_more?, optional?}
           -> {content, pageStatusCode, contentType, url, pageError?, robotCheck, shownMore?}
GET  /health  -> {status: "healthy", maxConcurrentPages, activePages}
```

The fields Firecrawl's own service has mean what they mean there. This fork's:

| Field | What it says |
| --- | --- |
| `show_more` (asked) | Open the page's folded parts before reading it. `shownMore` says what was opened: `{clicks, ms, stopped, leftClosed, elsewhere}`. |
| `optional` (asked) | Accepted, and changes nothing: since 0.1.2 a site has no budget of visits, only a gap between them. |
| `robotCheck` | A robot check still stood in place of the page when it was handed on. When one cleared, the page is the one that came after it, with that page's status. |

A page on an address that isn't on the open internet is answered `pageStatusCode: 403`
with Firecrawl's own words for it. With proxies set and none usable for the site, the
answer is `pageStatusCode: 502`, `Proxy Unreachable`, and the page is never read
without them.

## Settings

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3000` | Where it answers. |
| `MAX_CONCURRENT_PAGES` | `4` | Pages open at once; more wait their turn. |
| `BROWSER_GATE` (or `KENWARD_GATE`) | unset | The proxy router's forward proxy and the name the pages go out as: `http://pages:local@127.0.0.1:3128`. Unset, pages go straight to their sites. |
| `BROWSER_PROFILE` (or `KENWARD_BROWSER_PROFILE`) | `/profile` | Where the profiles are: `direct`, and `through-<proxy id>` for each proxy. Give it a volume: a site's "you're not a robot" cookie is kept there. |
| `BROWSER_CHECK_WAIT` (or `KENWARD_BROWSER_CHECK_WAIT`) | `25000`, `75000` with a solver | How long a robot check may take, in ms, at most. Firecrawl's `timeout` for the page is the other limit. |
| `STEALTH_PROXY_TOKEN` | unset | The router's API token, to tell it of a block. Without it, blocks aren't told. |
| `STEALTH_PROXY_API_PORT` | `3129` | The router's API port. |
| `STEALTH_CHECKS_SOLVER_URL` (+ `STEALTH_CHECKS_SOLVER_KEY`) | unset | A solver you run, for a puzzle: stealth-checks' remote solver, `POST <address>/solve` (its README). Unset, no puzzle is sent anywhere. A hosted solving service is never used. |

The `KENWARD_*` names are the ones Kenward set before the service moved here; they are
read too, and the name without `KENWARD_` wins when both are set. The router's own
settings (`STEALTH_PROXY_PASSWORD`, `STEALTH_PROXY_OPEN_INTERNET_ONLY`, …) are in
stealth-browser's `docker/README.md`.

## How stealth-checks is loaded

stealth-browser's image has it at `/opt/stealth-checks` (from `158.0.8127.88-3` on; `-4` ticks a page's own "I am human" box, as Amazon's newer check has; `-5`, which this version is built on, knows a check by what the page holds, not its length, and this service hands it the site's last status), at
the commit its `docker/base/STEALTH_CHECKS_REVISION` names. The Dockerfile links it at
`node_modules/stealth-checks`, and the service imports it by that name (or from
`STEALTH_CHECKS_DIR`, which the image sets, if the link isn't there). As it starts, it
says which one in its log:

```
stealth-checks 0.1.0 (8881e7e154f9) from /opt/stealth-checks: a robot check is waited on, pressed as a person presses it and reloaded once; a puzzle stays unsolved (no STEALTH_CHECKS_SOLVER_URL).
```

Without it (the `chromium-only` build), the service still runs. It waits only for
Cloudflare's own check, the one whose answer carries `cf-mitigated: challenge`, to clear
by itself, presses nothing, and says so once:

```
stealth-checks isn't in this image (no /opt/stealth-checks): a robot check is only waited on, while Cloudflare's own check clears by itself. Nothing is pressed and no puzzle is solved.
```

A newer stealth-checks reaches this service only as a new stealth-browser image, and
that only as a new `STEALTH_BROWSER_IMAGE` in the Dockerfile and a new `VERSION` here.

## The image

`ghcr.io/fijiy/firecrawl-browser-service:<version>`, with the version in `VERSION`. It
is built on the computer that runs it, not by GitHub: its base, stealth-browser's
image, isn't published (it plays patented formats; `LICENSES.md`), so it is built there
first (stealth-browser's `docker/README.md`).

Which browser is inside is the build argument `ENGINE`:

| `ENGINE` | Browser | Proxy router and stealth-checks | Needs stealth-browser's image |
| --- | --- | --- | --- |
| `stealth` (default on Intel and AMD) | stealth-browser | yes | yes |
| `chromium` (default on ARM, as a Mac's Docker has) | Patchright's Chromium | copied from stealth-browser's image | yes, the Intel and AMD one, for its files |
| `chromium-only` | Patchright's Chromium | no; leave `BROWSER_GATE` unset | no (needs Docker's BuildKit builder) |

From this folder:

```bash
docker build -t "ghcr.io/fijiy/firecrawl-browser-service:$(cat VERSION)" .
```

From the fork at a commit, with only this folder fetched, as Kenward's and
stealth-web-mcp's installs do:

```bash
COMMIT=<a commit on the kenward branch>
DIR=$(mktemp -d)
git -C "$DIR" init -q
git -C "$DIR" remote add origin https://github.com/Fijiy/firecrawl.git
git -C "$DIR" sparse-checkout set --no-cone /apps/browser-service/
git -C "$DIR" fetch -q --depth 1 --filter=blob:none origin "$COMMIT"
git -C "$DIR" checkout -q FETCH_HEAD
docker build -t "ghcr.io/fijiy/firecrawl-browser-service:$(cat "$DIR/apps/browser-service/VERSION")" "$DIR/apps/browser-service"
rm -rf "$DIR"
```

Running it by itself, with the router and a volume for the profiles:

```bash
docker run -d --name browser-service -p 127.0.0.1:3000:3000 \
  -e BROWSER_GATE=http://pages:local@127.0.0.1:3128 \
  -e STEALTH_PROXY_OPEN_INTERNET_ONLY=1 \
  -v browser-profiles:/profile -v browser-proxy:/var/lib/stealth-proxy \
  ghcr.io/fijiy/firecrawl-browser-service:0.1.2
```

Then point Firecrawl at it: `PLAYWRIGHT_MICROSERVICE_URL=http://browser-service:3000/scrape`.

## Moving it up

A change here is a new `VERSION` (and a commit on the `kenward` branch). Kenward and
stealth-web-mcp each pin the commit they build from, and move it on purpose: Kenward in
`scripts/install-remote.mjs` and `src/web-helpers/recipe.ts`, stealth-web-mcp in its
`install.sh`.

## Tests

```bash
npm test
```

They need no Docker, no browser and no network: the address guard, the profiles'
machines, the screen lock, the pace, the "show more" words, the questions to a stand-in
proxy router, the settings, and the robot check step with a stand-in for stealth-checks.
With a copy of stealth-checks at hand, two more load the real one:

```bash
STEALTH_CHECKS_DIR=../../../stealth-checks npm test
```

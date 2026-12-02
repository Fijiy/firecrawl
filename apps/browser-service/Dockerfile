# Firecrawl's browser service, Kenward's version (README.md): stealth-browser,
# a Chromium built from Clearcote, with a screen in memory (Xvfb), driven by
# Patchright, answering Firecrawl's POST /scrape. Build it from this folder:
#
#   docker build -t ghcr.io/fijiy/firecrawl-browser-service:$(cat VERSION) .
#
# or from the fork at a commit, with nothing else checked out (README.md).
#
# Which browser is inside, by ENGINE:
#
# - stealth: stealth-browser's own image (https://github.com/Fijiy/stealth-browser):
#   its Chromium, its Windows fonts, its proxy router (ports 3128 and 3129,
#   /opt/stealth-proxy) and stealth-checks (/opt/stealth-checks). The default
#   on Intel and AMD chips.
# - chromium: the Chromium Patchright brings, on a plain Node image, with the
#   proxy router and stealth-checks copied from stealth-browser's image (both
#   are Node with no packages, the same on every chip). The default on ARM
#   chips, as a Mac's Docker has, since stealth-browser's Chromium is made for
#   Intel and AMD only. It needs stealth-browser's image too.
# - chromium-only: the Chromium Patchright brings and nothing from
#   stealth-browser's image, for a computer that can't get that image. No proxy
#   router (leave BROWSER_GATE unset: pages go straight to their sites) and no
#   stealth-checks (a robot check is only waited on, while Cloudflare's clears
#   by itself; the service says so in its log). It needs Docker's BuildKit
#   builder, which builds only the stages it uses.
#
# Each base is named exactly: stealth-browser by its Chromium version and the
# image's own revision, Node by its content hash, which holds for both chip
# types. stealth-browser's image isn't published: it is built on the computer
# that runs it (its docker/README.md).

ARG STEALTH_BROWSER_IMAGE=ghcr.io/fijiy/stealth-browser:158.0.8127.88-4
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
ARG TARGETARCH
ARG ENGINE=${TARGETARCH}

# stealth-browser at /opt/stealth-browser/chrome (STEALTH_CHROME_BIN), its
# Windows fonts (FONTCONFIG_FILE), Node 22, the proxy router, stealth-checks
# (STEALTH_CHECKS_DIR), and an entrypoint that takes away a screen lock left by
# a hard stop, starts the screen on :99 (DISPLAY) and starts the router.
FROM ${STEALTH_BROWSER_IMAGE} AS engine-stealth
RUN id -u node >/dev/null 2>&1 || useradd --uid 1000 --user-group --create-home --shell /bin/sh node

# stealth-browser's image is made for Intel and AMD chips; for the chromium engine only files are taken from it.
FROM --platform=linux/amd64 ${STEALTH_BROWSER_IMAGE} AS stealth-files

# Patchright's Chromium is installed below, once Patchright is there. The
# program starts the screen itself.
FROM ${NODE_IMAGE} AS engine-chromium-only
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates xvfb xauth fonts-liberation fonts-noto-color-emoji fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

# The same, with the proxy router, the entrypoint that starts it, and stealth-checks.
FROM engine-chromium-only AS engine-chromium
COPY --from=stealth-files /opt/stealth-proxy /opt/stealth-proxy
COPY --from=stealth-files /opt/stealth-checks /opt/stealth-checks
COPY --from=stealth-files /usr/local/bin/stealth-entrypoint.sh /usr/local/bin/stealth-entrypoint.sh
RUN mkdir -p /var/lib/stealth-proxy && chmod 0777 /var/lib/stealth-proxy
ENV STEALTH_START_XVFB=0 \
    STEALTH_CHECKS_DIR=/opt/stealth-checks
ENTRYPOINT ["/usr/local/bin/stealth-entrypoint.sh"]

FROM engine-stealth AS engine-amd64
FROM engine-chromium AS engine-arm64

FROM engine-${ENGINE}
ARG ENGINE
LABEL org.opencontainers.image.title="firecrawl-browser-service" \
      org.opencontainers.image.source="https://github.com/Fijiy/firecrawl" \
      org.opencontainers.image.description="Firecrawl's browser service, Kenward's version: what Firecrawl asks to open a page (apps/browser-service, branch kenward)"
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && if [ -n "$STEALTH_CHROME_BIN" ]; then \
         "$STEALTH_CHROME_BIN" --version; \
       else \
         npx patchright install --with-deps chromium && ls /ms-playwright; \
       fi \
    # The build fails above when the browser isn't there.
    && rm -rf /var/lib/apt/lists/* /root/.npm \
    # stealth-checks by its name, where the image has it. Without it the service still runs, and says so.
    && if [ -d /opt/stealth-checks ]; then \
         ln -s /opt/stealth-checks node_modules/stealth-checks \
         && node --input-type=module -e "await import('stealth-checks'); await import('stealth-checks/solvers')"; \
       fi \
    # The engines that have the proxy router have it whole: nothing would reach the internet through it otherwise.
    && if [ "$ENGINE" != chromium-only ]; then test -f /opt/stealth-proxy/main.mjs; fi \
    # The profiles. Give them a volume to keep them past the container.
    && mkdir -p /profile && chown node:node /profile
COPY server.mjs settings.mjs checks.mjs guard.mjs persona.mjs screen.mjs expand.mjs pace.mjs router.mjs LICENSES.md VERSION ./
ENV HOME=/tmp
# Not as root.
USER node
# Firecrawl's browser service; and, with the proxy router, its forward proxy and its API.
EXPOSE 3000 3128 3129
CMD ["node", "/app/server.mjs"]

# What is inside the browser service's image

The service's own files, `server.mjs`, `settings.mjs`, `checks.mjs`, `guard.mjs`, `persona.mjs`, `screen.mjs`, `expand.mjs`, `pace.mjs` and `router.mjs`, are this fork's, under the repository's licence (AGPL-3.0).
Everything else is other people's, unmodified:

| Program | Version | Licence | Source |
| --- | --- | --- | --- |
| Patchright (and patchright-core) | 1.64.3 | Apache-2.0 | https://github.com/Kaliiiiiiiiii-Vinyzu/patchright |
| stealth-browser, with the stealth engine: Chromium with ungoogled-chromium's and Clearcote's changes, and its image | Chromium 158.0.8127.88, image 158.0.8127.88-5 | BSD-3-Clause, and its parts' own | https://github.com/Fijiy/stealth-browser |
| stealth-browser's proxy router (`/opt/stealth-proxy`) and its entrypoint, with the stealth and chromium engines | image 158.0.8127.88-5 | BSD-3-Clause | https://github.com/Fijiy/stealth-browser |
| stealth-checks (`/opt/stealth-checks`), with the stealth and chromium engines | the commit in stealth-browser's `docker/base/STEALTH_CHECKS_REVISION`, also in `/opt/stealth-checks/REVISION` | MIT; its mouse path follows Clearcote's SDK, BSD-3-Clause | https://github.com/Fijiy/stealth-checks |
| The fonts stealth-browser brings in place of Windows's (Arimo, Tinos, Cousine, Gelasio, Carlito, Caladea, Selawik, DejaVu, Comic Neue, Noto Sans, Anton, Inconsolata), listed in its `/opt/stealth-browser/fonts/ATTRIBUTION.md` | stealth-browser's | Apache-2.0, SIL OFL 1.1, DejaVu Fonts License | https://github.com/Fijiy/stealth-browser |
| Xvfb, tini, and the fonts Liberation, Noto, WenQuanYi Zen Hei, IPA Gothic and Unifont, in the stealth-browser image | Debian bookworm's | Xvfb X11/MIT; tini MIT (Expat); Liberation and Noto SIL OFL 1.1 (Noto Color Emoji also Apache-2.0); WenQuanYi Zen Hei GPL-2 with a font embedding exception; IPA Gothic IPA Font Licence 1.0; Unifont GPL-2+ | https://www.debian.org/ |
| Chromium, with the chromium and chromium-only engines, as Patchright installs it | the one Patchright 1.64.3 names | BSD-3-Clause and its parts' own | https://www.chromium.org/ |
| Xvfb, and the fonts Liberation, Noto Color Emoji and DejaVu, beside Patchright's Chromium | Debian bookworm's | X11/MIT, SIL OFL 1.1, Bitstream Vera | https://www.debian.org/ |
| Node.js and Debian | 22, bookworm | MIT, and each Debian package's own | https://hub.docker.com/_/node, https://nodejs.org/ |

stealth-browser is built with `proprietary_codecs = true` and `ffmpeg_branding = "Chrome"`
(its `config/args.gn`), so it plays H.264 and AAC as Chrome does. Those formats are
patented, so neither stealth-browser's image nor this one is published: each is built
on the computer that runs it.

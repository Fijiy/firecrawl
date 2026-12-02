# Postprocessors: readers for one site each

A postprocessor runs after a page is fetched and before Firecrawl's general
step turns it into Markdown. When it sets the Markdown, the general step is
skipped. Each one is a file of its own in this folder, listed in `index.ts`
and in the table below; a test (`__tests__/list.test.ts`) fails when the two
disagree.

| Postprocessor | File | Sites | What it does |
| --- | --- | --- | --- |
| youtube | `youtube.ts` | youtube.com videos, youtu.be | Firecrawl's own. The video's details and transcript, from Firecrawl's hosted media service (`AVGRAB_SERVICE_URL`); without that service it does nothing. |
| reddit | `reddit.ts` | www.reddit.com, reddit.com | Kenward's fork. Threads: the post, then every comment with its author, points, date and replies nested under it, with hidden replies ("1 more reply", "More replies") opened through the browser service and put in place for threads of 75 comments or fewer, at most 15 pages, as the browser service paces Reddit. Feeds: one row per post. |

To add one (X or Instagram, say): write `<site>.ts` exporting a
`Postprocessor` (`shouldRun` says which addresses it reads; `run` returns the
engine result with `markdown` set and its name added to `postprocessorsUsed`),
add it to `postprocessors` in `index.ts` and a row to this table, and give it a
test in `__tests__/` against a saved page.

The browser service the readers ask for pages (`PLAYWRIGHT_MICROSERVICE_URL`),
with this fork's `show_more` and `optional`, lives in this fork too:
`apps/browser-service` (its README). It used to be Kenward's Browser
(`deploy/browser` in Fijiy/kenward) and stealth-web-mcp's (`browser/`).

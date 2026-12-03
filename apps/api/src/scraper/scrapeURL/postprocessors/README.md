# Site extractors

A site extractor takes one site's content out of its page, by the site's own
structure, in place of Firecrawl's general step, which reads every site the
same way. Firecrawl calls them postprocessors: each runs after a page is
fetched and before the general step turns it into Markdown, and when it sets
the Markdown, the general step is skipped. Each one is a file of its own in this folder, listed in `index.ts`
and in the table below; a test (`__tests__/list.test.ts`) fails when the two
disagree.

| Extractor | File | Sites | What it does |
| --- | --- | --- | --- |
| youtube | `youtube.ts` | youtube.com videos, youtu.be | Firecrawl's own. The video's details and transcript, from Firecrawl's hosted media service (`AVGRAB_SERVICE_URL`); without that service it does nothing. |
| reddit | `reddit.ts` | www.reddit.com, reddit.com | Kenward's fork. Threads: the post, then every comment with its author, points, date and replies nested under it, with hidden replies ("1 more reply", "More replies") opened through the browser service and put in place for threads of 75 comments or fewer, at most 15 pages (fewer when the request's `extractorPages` says so; 0 opens none and leaves a line for each link), as the browser service paces Reddit. Feeds: one row per post. |
| amazon | `amazon.ts` | Amazon's shops (amazon.com, amazon.co.uk, amazon.de and the rest) | Kenward's fork. Products: the name, maker or author, rating, price and list price, format, stock, the options chosen, "About this item", the description, editorial reviews, the details (each once), the share of ratings at each star, and Amazon's AI summary of the reviews with each topic's count, summary and quotes linked to their reviews. Signed out, Amazon shows no reviews, and the page says so. Searches: one row per product with its own price, rating, "bought in past month" and badge, sponsored results and repeats left out, and the next page. Menus, ads and carousels are left out. Any other Amazon page goes to the general step. |

To add one (X or Instagram, say): write `<site>.ts` exporting a
`Postprocessor` (`shouldRun` says which addresses it reads; `run` returns the
engine result with `markdown` set and its name added to `postprocessorsUsed`),
add it to `postprocessors` in `index.ts` and a row to this table, and give it a
test in `__tests__/` against a saved page.

An extractor that opens more pages than the one asked for (Reddit's hidden
replies) opens at most as many as the request's `extractorPages` says, this
fork's own scrape option: 0 opens none, and left out, the extractor's own most.
stealth-web-mcp sends 0, for fast answers; Kenward leaves it out.

The browser service the extractors ask for pages (`PLAYWRIGHT_MICROSERVICE_URL`),
with this fork's `show_more` and `optional`, lives in this fork too:
`apps/browser-service` (its README). It used to be Kenward's Browser
(`deploy/browser` in Fijiy/kenward) and stealth-web-mcp's (`browser/`).

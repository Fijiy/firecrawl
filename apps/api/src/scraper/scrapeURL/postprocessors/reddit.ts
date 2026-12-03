// Kenward's fork: Reddit, read from its own page. The post with its author,
// points, comment count and date, then every comment with its author, points,
// date and place in the reply tree. Reddit builds its pages from its own
// elements (shreddit-post, shreddit-comment), whose attributes hold all of
// that; the general step converts only what a page shows, so it loses the
// points and the nesting and keeps the ads and avatars.
//
// Reddit hides deep replies behind "1 more reply" and "More replies" links to
// each comment's own page. This opens a few of those pages through the same
// browser service, a few seconds apart, and puts their comments in place,
// stopping once the thread shows as many comments as its post counts.
//
// Signed-out, Reddit refuses its .json addresses (403) and old.reddit.com asks
// for a sign-in (checked 2026-11-26 and 2026-11-29), so neither is used.

import { load, type CheerioAPI } from "cheerio";
import type { Meta } from "..";
import type { Postprocessor } from ".";
import type { EngineScrapeResult } from "../engines";
import { config } from "../../../config";
import { parseMarkdown } from "../../../lib/html-to-markdown";

/**
 * The rule for hidden replies (2026-11-30): a thread of up to
 * HIDDEN_REPLIES_UP_TO comments, by its post's count, has its hidden-reply
 * pages opened, at most MOST_HIDDEN_PAGES of them; a bigger one has none
 * opened. Measured on r/LocalLLaMA, r/Swimming and others: under about 70
 * comments the hidden replies held whole conversations (3 replies deep became
 * 8); over about 100, twenty pages brought back 9 comments. How often Reddit is
 * visited is the browser service's (apps/browser-service/pace.mjs): at least 5
 * seconds apart, with no budget of visits since 2026-12-02. A robot check or
 * block is planned to go to the solver container; until then that page is
 * simply not opened.
 */
export const HIDDEN_REPLIES_UP_TO = 75;
export const MOST_HIDDEN_PAGES = 15;
/** A page of hidden replies is not begun with less of the scrape's time left than this. */
const PAGE_NEEDS_MS = 15_000;

type Comment = { kind: "comment"; id: string; depth: number; author: string; score: string | null; created: string | null; body: string };
type More = { kind: "more"; parent: string | null; depth: number; url: string; label: string };
export type Part = Comment | More;

export type Thread = { title: string; post: string; parts: Part[]; comments: number | null };
export type Reading = ({ kind: "thread" } & Thread) | { kind: "feed"; title: string; markdown: string };

const day = (stamp: string | null | undefined) => (stamp ? String(stamp).slice(0, 10) : "");
const points = (score: string | null | undefined) => `${score ?? "?"} point${score === "1" ? "" : "s"}`;
const indented = (text: string, by: string) =>
  text
    .split("\n")
    .map(line => (line ? by + line : line))
    .join("\n");

/** Whether an address is a Reddit page this reads: www.reddit.com and reddit.com. old.reddit.com asks for a sign-in. */
export function isRedditPage(url: URL): boolean {
  return /^(www\.)?reddit\.com$/i.test(url.hostname);
}

/** A comment's or post's text as Markdown, without Reddit's search links laid over its words. */
async function bodyOf($: CheerioAPI, element: ReturnType<CheerioAPI>): Promise<string> {
  if (element.length === 0) return "";
  element.find('a[href*="/search/?q="]').each((_, link) => {
    $(link).replaceWith($(link).text());
  });
  element.find("search-telemetry-tracker").each((_, tracker) => {
    $(tracker).replaceWith($(tracker).contents());
  });
  return (await parseMarkdown(element.html() ?? "")).trim();
}

/** The parts of a thread in the order they are shown: comments, and the links Reddit hid more replies behind. */
async function partsOf($: CheerioAPI, base: string): Promise<Part[]> {
  const parts: Part[] = [];
  for (const element of $('shreddit-comment, a[slot="more-comments-permalink"]').toArray()) {
    const node = $(element);
    if (node.is("shreddit-comment")) {
      const id = node.attr("thingid") ?? "";
      const body = await bodyOf($, $(`[id="${id}-comment-rtjson-content"]`).first());
      parts.push({
        kind: "comment",
        id,
        depth: Number(node.attr("depth") ?? 0),
        author: node.attr("author") || "[deleted]",
        score: node.attr("score") ?? null,
        created: node.attr("created") ?? null,
        body: body || "[deleted]",
      });
    } else {
      const parent = node.closest("shreddit-comment");
      const count = node.find("faceplate-number").attr("number");
      parts.push({
        kind: "more",
        parent: parent.attr("thingid") ?? null,
        depth: Number(parent.attr("depth") ?? -1) + 1,
        url: new URL(node.attr("href") ?? "", base).href,
        label: count ? `${count} more repl${count === "1" ? "y" : "ies"}` : "more replies",
      });
    }
  }
  return parts;
}

/** A thread's parts as Markdown: each comment a bullet, its replies under it. */
export function partsToMarkdown(parts: Part[]): string {
  return parts
    .map(part => {
      const by = "  ".repeat(Math.max(0, part.depth));
      if (part.kind === "more") return `${by}- (${part.label} not opened: ${part.url})`;
      return `${by}- **${part.author}** · ${points(part.score)} · ${day(part.created)}\n${indented(part.body, `${by}  `)}`;
    })
    .join("\n");
}

/** A thread as Markdown, from its post and its parts. */
export function threadMarkdown(thread: Thread): string {
  const shown = thread.parts.filter(part => part.kind === "comment").length;
  return `# ${thread.title}\n\n${thread.post}\n\n## Comments (${shown} shown)\n\n${partsToMarkdown(thread.parts)}`;
}

const factsOf = ($: CheerioAPI, post: ReturnType<CheerioAPI>) =>
  [post.attr("subreddit-prefixed-name"), `u/${post.attr("author") ?? "[deleted]"}`, points(post.attr("score")), `${post.attr("comment-count") ?? "?"} comments`, day(post.attr("created-timestamp"))]
    .filter(Boolean)
    .join(" · ");

/** A Reddit page read from its own elements: a thread, a feed, or null for a page with neither, as a sign-in page has. */
export async function readReddit(html: string, address: string): Promise<Reading | null> {
  const $ = load(html);
  const posts = $("shreddit-post");
  if (posts.length === 0) return null;
  const pageTitle = $("title").first().text().trim();
  const thread = posts.filter((_, post) => $(post).attr("view-context") === "CommentsPage").first();
  if (thread.length === 0) {
    const rows = posts.toArray().map((element, index) => {
      const post = $(element);
      const permalink = post.attr("permalink");
      return `${index + 1}. ${post.attr("post-title") ?? ""}\n   ${permalink ? new URL(permalink, address).href : ""}\n   ${factsOf($, post)}`;
    });
    return { kind: "feed", title: pageTitle, markdown: `# ${pageTitle}\n\n${rows.join("\n\n")}` };
  }
  const lines = [factsOf($, thread)];
  const link = thread.attr("content-href");
  if (link && thread.attr("post-type") !== "text" && !link.includes(thread.attr("permalink") ?? "\0")) lines.push("", `Link: ${new URL(link, address).href}`);
  const textBody = thread.find('[slot="text-body"] [id$="-post-rtjson-content"]').first();
  const body = await bodyOf($, textBody.length ? textBody : thread.find('div[slot="text-body"]').first());
  if (body) lines.push("", body);
  const parts = await partsOf($, address);
  const comments = Number(thread.attr("comment-count"));
  return { kind: "thread", title: thread.attr("post-title") || pageTitle, post: lines.join("\n"), parts, comments: Number.isFinite(comments) && comments > 0 ? comments : null };
}

/** Puts the replies from a comment's own page in place of the link that hid them: the ones not shown already, at their depth. */
export function putBack(parts: Part[], more: More, page: Part[]): Part[] {
  const at = parts.indexOf(more);
  if (at < 0) return parts;
  const seen = new Set(parts.filter((part): part is Comment => part.kind === "comment").map(part => part.id));
  const anchor = page.find((part): part is Comment => part.kind === "comment" && part.id === more.parent);
  const shift = more.depth - 1 - (anchor ? anchor.depth : 0);
  const found = page
    .filter(part => !(part.kind === "comment" && seen.has(part.id)) && !(part.kind === "more" && part.parent === more.parent))
    .map(part => ({ ...part, depth: part.depth + shift }));
  return [...parts.slice(0, at), ...found, ...parts.slice(at + 1)];
}

/**
 * Opens a page through the browser service, without opening its folded parts:
 * its HTML, null when it can't be read, or "budget" when the Browser refused
 * it because Reddit's visits for now are used up.
 */
export type Open = (url: string) => Promise<string | null | "budget">;

function browserOpen(meta: Meta): Open | null {
  const service = config.PLAYWRIGHT_MICROSERVICE_URL;
  if (!service) return null;
  return async url => {
    // Nothing is begun that the scrape's own time can't see finished.
    const left = meta.abort.scrapeTimeout();
    if (left !== undefined && left < PAGE_NEEDS_MS) return "budget";
    try {
      // An optional visit: Kenward's Browser paces it and refuses it over Reddit's budget.
      const response = await fetch(service, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, timeout: 45_000, show_more: false, optional: true }),
        signal: AbortSignal.timeout(90_000),
      });
      const answer = (await response.json()) as { content?: string; pageStatusCode?: number; robotCheck?: boolean; budgetUsed?: boolean };
      if (answer.budgetUsed) return "budget";
      if (!response.ok || answer.robotCheck || (answer.pageStatusCode ?? 0) >= 400) return null;
      return answer.content ?? null;
    } catch (error) {
      meta.logger.warn("Reddit: a page of hidden replies couldn't be opened", { error });
      return null;
    }
  };
}

/** Opens up to `most` pages of hidden replies and puts their comments in place. */
export async function openHiddenReplies(thread: Thread, open: Open, most = MOST_HIDDEN_PAGES): Promise<Thread & { opened: number }> {
  if (thread.comments !== null && thread.comments > HIDDEN_REPLIES_UP_TO) return { ...thread, opened: 0 };
  most = Math.min(most, MOST_HIDDEN_PAGES);
  let { parts } = thread;
  let opened = 0;
  const tried = new Set<string>();
  const shownCount = () => parts.filter(part => part.kind === "comment").length;
  const allShown = () => thread.comments !== null && shownCount() >= thread.comments;
  while (opened < most && !allShown()) {
    const left = parts.filter((part): part is More => part.kind === "more" && !tried.has(part.url));
    const next = left.find(part => /\d/.test(part.label)) ?? left[0];
    if (!next) break;
    tried.add(next.url);
    const html = await open(next.url);
    // Reddit's visits for now are used up, or the scrape's time: no more hidden pages for this thread.
    if (html === "budget") break;
    opened += 1;
    const found = html ? await readReddit(html, next.url) : null;
    if (found?.kind === "thread") parts = putBack(parts, next, found.parts);
  }
  // Every comment the post counts is shown: the links left are Reddit's own, with nothing behind them.
  if (allShown()) parts = parts.filter(part => part.kind !== "more");
  return { ...thread, parts, opened };
}

export const redditPostprocessor: Postprocessor = {
  name: "reddit",
  shouldRun: (_meta: Meta, url: URL, postProcessorsUsed?: string[]) => !postProcessorsUsed?.includes("reddit") && isRedditPage(url),
  run: async (meta: Meta, engineResult: EngineScrapeResult) => {
    if (!engineResult.html || engineResult.statusCode >= 400) return engineResult;
    const reading = await readReddit(engineResult.html, engineResult.url);
    if (!reading) return engineResult;
    let markdown: string;
    if (reading.kind === "thread") {
      // The request may say how many pages of hidden replies to open (extractorPages): 0 opens none, and the thread
      // comes back with every comment on its page and a line for each link to hidden replies.
      const most = Math.min(meta.options?.extractorPages ?? MOST_HIDDEN_PAGES, MOST_HIDDEN_PAGES);
      const open = most > 0 ? browserOpen(meta) : null;
      const thread = open ? await openHiddenReplies(reading, open, most) : { ...reading, opened: 0 };
      markdown = threadMarkdown(thread);
      meta.logger.info("Reddit: read the thread", { comments: thread.comments, shown: thread.parts.filter(part => part.kind === "comment").length, opened: thread.opened });
    } else {
      markdown = reading.markdown;
    }
    return { ...engineResult, markdown, postprocessorsUsed: [...(engineResult.postprocessorsUsed ?? []), "reddit"] };
  },
};

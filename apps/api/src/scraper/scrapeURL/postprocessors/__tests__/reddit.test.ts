// Kenward's fork: the Reddit postprocessor, against small copies of Reddit's
// page structure as it was on 2026-11-29.

vi.mock("../../../../lib/html-to-markdown", () => ({
  // The general converter needs Firecrawl's native library; a comment's body is plain paragraphs here.
  parseMarkdown: async (html: string) =>
    html
      .replace(/<\/p>\s*<p>/g, "\n\n")
      .replace(/<[^>]+>/g, "")
      .trim(),
}));

import { HIDDEN_REPLIES_UP_TO, isRedditPage, openHiddenReplies, readReddit, redditPostprocessor, threadMarkdown, type Thread } from "../reddit";

vi.mock("../../../../config", () => ({ config: { PLAYWRIGHT_MICROSERVICE_URL: "http://browser.test/scrape" } }));

const comment = (id: string, author: string, depth: number, score: number, text: string, inner = "") =>
  `<shreddit-comment thingid="${id}" author="${author}" depth="${depth}" score="${score}" created="2026-03-0${depth + 2}T06:36:46+0000">
    <img alt="u/${author} avatar" src="https://example.com/${author}.png">
    <div id="${id}-comment-rtjson-content" slot="comment"><p>${text}</p></div>${inner}</shreddit-comment>`;

const more = (id: string, count?: number) =>
  `<a slot="more-comments-permalink" href="/r/framework/comments/1rildmm/comment/${id}/?force-legacy-sct=1">${count ? `<faceplate-number number="${count}">${count}</faceplate-number> more ${count === 1 ? "reply" : "replies"}` : "More replies"}</a>`;

const thread = (commentCount: number, comments: string) => `<html><head><title>Should I buy a Framework laptop? : r/framework</title></head><body>
  <shreddit-post post-title="Should I buy a Framework laptop?" author="WiseBear06" score="35" comment-count="${commentCount}" created-timestamp="2026-03-02T06:25:50+0000"
    subreddit-prefixed-name="r/framework" post-type="text" view-context="CommentsPage" permalink="/r/framework/comments/1rildmm/should_i_buy_a_framework_laptop/">
    <shreddit-post-text-body slot="text-body"><div slot="text-body"><div id="t3_1rildmm-post-rtjson-content"><p>I need a laptop for college.</p></div></div></shreddit-post-text-body>
  </shreddit-post>
  <shreddit-comments-page-ad><p>New gaming PCs up to 45% off</p></shreddit-comments-page-ad>
  ${comments}</body></html>`;

const MAIN = thread(
  4,
  comment("t1_a", "simism", 0, 26, 'I have daily driven a <a href="https://www.reddit.com/search/?q=framework+13&cId=x">framework 13</a> since 2022.', comment("t1_b", "WiseBear06", 1, 5, "How different is Linux?", more("t1_b", 2))) +
    comment("t1_c", "RevMen", 0, 9, "Support was slow."),
);
const HIDDEN = thread(4, comment("t1_b", "WiseBear06", 0, 5, "How different is Linux?", comment("t1_d", "simism", 1, 4, "A little different.") + comment("t1_e", "ArawakCC", 1, 2, "No more than macOS.")));
const URL_ = "https://www.reddit.com/r/framework/comments/1rildmm/should_i_buy_a_framework_laptop/";

describe("the Reddit postprocessor", () => {
  it("reads www.reddit.com and reddit.com, and not old.reddit.com or other sites", () => {
    expect(isRedditPage(new URL(URL_))).toBe(true);
    expect(isRedditPage(new URL("https://reddit.com/r/a/"))).toBe(true);
    expect(isRedditPage(new URL("https://old.reddit.com/r/a/"))).toBe(false);
    expect(isRedditPage(new URL("https://notreddit.com/"))).toBe(false);
    expect(redditPostprocessor.shouldRun({} as any, new URL(URL_), ["reddit"])).toBe(false);
  });

  it("reads a thread as its post and every comment, with authors, points, dates and nesting, and no ads, avatars or search links", async () => {
    const read = (await readReddit(MAIN, URL_)) as Thread & { kind: "thread" };
    const markdown = threadMarkdown(read);

    expect(read.comments).toBe(4);
    expect(markdown).toMatch(/^# Should I buy a Framework laptop\?\n\nr\/framework · u\/WiseBear06 · 35 points · 4 comments · 2026-03-02\n\nI need a laptop for college\.$/m);
    expect(markdown).toMatch(/^- \*\*simism\*\* · 26 points · 2026-03-02\n {2}I have daily driven a framework 13 since 2022\.$/m);
    expect(markdown).toMatch(/^ {2}- \*\*WiseBear06\*\* · 5 points · 2026-03-03\n {4}How different is Linux\?$/m);
    expect(markdown).toMatch(/^ {4}- \(2 more replies not opened: https:\/\/www\.reddit\.com\/r\/framework\/comments\/1rildmm\/comment\/t1_b\/\?force-legacy-sct=1\)$/m);
    expect(markdown).not.toMatch(/gaming PCs|avatar|search\/\?q=/);
  });

  it("opens a page of hidden replies and puts them in place, stopping once every comment the post counts is shown", async () => {
    const asked: string[] = [];
    const read = (await readReddit(MAIN, URL_)) as Thread & { kind: "thread" };

    const whole = await openHiddenReplies(read, async url => {
      asked.push(url);
      return HIDDEN;
    });

    expect(asked).toEqual(["https://www.reddit.com/r/framework/comments/1rildmm/comment/t1_b/?force-legacy-sct=1"]);
    expect(whole.parts.map(part => `${part.depth} ${part.kind === "comment" ? part.author : "more"}`)).toEqual(["0 simism", "1 WiseBear06", "2 simism", "2 ArawakCC", "0 RevMen"]);
    expect(threadMarkdown(whole)).not.toMatch(/not opened/);
  });

  it("opens no hidden replies for a thread over 75 comments, and stops when Reddit's visits are used up", async () => {
    expect(HIDDEN_REPLIES_UP_TO).toBe(75);
    const asked: string[] = [];
    const open = async (url: string) => {
      asked.push(url);
      return "budget" as const;
    };

    const big = (await readReddit(thread(76, comment("t1_a", "a", 0, 1, "Hi", more("t1_a", 3))), URL_)) as Thread & { kind: "thread" };
    expect((await openHiddenReplies(big, open)).opened).toBe(0);
    expect(asked).toEqual([]);

    const small = (await readReddit(MAIN, URL_)) as Thread & { kind: "thread" };
    const read = await openHiddenReplies(small, open);
    expect(asked).toHaveLength(1);
    expect(read.opened).toBe(0);
    expect(threadMarkdown(read)).toMatch(/2 more replies not opened/);
  });

  it("opens no hidden replies when the request asks for none (extractorPages: 0), and still reads every comment on the page", async () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ content: HIDDEN, pageStatusCode: 200 })));
    const meta = (extractorPages?: number) => ({ options: { extractorPages }, logger: { info: () => {}, warn: () => {} }, abort: { scrapeTimeout: () => undefined } }) as any;
    try {
      const none = await redditPostprocessor.run(meta(0), { url: URL_, html: MAIN, statusCode: 200 } as any);
      expect(fetched).not.toHaveBeenCalled();
      expect(none.markdown).toContain("**simism**");
      expect(none.markdown).toContain("**RevMen**");
      expect(none.markdown).toMatch(/\(2 more replies not opened: https:\/\/www\.reddit\.com\/r\/framework\/comments\/1rildmm\/comment\/t1_b\//);
      expect(none.postprocessorsUsed).toEqual(["reddit"]);

      // Left out, the extractor's own most: the hidden replies are opened and put in place.
      const all = await redditPostprocessor.run(meta(undefined), { url: URL_, html: MAIN, statusCode: 200 } as any);
      expect(fetched).toHaveBeenCalledTimes(1);
      expect(all.markdown).toContain("**ArawakCC**");
    } finally {
      fetched.mockRestore();
    }
  });

  it("reads a feed as one row for each post", async () => {
    const feed = await readReddit(
      `<html><head><title>r/framework</title></head><body>
        <shreddit-post post-title="Is Framework worth it?" author="a" score="12" comment-count="30" created-timestamp="2026-11-01T00:00:00+0000" subreddit-prefixed-name="r/framework" view-context="SubredditFeed" permalink="/r/framework/comments/1/is/"></shreddit-post>
        <shreddit-ad-post post-title="Buy a laptop"></shreddit-ad-post>
      </body></html>`,
      "https://www.reddit.com/r/framework/",
    );

    expect(feed).toEqual({ kind: "feed", title: "r/framework", markdown: "# r/framework\n\n1. Is Framework worth it?\n   https://www.reddit.com/r/framework/comments/1/is/\n   r/framework · u/a · 12 points · 30 comments · 2026-11-01" });
  });

  it("leaves a page with no Reddit post alone, as a sign-in page", async () => {
    expect(await readReddit("<html><head><title>Log in</title></head><body><form></form></body></html>", "https://www.reddit.com/login/")).toBeNull();
  });
});

// Kenward's fork: Amazon, extracted from its own page. A product page becomes
// the product's name, maker, rating, price and stock, its options, its "About
// this item" points, its description, its details, how its ratings split by
// stars, and Amazon's summary of its reviews with the quotes it gives. A search
// page becomes one row per product. The general step keeps Amazon's menus
// (about 3,000 characters of them before the product, measured 2026-12-02),
// its ads and its carousels of other products, and loses the rating split,
// which Amazon keeps in its elements' labels.
//
// Signed out, Amazon shows no customer reviews on a product page ("Sign in to
// see customer reviews", checked 2026-12-02), and Kenward never signs in: its
// summary of the reviews, with a few quotes from them, is what a signed-out
// visitor gets, and the page says so.

import { load, type CheerioAPI } from "cheerio";
import type { Meta } from "..";
import type { Postprocessor } from ".";
import type { EngineScrapeResult } from "../engines";
import { parseMarkdown } from "../../../lib/html-to-markdown";

type Node = ReturnType<CheerioAPI>;

/** Words on one line, without Amazon's left-to-right marks. */
const flat = (text: string | undefined | null) =>
  (text ?? "")
    .replace(/[‎‏]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Whether an address is on one of Amazon's shops: amazon.com, amazon.co.uk, amazon.de and the rest. */
export function isAmazonPage(url: URL): boolean {
  return /^(www\.|smile\.)?amazon\.(com|ca|com\.mx|com\.br|co\.uk|de|fr|it|es|nl|se|pl|com\.be|ie|com\.tr|ae|sa|eg|in|sg|com\.au|co\.jp)$/i.test(url.hostname);
}

/** The first price among these places, as Amazon writes it for a screen reader ("$59.99"). */
function priceIn($: CheerioAPI, places: string[]): string | null {
  for (const place of places) {
    for (const element of $(place).toArray()) {
      const price = flat($(element).text()).match(/[^\d\s]{0,4}\s?\d[\d.,\s]*\d(?:\s?[^\d\s.,]{1,4})?/)?.[0];
      if (price) return price.trim();
    }
  }
  return null;
}

/** A product's details as name and value, from the three tables Amazon keeps them in, each name once. */
function detailsOf($: CheerioAPI): [string, string][] {
  const details = new Map<string, string>();
  const add = (name: string, value: string) => {
    name = flat(name).replace(/\s*:$/, "");
    value = flat(value);
    if (name && value && !details.has(name)) details.set(name, value);
  };
  $("#productOverview_feature_div tr").each((_, row) => {
    const cells = $(row).find("td");
    if (cells.length >= 2) add(cells.first().text(), cells.last().text());
  });
  $('[id^="productDetails_"] tr').each((_, row) => {
    const name = $(row).find("th").first();
    const value = $(row).find("td").last();
    if (name.length && value.length) add(name.text(), value.text());
  });
  $("#detailBullets_feature_div li, #detailBulletsWrapper_feature_div li").each((_, item) => {
    const parts = $(item).find("span.a-list-item > span");
    if (parts.length >= 2) add(parts.first().text(), parts.last().text());
  });
  // Its rating and rank are shown elsewhere, with their links.
  for (const name of ["Customer Reviews", "Best Sellers Rank"]) details.delete(name);
  return [...details];
}

/** The rating split: "84%" of ratings with 5 stars, and so on, from the labels Amazon gives screen readers. */
function starsOf($: CheerioAPI): string[] {
  const split = new Map<number, string>();
  $('#histogramTable [aria-label], #cm_cr_dp_d_rating_histogram [aria-label], [data-hook="cr-histogram"] [aria-label]').each((_, element) => {
    const found = ($(element).attr("aria-label") ?? "").match(/^(\d+) percent of reviews have (\d) stars?/i);
    if (found && !split.has(Number(found[2]))) split.set(Number(found[2]), `${found[1]}%`);
  });
  if (split.size === 0) return [];
  return [5, 4, 3, 2, 1].map(stars => `${stars} star${stars === 1 ? "" : "s"}: ${split.get(stars) ?? "0%"}`);
}

/** Amazon's summary of the reviews ("Customers say"), with each topic's count, summary and quotes. */
function customersSay($: CheerioAPI, base: string): string[] {
  const box = $('[data-cel-widget="cr-product-insights-detail-page"]').first();
  const summary = flat(box.find('[data-testid="overall-summary"]').text())
    .replace(/AI Generated from the text of customer reviews.*$/i, "")
    .trim();
  if (!summary) return [];
  const lines = [summary];
  box.find('[data-testid^="bottomsheet-content-"]').each((_, element) => {
    const topic = $(element);
    const counted = flat(topic.find('[data-testid="mentions-inline"] > span').first().text());
    const about = flat(topic.find('[data-testid="aspect-summary"]').first().text());
    const name = (topic.attr("data-testid") ?? "").replace(/^bottomsheet-content-/, "");
    lines.push("", `- **${name.charAt(0).toUpperCase()}${name.slice(1)}**${counted ? ` (${counted})` : ""}: ${about}`);
    topic.find('a[data-testid="read-more"]').each((_, link) => {
      const quote = $(link).parent().clone();
      quote.find('a, [aria-hidden="true"]').remove();
      const words = flat(quote.text());
      const href = $(link).attr("href");
      if (words) lines.push(`  - "${words}"${href ? ` (${new URL(href, base).href})` : ""}`);
    });
  });
  return lines;
}

/** The options chosen on the page: "Size: 6 Quarts". */
function optionsOf($: CheerioAPI): string[] {
  const chosen = $('[id^="inline-twister-dim-title-"]')
    .map((_, element) => flat($(element).text()))
    .get();
  if (chosen.length) return chosen.filter(Boolean);
  // The older layout: a label and the choice beside it.
  return $("#twister .a-row")
    .map((_, row) => {
      const name = flat($(row).find("label").first().text()).replace(/:$/, "");
      const value = flat($(row).find(".selection").first().text());
      return name && value ? `${name}: ${value}` : "";
    })
    .get()
    .filter(Boolean);
}

/** A part of the page as Markdown, or "" when it has no words. */
async function markdownOf(element: Node): Promise<string> {
  if (element.length === 0 || !flat(element.text())) return "";
  return (await parseMarkdown(element.html() ?? "")).trim();
}

/** A product page as Markdown, or null when the page has no product on it. */
export async function readProduct(html: string, address: string): Promise<string | null> {
  const $ = load(html);
  const title = flat($("#productTitle").text());
  if (!title) return null;
  $("script, style, noscript").remove();

  const asin = ($("#ASIN").attr("value") ?? address.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i)?.[1] ?? "").toUpperCase();
  const byline = $("#bylineInfo .author").length
    ? $("#bylineInfo .author")
        .map((_, author) => flat($(author).text()))
        .get()
        .join(", ")
    : flat($("#bylineInfo").text()).replace(/^Visit the (.+) Store$/i, "Brand: $1");
  const rating = flat($("#acrPopover").attr("title"));
  const ratings = flat($("#acrCustomerReviewText").first().text()).replace(/[()]/g, "");
  const price = priceIn($, [
    "#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen",
    "#corePrice_feature_div .a-price .a-offscreen",
    "#apex_desktop .priceToPay .a-offscreen",
    "#tmmSwatches .a-button-selected .slot-price",
    "#price",
  ]);
  const listPrice = priceIn($, ["#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen", "#apex_desktop .basisPrice .a-offscreen", '#corePrice_feature_div .a-text-price[data-a-strike="true"] .a-offscreen']);
  const format = flat($("#tmmSwatches .a-button-selected .slot-title, #tmmSwatches .swatchElement.selected .a-button-text > span").first().text());
  const stock = flat($("#availability").first().text());

  const facts = [
    byline,
    rating ? `${rating}${ratings ? ` (${ratings})` : ""}` : "",
    price ? `${price}${listPrice && listPrice !== price ? ` (list price ${listPrice})` : ""}` : "",
    format ? `Format: ${format}` : "",
    stock,
  ].filter(Boolean);
  const lines = [`# ${title}`, "", facts.join(" · ")];
  const options = optionsOf($);
  if (options.length) lines.push("", `Chosen: ${options.join(" · ")}`);
  if (asin) lines.push("", `ASIN ${asin} · ${new URL(`/dp/${asin}`, address).href}`);

  const points = $("#feature-bullets li")
    .map((_, item) => flat($(item).text()))
    .get()
    .filter(Boolean);
  if (points.length) lines.push("", "## About this item", "", ...points.map(point => `- ${point}`));

  const description = (await markdownOf($("#bookDescription_feature_div .a-expander-content").first())) || (await markdownOf($("#bookDescription_feature_div").first())) || (await markdownOf($("#productDescription").first()));
  if (description) lines.push("", "## Description", "", description);

  const editorial = await markdownOf($("#editorialReviews_feature_div .a-section").first());
  if (editorial) lines.push("", "## Editorial reviews", "", editorial);

  const details = detailsOf($);
  if (details.length) lines.push("", "## Product details", "", ...details.map(([name, value]) => `- ${name}: ${value}`));

  const stars = starsOf($);
  if (stars.length) lines.push("", "## Ratings", "", stars.join(" · "));

  const said = customersSay($, address);
  if (said.length) lines.push("", "## Customers say (Amazon's summary of the reviews, made by its AI)", "", ...said);
  lines.push("", "Amazon shows customer reviews only to visitors who are signed in, so none are here.");
  return lines.join("\n");
}

/** A search page as Markdown: one row per product, ads left out, or null when it has no results. */
export function readSearch(html: string, address: string): string | null {
  const $ = load(html);
  const results = $('[data-component-type="s-search-result"]');
  if (results.length === 0) return null;
  const pageTitle = flat($("title").first().text());
  const count = flat($('[data-component-type="s-result-info-bar"] h2, [data-component-type="s-result-info-bar"] span').first().text());
  const seen = new Set<string>();
  const rows: string[] = [];
  results.each((_, element) => {
    const item = $(element);
    const asin = item.attr("data-asin");
    // A sponsored result is an ad: the same product is usually in the list on its own too.
    const sponsored = /^Sponsored\b/i.test(item.find("h2").attr("aria-label") ?? "") || item.find(".puis-sponsored-label-text, [data-component-type='sp-sponsored-result']").length > 0;
    if (!asin || sponsored || seen.has(asin)) return;
    seen.add(asin);
    const name = flat(item.find('[data-cy="title-recipe"] h2').first().text()) || flat(item.find("h2").first().text());
    const fullName = flat(item.find('[data-cy="title-recipe"]').first().text()) || name;
    // Its own price, not the "More Buying Choices" one of used and other sellers' offers.
    const priceBlock = item.find('[data-cy="price-recipe"]').length ? item.find('[data-cy="price-recipe"]') : item;
    const price = flat(priceBlock.find(".a-price:not(.a-text-price) .a-offscreen").first().text());
    // The list price is struck through; a multipack's price per item ("$4.45/count") isn't.
    const listPrice = flat(priceBlock.find('.a-price.a-text-price[data-a-strike="true"] .a-offscreen').first().text());
    const rating = flat(item.find('[aria-label*="out of 5 stars"]').first().attr("aria-label")).replace(/, rating details$/i, "");
    const ratings = flat(item.find('[aria-label$=" ratings"], [aria-label$=" rating"]').first().attr("aria-label"));
    const bought = flat(item.find('[data-cy="reviews-block"]').text()).match(/[\d.,]+K?\+? bought in past (?:month|week)/i)?.[0];
    const badge = flat(item.find(".a-badge-text").first().text());
    const facts = [price ? `${price}${listPrice && listPrice !== price ? ` (list price ${listPrice})` : ""}` : "", rating ? `${rating}${ratings ? ` (${ratings})` : ""}` : "", bought ?? "", badge].filter(Boolean);
    rows.push(`${rows.length + 1}. ${fullName}\n   ${new URL(`/dp/${asin}`, address).href}${facts.length ? `\n   ${facts.join(" · ")}` : ""}`);
  });
  const next = $("a.s-pagination-next").attr("href");
  const lines = [`# ${pageTitle}`];
  if (count) lines.push("", count);
  lines.push("", rows.join("\n\n"));
  if (next) lines.push("", `Next page: ${new URL(next, address).href}`);
  return lines.join("\n");
}

/** An Amazon page as Markdown: a product, a search, or null for any other page, which the general step converts. */
export async function readAmazon(html: string, address: string): Promise<string | null> {
  return (await readProduct(html, address)) ?? readSearch(html, address);
}

export const amazonPostprocessor: Postprocessor = {
  name: "amazon",
  shouldRun: (_meta: Meta, url: URL, postProcessorsUsed?: string[]) => !postProcessorsUsed?.includes("amazon") && isAmazonPage(url),
  run: async (meta: Meta, engineResult: EngineScrapeResult) => {
    if (!engineResult.html || engineResult.statusCode >= 400) return engineResult;
    const markdown = await readAmazon(engineResult.html, engineResult.url);
    if (!markdown) return engineResult;
    meta.logger.info("Amazon: extracted the page", { characters: markdown.length });
    return { ...engineResult, markdown, postprocessorsUsed: [...(engineResult.postprocessorsUsed ?? []), "amazon"] };
  },
};

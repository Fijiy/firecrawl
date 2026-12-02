// Kenward's fork: the Amazon postprocessor, against small copies of Amazon's
// page structure as it was on 2026-12-02.

vi.mock("../../../../lib/html-to-markdown", () => ({
  // The general converter needs Firecrawl's native library; a description is plain paragraphs here.
  parseMarkdown: async (html: string) =>
    html
      .replace(/<\/p>\s*<p>/g, "\n\n")
      .replace(/<[^>]+>/g, "")
      .trim(),
}));

import { amazonPostprocessor, isAmazonPage, readAmazon } from "../amazon";

const topic = (name: string, mentions: string, summary: string, quote: string, review: string) => `
  <div data-testid="bottomsheet-content-${name}"><div><div data-testid="mentions-inline"><span>${mentions}</span><span aria-hidden="true">${mentions.toUpperCase()}</span></div></div>
    <span data-testid="aspect-summary">${summary}</span>
    <div><span><span aria-hidden="true">"</span><span><span>${quote}</span></span><span aria-hidden="true">"</span>
      <a href="/portal/customer-reviews/srp/-/${review}" data-testid="read-more"><span>Read more</span></a></span></div>
  </div>`;

const PRODUCT = `<html><head><title>Amazon.com: Instant Pot Duo</title></head><body>
  <header id="navbar-main"><a>Hello, sign in</a><a>Account &amp; Lists</a><a>Today's Deals</a></header>
  <input type="hidden" id="ASIN" value="B00FLYWNYQ">
  <span id="productTitle"> Instant Pot Duo 6 Qt 7-in-1 Electric Pressure Cooker </span>
  <a id="bylineInfo">Visit the Instant Pot Store</a>
  <span id="acrPopover" title="4.7 out of 5 stars"></span><span id="acrCustomerReviewText">(186,898)</span>
  <div id="corePriceDisplay_desktop_feature_div"><span class="a-price priceToPay"><span class="a-offscreen">$59.99</span></span>
    <span class="basisPrice"><span class="a-price a-text-price"><span class="a-offscreen">$109.99</span></span></span></div>
  <div id="availability"><span>Only 11 left in stock - order soon.</span><script>P.when("A").execute(function(){})</script></div>
  <div id="inline-twister-row-size_name"><span id="inline-twister-dim-title-size_name">Size: 6 Quarts</span></div>
  <div id="feature-bullets"><ul><li><span class="a-list-item"> 7-IN-1 FUNCTIONALITY: Pressure cook, slow cook. </span></li><li><span class="a-list-item">QUICK CLEAN UP: Dishwasher-safe lid.</span></li></ul></div>
  <div id="productDescription"><p>The original all-in-one cooker.</p></div>
  <div id="productOverview_feature_div"><table><tr><td>Brand</td><td>Instant Pot</td></tr><tr><td>Capacity</td><td>5.68 liters</td></tr></table></div>
  <table id="productDetails_techSpec_section_1"><tr><th> Brand </th><td>&lrm;Instant Pot</td></tr><tr><th>Wattage</th><td>&lrm;1000 watts</td></tr></table>
  <table id="productDetails_detailBullets_sections1"><tr><th>Customer Reviews</th><td>4.7 out of 5 stars</td></tr><tr><th>ASIN</th><td>B00FLYWNYQ</td></tr></table>
  <div id="cm_cr_dp_d_rating_histogram"><a aria-label="84 percent of reviews have 5 stars"></a><a aria-label="9 percent of reviews have 4 stars"></a><a aria-label="3 percent of reviews have 3 stars"></a><a aria-label="1 percent of reviews have 2 stars"></a><a aria-label="3 percent of reviews have 1 stars"></a></div>
  <div data-cel-widget="cr-product-insights-detail-page"><h3 data-testid="heading">Customers say</h3>
    <div data-testid="overall-summary">Customers find the pressure cooker fantastic and easy to use.<span data-testid="ai-disclaimer">AI Generated from the text of customer reviews</span></div>
    ${topic("performance", "27104 customers mention performance, 26295 positive, 809 negative", "Customers love the performance.", "Love it! Cooked beef stew very quickly....", "R3MMJAR6IWSL4Y")}
    ${topic("ease of use", "10022 customers mention ease of use, 9169 positive, 853 negative", "Customers find it easy to use.", "So easy to use.", "R1G6MV0R2ET17A")}
  </div>
  <div id="CustomerTopReviewsCards"><a href="/ap/signin">Sign in</a> to see customer reviews.</div>
  <div id="sp_detail_thematic">Sponsored: Ninja Foodi 8 Qt</div>
</body></html>`;

const BOOK = `<html><body>
  <span id="productTitle">Project Hail Mary: A Novel</span>
  <div id="bylineInfo"><span class="author"><a>Andy Weir</a> <span>(Author)</span></span> <span>Format: Hardcover</span></div>
  <span id="acrPopover" title="4.7 out of 5 stars"></span><span id="acrCustomerReviewText">(288,762)</span>
  <div id="tmmSwatches"><span class="a-button-selected"><span class="slot-title">Hardcover</span><span class="slot-price">$19.29</span></span></div>
  <div id="availability">In Stock</div>
  <div id="bookDescription_feature_div"><div class="a-expander-content"><p>A lone astronaut must save the earth.</p><p>Or does he?</p></div></div>
  <div id="detailBullets_feature_div"><ul><li><span class="a-list-item"><span>Publisher &rlm; : &lrm;</span><span>Ballantine Books</span></span></li><li><span class="a-list-item"><span>Print length &rlm; : &lrm;</span><span>496 pages</span></span></li></ul></div>
</body></html>`;

const result = (asin: string, title: string, { sponsored = false, price = "$21.99", was = "", each = "", used = "", bought = "10K+ bought in past month", badge = "" } = {}) => `
  <div data-component-type="s-search-result" data-asin="${asin}">
    ${badge ? `<span class="a-badge-text">${badge}</span>` : ""}
    <div data-cy="title-recipe"><a href="/x/dp/${asin}/ref=sr_1_1"><h2 aria-label="${sponsored ? "Sponsored Ad - " : ""}${title.split(",")[0]}"><span>${title.split(",")[0]}</span></h2></a>${title.slice(title.indexOf(","))}</div>
    <div data-cy="reviews-block"><span aria-label="4.6 out of 5 stars, rating details"></span><a aria-label="6,369 ratings">(6.3K)</a> <span>${bought}</span></div>
    <div data-cy="price-recipe"><span class="a-price"><span class="a-offscreen">${price}</span></span>${each ? ` (<span class="a-price a-text-price" data-a-size="b" data-a-color="secondary"><span class="a-offscreen">${each}</span></span>/count)` : ""}${was ? `<span class="a-price a-text-price" data-a-size="b" data-a-strike="true"><span class="a-offscreen">${was}</span></span>` : ""}</div>
    ${used ? `<div data-cy="secondary-offer-recipe">More Buying Choices<span class="a-price"><span class="a-offscreen">${used}</span></span></div>` : ""}
  </div>`;

const SEARCH = `<html><head><title>Amazon.com : usb c hub</title></head><body>
  <div data-component-type="s-result-info-bar"><h2>1-16 of over 10,000 results for "usb c hub"</h2></div>
  ${result("B0BQLLB61B", "Anker USB C Hub, 5-in-1 USBC to HDMI Splitter", { sponsored: true })}
  ${result("B0DXJQT19B", "Anker USB C Hub, 7in1 Multi-Port USB Adapter (Charger Not Included)", { was: "$25.99", badge: "Overall Pick" })}
  ${result("B0BY27XSJ3", "Belkin 100W 10Gbps Multiport USB-C Hub, 4 USB-C Ports", { price: "$42.99", used: "$27.47", bought: "" })}
  ${result("B07BNSVXG8", "Swim Goggles, Pack of 2", { price: "$8.89", each: "$4.45", bought: "" })}
  ${result("B0DXJQT19B", "Anker USB C Hub, 7in1 Multi-Port USB Adapter (Charger Not Included)")}
  <a class="s-pagination-next" href="/s?k=usb+c+hub&amp;page=2">Next</a>
</body></html>`;

describe("the Amazon postprocessor", () => {
  it("reads Amazon's shops and no other site", () => {
    for (const address of ["https://www.amazon.com/dp/B00FLYWNYQ", "https://amazon.co.uk/dp/B00FLYWNYQ", "https://www.amazon.co.jp/s?k=usb", "https://www.amazon.de/dp/x"]) expect(isAmazonPage(new URL(address))).toBe(true);
    for (const address of ["https://aws.amazon.com/ec2/", "https://www.amazon.jobs/en/", "https://www.audible.com/pd/x", "https://amazon.example.com/dp/x"]) expect(isAmazonPage(new URL(address))).toBe(false);
  });

  it("extracts a product: its facts, points, description, details, rating split and Amazon's summary of its reviews, without the menus or ads", async () => {
    const markdown = (await readAmazon(PRODUCT, "https://www.amazon.com/dp/B00FLYWNYQ?th=1"))!;
    expect(markdown).toMatch(/^# Instant Pot Duo 6 Qt 7-in-1 Electric Pressure Cooker\n\nBrand: Instant Pot · 4\.7 out of 5 stars \(186,898\) · \$59\.99 \(list price \$109\.99\) · Only 11 left in stock - order soon\.\n\nChosen: Size: 6 Quarts\n\nASIN B00FLYWNYQ · https:\/\/www\.amazon\.com\/dp\/B00FLYWNYQ\n/);
    expect(markdown).toContain("## About this item\n\n- 7-IN-1 FUNCTIONALITY: Pressure cook, slow cook.\n- QUICK CLEAN UP: Dishwasher-safe lid.");
    expect(markdown).toContain("## Description\n\nThe original all-in-one cooker.");
    // Each detail once, without Amazon's left-to-right marks, and without the rating it shows elsewhere.
    expect(markdown).toContain("## Product details\n\n- Brand: Instant Pot\n- Capacity: 5.68 liters\n- Wattage: 1000 watts\n- ASIN: B00FLYWNYQ\n");
    expect(markdown).toContain("## Ratings\n\n5 stars: 84% · 4 stars: 9% · 3 stars: 3% · 2 stars: 1% · 1 star: 3%");
    expect(markdown).toContain("Customers find the pressure cooker fantastic and easy to use.\n\n- **Performance** (27104 customers mention performance, 26295 positive, 809 negative): Customers love the performance.\n" + '  - "Love it! Cooked beef stew very quickly...." (https://www.amazon.com/portal/customer-reviews/srp/-/R3MMJAR6IWSL4Y)');
    expect(markdown).toContain("- **Ease of use** (10022");
    expect(markdown).toMatch(/Amazon shows customer reviews only to visitors who are signed in, so none are here\.$/);
    for (const left of ["Hello, sign in", "Today's Deals", "Ninja Foodi", "P.when", "AI Generated"]) expect(markdown).not.toContain(left);
  });

  it("extracts a book: its author, format and price, its description in paragraphs, and its details", async () => {
    const markdown = (await readAmazon(BOOK, "https://www.amazon.com/dp/0593135202"))!;
    expect(markdown).toMatch(/^# Project Hail Mary: A Novel\n\nAndy Weir \(Author\) · 4\.7 out of 5 stars \(288,762\) · \$19\.29 · Format: Hardcover · In Stock\n\nASIN 0593135202 · https:\/\/www\.amazon\.com\/dp\/0593135202/);
    expect(markdown).toContain("## Description\n\nA lone astronaut must save the earth.\n\nOr does he?");
    expect(markdown).toContain("- Publisher: Ballantine Books\n- Print length: 496 pages");
    expect(markdown).not.toContain("## Ratings");
  });

  it("extracts a search: one row per product with its own price (a multipack's price per item isn't its list price), ads and repeats left out, and the next page", async () => {
    const markdown = (await readAmazon(SEARCH, "https://www.amazon.com/s?k=usb+c+hub"))!;
    expect(markdown).toBe(
      [
        "# Amazon.com : usb c hub",
        "",
        '1-16 of over 10,000 results for "usb c hub"',
        "",
        "1. Anker USB C Hub, 7in1 Multi-Port USB Adapter (Charger Not Included)\n   https://www.amazon.com/dp/B0DXJQT19B\n   $21.99 (list price $25.99) · 4.6 out of 5 stars (6,369 ratings) · 10K+ bought in past month · Overall Pick",
        "",
        "2. Belkin 100W 10Gbps Multiport USB-C Hub, 4 USB-C Ports\n   https://www.amazon.com/dp/B0BY27XSJ3\n   $42.99 · 4.6 out of 5 stars (6,369 ratings)",
        "",
        "3. Swim Goggles, Pack of 2\n   https://www.amazon.com/dp/B07BNSVXG8\n   $8.89 · 4.6 out of 5 stars (6,369 ratings)",
        "",
        "Next page: https://www.amazon.com/s?k=usb+c+hub&page=2",
      ].join("\n"),
    );
  });

  it("leaves any other Amazon page, and a check page, to the general step", async () => {
    expect(await readAmazon("<html><body><h4>Check the box to continue.</h4><label><input type=checkbox> I am human</label></body></html>", "https://www.amazon.com/dp/B00FLYWNYQ")).toBeNull();
    const result = { url: "https://www.amazon.com/gp/help/customer/display.html", html: "<html><body><h1>Help</h1></body></html>", statusCode: 200 } as any;
    const meta = { logger: { info: () => {}, warn: () => {} } } as any;
    expect(await amazonPostprocessor.run(meta, result)).toBe(result);
  });

  it("names itself in postprocessorsUsed when it extracted the page", async () => {
    const meta = { logger: { info: () => {}, warn: () => {} } } as any;
    const done = await amazonPostprocessor.run(meta, { url: "https://www.amazon.com/dp/B00FLYWNYQ", html: PRODUCT, statusCode: 200 } as any);
    expect(done.postprocessorsUsed).toEqual(["amazon"]);
    expect(amazonPostprocessor.shouldRun(meta, new URL("https://www.amazon.com/dp/B00FLYWNYQ"), ["amazon"])).toBe(false);
  });
});

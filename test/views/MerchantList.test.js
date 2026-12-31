const { expect } = require("chai");

let MerchantList;
try {
  MerchantList = require("../../dist/views/components/MerchantList");
} catch {
  MerchantList = require("../../src/views/components/MerchantList");
}

const {
  MERCHANTS_LINK_LABEL,
  uncategorizedSentence,
  renderUncategorizedMerchantsLine,
} = MerchantList;

describe("No-category line (#769), landing on To sort (#2480)", () => {
  it("names the link label", () => {
    expect(MERCHANTS_LINK_LABEL).to.equal("Sort them →");
  });

  it("reads the sentence in singular and plural", () => {
    expect(uncategorizedSentence(86)).to.equal("86 transactions have no category");
    expect(uncategorizedSentence(1)).to.equal("1 transaction has no category");
  });

  it("renders the one-line link to To sort with the count, or nothing when there are no rows", () => {
    expect(renderUncategorizedMerchantsLine(0)).to.equal("");
    const html = renderUncategorizedMerchantsLine(86);
    expect(html).to.contain('data-testid="uncategorized-merchants-line"');
    expect(html).to.contain("86 transactions have no category.");
    expect(html).to.contain('data-testid="uncategorized-merchants-link"');
    expect(html).to.contain("Sort them →");
    expect(html).to.contain('hx-get="/api/categories?show=to-sort"');
    expect(html).not.to.match(/\son[a-z]+=/);
  });

  it("scopes the link to the days given", () => {
    const html = renderUncategorizedMerchantsLine(2, { importedFrom: "2026-03-01", importedTo: "2026-08-31" });
    expect(html).to.contain('href="/api/categories?show=to-sort&amp;dateFrom=2026-03-01&amp;dateTo=2026-08-31"');
  });
});

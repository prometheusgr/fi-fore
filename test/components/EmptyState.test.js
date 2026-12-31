const { expect } = require("chai");
const { renderEmptyState } = require("../../dist/views/components/EmptyState");

describe("renderEmptyState", () => {
  it("navigates with an htmx link when given a URL", () => {
    const html = renderEmptyState({ message: "Nothing yet.", actionLabel: "Add", actionUrl: "/things" });
    expect(html).to.match(/<a href="\/things"[^>]*hx-get="\/things"/);
  });

  it("renders an in-page button when only a controller action is given (#699)", () => {
    const html = renderEmptyState({ message: "Nothing yet.", actionLabel: "Add", action: "do-thing" });
    expect(html).to.match(/<button type="button" class="btn btn-primary" data-testid="empty-state-action" data-action="do-thing">Add<\/button>/);
    expect(html).to.not.include("hx-get");
  });

  it("renders a secondary button when quiet, for an empty state beside a page's own primary action (#1073)", () => {
    const html = renderEmptyState({ message: "Nothing yet.", actionLabel: "Add", actionUrl: "/things", quiet: true });
    expect(html).to.match(/<a href="\/things" class="btn btn-secondary"/);
    expect(html).to.not.include("btn-primary");
  });
});

const { expect } = require("chai");

let NavigationView;
try {
  NavigationView = require("../../dist/views/NavigationView");
} catch {
  NavigationView = require("../../src/views/NavigationView");
}

const { generateNavigation, SETUP_GROUPS } = NavigationView;

describe("NavigationView", () => {
  describe("page name (K3, #2374)", () => {
    const h1 = (html) => html.match(/<h1[^>]*>[\s\S]*?<\/h1>/)[0];

    it("renders the page name as the page's one h1", () => {
      const html = NavigationView.generatePageWrapper("Transactions", "<p>x</p>", "transactions");

      expect(html.match(/<h1[\s>]/g)).to.have.length(1);
      expect(h1(html)).to.match(/^<h1 class="app-bar-page" data-testid="page-name">Transactions<\/h1>$/);
      expect(html).to.not.include("fi-fore :");
    });

    it("has no separate page header on any page", () => {
      for (const title of ["Check-in", "Trends · Charges", "Transactions"]) {
        const html = NavigationView.generatePageWrapper(title, "<p>x</p>");
        expect(html, title).not.to.include("app-header");
      }
    });

    it("shows a lens page's name and gives its lens to screen readers only, title unchanged", () => {
      const html = NavigationView.generatePageWrapper("Trends · Charges", "<p>x</p>", "month");

      expect(h1(html)).to.equal('<h1 class="app-bar-page" data-testid="page-name">Trends<span class="sr-only"> · Charges</span></h1>');
      expect(html).to.include("<title>Trends · Charges - fi-fore</title>");
    });

    it("hides the lens of Trends and Outlook only, never part of another title that holds ' · '", () => {
      expect(h1(NavigationView.generatePageWrapper("Scenario: Move · Cash", ""))).to.equal('<h1 class="app-bar-page" data-testid="page-name">Scenario: Move · Cash</h1>');
      expect(h1(NavigationView.generatePageWrapper("Outlook · Trends", ""))).to.equal('<h1 class="app-bar-page" data-testid="page-name">Outlook<span class="sr-only"> · Trends</span></h1>');
    });

    it("escapes the name", () => {
      expect(h1(NavigationView.generatePageWrapper("<x>", ""))).to.include("&lt;x&gt;");
    });
  });

  describe("merged nav bar", () => {
    it("renders the brand inside the top bar", () => {
      const html = generateNavigation("days");
      const bar = html.slice(html.indexOf('data-testid="nav-bar"'), html.indexOf('data-testid="nav-bottom-bar"'));

      expect(bar).to.include('data-testid="app-bar-brand"');
      expect(bar).to.include('href="/home"');
      expect(bar).to.include("fi-fore");
    });

    it("keeps one h1 per page, the page name in the content area (#2066, #2374)", () => {
      const html = NavigationView.generatePageWrapper("Check-in", "<p>x</p>", "days");

      expect(html.match(/<h1[\s>]/g)).to.have.length(1);
    });
  });

  describe("breadcrumb trail (#1434)", () => {
    it("puts one hidden trail container right after the navigation, for the controller to fill", () => {
      const html = NavigationView.generatePageWrapper("Check-in", "<p>x</p>", "days");

      const trail = html.match(/<nav [^>]*data-testid="breadcrumb-trail"[^>]*>/g);
      expect(trail).to.have.length(1);
      expect(trail[0]).to.include('aria-label="Breadcrumb"').and.match(/\shidden[\s>]/);
      expect(html.indexOf('data-testid="breadcrumb-trail"')).to.be.greaterThan(html.indexOf('data-testid="nav-bottom-bar"'));
      expect(html.indexOf('data-testid="breadcrumb-trail"')).to.be.lessThan(html.indexOf('class="page-content"'));
    });

    it("drops the dead hierarchy breadcrumbs", () => {
      expect(NavigationView.generateBreadcrumbs).to.equal(undefined);
      expect(NavigationView.generateNavigationStyles()).to.not.match(/\.breadcrumbs\b/);
    });
  });

  describe("generateNavigation()", () => {
    it("renders Check-in, Trends and Outlook as links with stable test ids", () => {
      const html = generateNavigation("days");

      expect(html).to.match(/data-testid="nav-item-days"[^>]*href="\/days"|href="\/days"[^>]*data-testid="nav-item-days"/);
      expect(html).to.include('href="/api/month"');
      expect(html).to.include('href="/years"');
      for (const id of ["days", "month", "year", "whatif", "setup"]) {
        expect(html, id).to.include(`data-testid="nav-item-${id}"`);
      }
      expect(html).to.include(">Check-in<");
      expect(html).to.not.match(/>\s*Week\s*</);
      expect(html).to.include(">Trends<");
      expect(html).to.include(">Outlook<");
      expect(html).to.not.include(">Days<");
    });

    it("puts Home first, above Days (#1168)", () => {
      expect(NavigationView.NAVIGATION_ITEMS[0]).to.include({ id: "home", label: "Home", url: "/home" });
      expect(NavigationView.NAVIGATION_ITEMS[1].id).to.equal("days");
      const html = generateNavigation("home");
      expect(html).to.match(/data-testid="nav-item-home"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="nav-item-home"/);
    });

    it("renders a labelled top bar and a bottom bar", () => {
      const html = generateNavigation("days");

      expect(html).to.match(/<nav[^>]*data-testid="nav-bar"[^>]*aria-label="[^"]+"|<nav[^>]*aria-label="[^"]+"[^>]*data-testid="nav-bar"/);
      expect(html).to.match(/<nav[^>]*data-testid="nav-bottom-bar"[^>]*aria-label="[^"]+"|<nav[^>]*aria-label="[^"]+"[^>]*data-testid="nav-bottom-bar"/);
    });

    it("the merged bar includes the brand and account summary is in the page body (#2343)", () => {
      const html = NavigationView.generatePageWrapper("Check-in", "<p>x</p>", "days");
      const bar = html.slice(html.indexOf('data-testid="nav-bar"'), html.indexOf('data-testid="nav-bottom-bar"'));

      expect(bar).to.include('data-testid="app-bar-brand"');
      expect(html).to.include('data-testid="nav-account-summary"');
    });

    it("has no Admin dropdown", () => {
      const html = generateNavigation("days");

      expect(html).to.not.include("Admin");
      expect(html).to.not.include("nav-dropdown");
      expect(html).to.not.include("nav-parent");
    });

    it("emits no inline handlers", () => {
      const html = generateNavigation("days");

      expect(html).to.not.match(/\son(click|change|keydown)=/i);
    });

    it("marks only the active item with aria-current=page", () => {
      const html = generateNavigation("months");
      const bar = html.slice(html.indexOf('data-testid="nav-bar"'), html.indexOf('data-testid="nav-bottom-bar"'));

      expect(bar.match(/aria-current="page"/g)).to.have.length(1);
      expect(bar).to.match(/data-testid="nav-item-month"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="nav-item-month"/);
    });

    it("highlights What-if for scenarios and Setup for setup sub-pages", () => {
      expect(generateNavigation("scenarios")).to.match(/data-testid="nav-item-whatif"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="nav-item-whatif"/);
      for (const id of ["accounts", "categories", "backup", "bank-setup", "bank-connections", "setup"]) {
        expect(generateNavigation(id), id).to.match(/data-testid="nav-item-setup"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="nav-item-setup"/);
      }
    });

    it("puts Forecast in the More menu, active on the Forecast page (#1296)", () => {
      const html = generateNavigation("forecasts");
      const more = html.slice(html.indexOf('id="nav-more-menu"'));

      expect(more).to.include('data-testid="nav-item-forecasts"');
      expect(more).to.match(/data-testid="nav-item-forecasts"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="nav-item-forecasts"/);
      expect(html).to.include('href="/api/forecasts"');
      expect(html).to.match(/class="nav-item nav-more-toggle active"/);
    });

    it("names the entry Plan items, described as your budget and forecast in one (#2212)", () => {
      const html = generateNavigation("forecasts");
      const at = html.indexOf('data-testid="nav-item-forecasts"');
      const entry = html.slice(html.lastIndexOf("<a", at), html.indexOf("</a>", at));

      expect(entry).to.include('title="Your budget and forecast in one: what you expect to come in and go out."');
      expect(entry).to.include("Plan items");
      expect(html).to.not.match(/>\s*Forecast\s*</);
    });

    it("puts Transactions in the top bar as a primary item (#1565)", () => {
      const html = generateNavigation("transactions");
      const bar = html.slice(html.indexOf('data-testid="nav-bar"'), html.indexOf('data-testid="nav-bottom-bar"'));

      expect(bar).to.include('data-testid="nav-item-transactions"');
      expect(bar).to.include('href="/api/transactions"');
      expect(bar).to.match(/data-testid="nav-item-transactions"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="nav-item-transactions"/);
      expect(bar).not.to.match(/data-testid="nav-item-days"[^>]*aria-current="page"/);
    });

    it("keeps the right section active on Trends and Outlook", () => {
      expect(generateNavigation("months")).to.match(/data-testid="nav-item-month"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="nav-item-month"/);
      expect(generateNavigation("years")).to.match(/data-testid="nav-item-year"[^>]*aria-current="page"|aria-current="page"[^>]*data-testid="nav-item-year"/);
    });

    it("bottom bar has Home, Check-in, Trends, Outlook and a More button", () => {
      const html = generateNavigation("days");
      const bar = html.slice(html.indexOf('data-testid="nav-bottom-bar"'));

      expect(bar).to.include('data-testid="nav-more-toggle"');
      expect(bar).to.include('aria-expanded="false"');
      expect(bar).to.include('data-testid="nav-more-menu"');
      expect(bar).to.include('href="/api/scenarios"');
      expect(bar).to.include('href="/api/setup"');
    });

    it("never renders a locked nav item or unlock tooltip", () => {
      const html = generateNavigation("days", {
        tier1: true,
        tier2: false,
        tier3: false,
      });

      expect(html).to.not.include("nav-locked");
      expect(html).to.not.match(/unlock/i);
      expect(html).to.include('href="/api/month"');
      expect(html).to.include('href="/years"');
    });

    it("loads the account summary into the page body on page load and into the More menu when it opens (#1073, #1090)", () => {
      const html = NavigationView.generatePageWrapper("Check-in", "<p>x</p>", "days");
      const pageBody = html.slice(html.indexOf('class="page-body"'));
      const bottomBar = html.slice(html.indexOf('data-testid="nav-bottom-bar"'));

      const panel = /<section[^>]*data-testid="nav-account-summary"[^>]*>/.exec(pageBody);
      expect(panel, "panel in page body").to.not.equal(null);
      expect(panel[0]).to.include('hx-get="/api/account-summary"');
      expect(panel[0]).to.match(/hx-trigger="load, fifore:balances-changed from:body"/);
      expect(panel[0]).to.include('data-controller="account-summary"');
      const morePanel = /<section[^>]*data-testid="nav-more-account-summary"[^>]*>/.exec(bottomBar.slice(bottomBar.indexOf('data-testid="nav-more-menu"')));
      expect(morePanel, "panel in More menu").to.not.equal(null);
      expect(morePanel[0]).to.include('hx-get="/api/account-summary?placement=more"');
      expect(morePanel[0]).to.match(/hx-trigger="click from:\.nav-more-toggle"/);
      expect(morePanel[0]).to.include('data-controller="account-summary"');
    });
  });

  describe("generateNavigationStyles()", () => {
    it("sets account summary money in right-aligned tabular figures (#1073)", () => {
      const css = NavigationView.generateNavigationStyles();
      expect(css).to.match(/\.account-summary-amount\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
      expect(css).to.match(/\.account-summary-amount\s*\{[^}]*text-align:\s*right/);
      expect(css, "balances stay neutral; the flag carries the alarm (#1600)").to.not.include("is-below-zero");
    });

    it("marks an expandable group with a chevron, left of its label, that turns when open (#1073, #1598)", () => {
      const css = NavigationView.generateNavigationStyles();
      expect(css).to.match(/summary \.account-summary-chevron\s*\{/);
      expect(css).to.match(/\.account-summary-group\[open\] > summary \.account-summary-chevron\s*\{[^}]*transform/);
    });
  });

  describe("SETUP_GROUPS", () => {
    it("groups Setup into Data, Plan and App, Plan always shown for the Mix lens (#499)", () => {
      const labels = SETUP_GROUPS.map((g) => g.label);
      expect(labels).to.deep.equal(["Data", "Plan", "App"]);

      const items = (label) =>
        SETUP_GROUPS.find((g) => g.label === label).items.map((i) => i.label);
      expect(items("Data")).to.deep.equal([
        "Accounts",
        "Categories",
        "SimpleFIN connection",
        "Bank Setup",
        "Labels",
        "Label report",
      ]);
      const bankConnections = SETUP_GROUPS.find((g) => g.label === "Data").items.find(
        (i) => i.id === "bank-connections",
      );
      expect(bankConnections.description).to.equal("Manage synced banks");
      expect(bankConnections.url).to.equal("/api/live-connections");
      expect(items("Plan")).to.deep.equal(["Budget Rules"]);
      expect(items("App")).to.deep.equal(["How fi-fore works", "Backup & Restore", "What leaves this machine", "About"]);
    });
  });

  describe("Ask us in the navigation (#2622)", () => {
    const askLink = (html) => /<a [^>]*data-testid="nav-item-ask-us"[^>]*>[\s\S]*?<\/a>/.exec(html)?.[0];

    it("ends the More menus with a text link to About's Ask us card", () => {
      const html = generateNavigation("home");
      const more = html.slice(html.indexOf('id="nav-more-menu"'));

      const link = askLink(more);
      expect(link).to.match(/href="\/api\/about#ask-us"/);
      expect(link).to.match(/<span class="nav-label">Ask us<\/span>/);
    });

    it("swaps About in with htmx and keeps the icon out of the accessible name", () => {
      const link = askLink(generateNavigation("days"));
      expect(link).to.include('hx-get="/api/about#ask-us"');
      expect(link).to.include('hx-push-url="true"');
      expect(link).to.match(/<svg[^>]*aria-hidden="true"/);
      expect(link).to.not.include("aria-current");
    });
  });

  describe("Import in the navigation (#2253)", () => {
    const moreOf = (html) => html.slice(html.indexOf('id="nav-more-menu"'));
    const itemIds = (html) => [...html.matchAll(/data-testid="nav-item-([\w-]+)"/g)].map((m) => m[1]);

    it("sits in the More menu, before Forecasts", () => {
      const html = generateNavigation("home");
      const more = moreOf(html);

      expect(more).to.include('data-testid="nav-item-import"');
      expect(itemIds(more).indexOf("import")).to.be.lessThan(itemIds(more).indexOf("forecasts"));
    });

    it("opens the Import hub through the import-window action, with an icon", () => {
      const html = generateNavigation("home");
      const at = html.indexOf('data-testid="nav-item-import"');
      const entry = html.slice(html.lastIndexOf("<a", at), html.indexOf("</a>", at));

      expect(entry).to.include('href="/api/import"');
      expect(entry).to.include('data-action="open-import-window"');
      expect(entry).to.include('class="nav-icon"');
      expect(entry).to.include(">Import<");
      expect(entry).to.not.include("onclick");
    });

    it("is the active item on the Import pages, not Days", () => {
      const html = generateNavigation("import");
      expect(html).to.match(/data-testid="nav-item-import"[^>]*aria-current="page"/);
      expect(html).to.not.match(/data-testid="nav-item-days"[^>]*aria-current="page"/);
    });

    it("leaves the other nav items without a data-action", () => {
      const html = generateNavigation("home");
      expect(html.match(/data-action="open-import-window"/g)).to.have.length(2);
    });
  });
});

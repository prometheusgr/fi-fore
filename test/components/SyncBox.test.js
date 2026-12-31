const { expect } = require("chai");
const { pinTimezone } = require("../helpers/pinTimezone");
const { renderSyncBox } = require("../../dist/views/components/SyncBox");

describe("renderSyncBox (#2341)", () => {
  pinTimezone("America/Los_Angeles");

  const bank = (name, overrides = {}) => ({
    name,
    lastSyncedAt: "2026-10-22 12:00:00",
    failed: false,
    stale: false,
    pending: false,
    ...overrides,
  });

  const status = (overrides = {}) => ({
    lastImportedAt: "2026-10-22 12:00:00",
    lastSyncedAt: "2026-10-22 12:00:00",
    lastSyncFailed: false,
    hoursUntilNextSync: 0,
    currentCount: 3,
    currentSyncedAt: "2026-10-22 12:00:00",
    banks: [bank("Chase"), bank("Citi"), bank("Wells Fargo")],
    ...overrides,
  });

  const testId = (html, id) => {
    const match = html.match(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`));
    return match && match[0];
  };
  const text = (fragment) => fragment.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

  it("says how many banks are current and their oldest sync, the age localized in the browser", () => {
    const headline = testId(renderSyncBox(status({ currentSyncedAt: "2026-10-20 12:00:00" })), "sync-box-headline");
    expect(text(headline)).to.equal("SimpleFIN synced 2026-10-20");
    expect(headline).to.include('<time datetime="2026-10-20T12:00:00.000Z" data-local-age>');
  });

  it("names each bank behind in its own attention line", () => {
    const html = renderSyncBox(
      status({ currentCount: 2, banks: [bank("Amex", { lastSyncedAt: "2026-10-16 12:00:00", stale: true }), bank("Chase"), bank("Citi")] }),
    );
    expect(text(testId(html, "sync-box-headline"))).to.equal("SimpleFIN synced 2026-10-22");
    const behind = testId(html, "sync-box-behind");
    expect(text(behind)).to.equal("Amex: SimpleFIN synced 2026-10-16");
    expect(behind).to.include('class="sync-box-behind"');
    expect(html).to.include("sync-box is-behind");
  });

  it("says a failing bank's last sync failed", () => {
    const html = renderSyncBox(status({ currentCount: 1, banks: [bank("Chase"), bank("Amex", { failed: true, stale: true })] }));
    expect(text(testId(html, "sync-box-headline"))).to.equal("SimpleFIN synced 2026-10-22");
    expect(text(testId(html, "sync-box-behind"))).to.equal("Amex: SimpleFIN sync failed · See why");
  });

  it("lists a login with an account not synced yet in a quiet line, without the alarm", () => {
    const html = renderSyncBox(status({ currentCount: 1, banks: [bank("Chase"), bank("New Bank", { pending: true, lastSyncedAt: null })] }));
    expect(text(testId(html, "sync-box-headline"))).to.equal("SimpleFIN synced 2026-10-22");
    expect(html).to.match(/<li class="sync-box-pending" data-testid="sync-box-pending">New Bank: SimpleFIN hasn't synced it yet<\/li>/);
    expect(html).to.not.include("is-behind");
    const added = renderSyncBox(status({ banks: [bank("Chase", { pending: true })] }));
    expect(text(testId(added, "sync-box-pending"))).to.equal("Chase: an account SimpleFIN hasn't synced yet");
  });

  it("falls back to the newest sync when no bank is current", () => {
    const html = renderSyncBox(
      status({
        currentCount: 0,
        currentSyncedAt: null,
        lastSyncedAt: "2026-10-16 12:00:00",
        banks: [bank("Amex", { lastSyncedAt: "2026-10-16 12:00:00", stale: true })],
      }),
    );
    expect(text(testId(html, "sync-box-headline"))).to.equal("SimpleFIN last synced 2026-10-16");
  });

  it("says the bank data is not updated when nothing ever synced and the attempt failed", () => {
    const html = renderSyncBox(
      status({ currentCount: 0, currentSyncedAt: null, lastSyncedAt: null, lastSyncFailed: true, banks: [bank("Amex", { lastSyncedAt: null, failed: true, stale: true })] }),
    );
    expect(text(testId(html, "sync-box-headline"))).to.equal("SimpleFIN sync failed");
  });

  it("says not synced yet, not an alarm, before a new link's first sync", () => {
    const html = renderSyncBox(
      status({ currentCount: 0, currentSyncedAt: null, lastSyncedAt: null, banks: [bank("New Bank", { lastSyncedAt: null, pending: true })] }),
    );
    expect(text(testId(html, "sync-box-headline"))).to.equal("SimpleFIN hasn't synced yet");
  });

  it("offers Sync now handled by the controller, without htmx navigation (#2282)", () => {
    const button = testId(renderSyncBox(status()), "sync-now");
    expect(button).to.match(/^<button type="button"/);
    expect(button).to.include('data-action="sync-now"');
    expect(button).to.not.include('hx-get=');
    expect(button).to.not.match(/\sdisabled/);
    expect(text(button)).to.include("Sync now");
  });

  it("disables Sync now with its reason while the next sync waits, the rail's tooltip included", () => {
    const html = renderSyncBox(status({ hoursUntilNextSync: 22 }));
    const button = testId(html, "sync-now");
    expect(button).to.match(/\sdisabled/);
    expect(button).to.include('aria-describedby="sync-box-status sync-now-disabled-reason"');
    expect(button).to.include('title="Sync now · Next SimpleFIN sync in 22h"');
    const reason = testId(html, "sync-now-disabled-reason");
    expect(reason).to.include('id="sync-now-disabled-reason"');
    expect(text(reason)).to.equal("Next SimpleFIN sync in 22h");
  });

  it("keeps the ids unique to the copy it renders in", () => {
    const html = renderSyncBox(status({ hoursUntilNextSync: 3 }), { idPrefix: "more-" });
    expect(html).to.include('id="more-sync-now-disabled-reason"');
    expect(html).to.include('id="more-sync-box-status"');
    expect(html).to.include('aria-describedby="more-sync-box-status more-sync-now-disabled-reason"');
  });

  it("gives the rail's icon button an accessible name from its label", () => {
    const button = testId(renderSyncBox(status()), "sync-now");
    expect(button).to.match(/<svg[^>]*aria-hidden="true"/);
    expect(button).to.include('<span class="nav-label sync-box-label">');
    expect(button).to.include('title="Sync now"');
  });

  it("describes the button with the status, so the rail's icon still says which bank is behind", () => {
    const html = renderSyncBox(status({ banks: [bank("Amex", { stale: true })] }));
    expect(html).to.match(/<div class="sync-box-status" id="sync-box-status">/);
    expect(testId(html, "sync-now")).to.include('aria-describedby="sync-box-status"');
  });

  it("is its own labelled group inside the balances", () => {
    expect(renderSyncBox(status())).to.match(/<div class="sync-box"[^>]*role="group" aria-label="SimpleFIN sync"/);
  });

  it("offers Import with htmx navigation for a household that imports files", () => {
    const html = renderSyncBox(status({ lastSyncedAt: null, currentCount: 0, currentSyncedAt: null, banks: [] }));
    expect(text(testId(html, "sync-box-headline"))).to.equal("Imported 2026-10-22");
    const button = testId(html, "sync-now");
    expect(text(button)).to.include("Import");
    expect(text(button)).to.not.include("Sync");
    expect(button).to.include('hx-get="/api/import"');
    expect(testId(html, "sync-now-disabled-reason")).to.equal(null);
  });

  it("asks for transactions when nothing was ever imported", () => {
    const html = renderSyncBox(status({ lastImportedAt: null, lastSyncedAt: null, currentCount: 0, currentSyncedAt: null, banks: [] }));
    expect(text(testId(html, "sync-box-headline"))).to.equal("No transactions yet");
  });

  it("ships a hidden result panel for the controller to fill after sync (#2282)", () => {
    const html = renderSyncBox(status());
    expect(html).to.match(/data-sync-panel="done" data-testid="sync-result" hidden>/);
    expect(html).to.include('data-testid="sync-result-text"');
    expect(html).to.include('data-testid="sync-result-details-link"');
    const link = testId(html, "sync-result-details-link");
    expect(link).to.include('href="/api/import"');
  });

  it("ships a hidden failure with Retry for the controller, and no inline handlers", () => {
    const html = renderSyncBox(status());
    expect(html).to.match(/data-sync-panel="failed" hidden>/);
    expect(html).to.include("Couldn't refresh from SimpleFIN. Your data is unchanged.");
    expect(text(testId(html, "sync-now-retry"))).to.equal("Retry");
    expect(html).to.include('data-controller="sync-box"');
    expect(html).to.not.match(/\son[a-z]+=/);
  });

  it("escapes bank names", () => {
    const html = renderSyncBox(status({ banks: [bank("<b>Amex</b>", { stale: true })] }));
    expect(html).to.include("&lt;b&gt;Amex&lt;/b&gt;");
  });

  describe("two logins at one bank (#2369)", () => {
    const behind = (html) => [...html.matchAll(/<li class="sync-box-(?:behind|pending)"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));

    it("adds the login's account to each line when two banks share a name", () => {
      const html = renderSyncBox(
        status({
          currentCount: 1,
          banks: [
            bank("Chase", { accountNames: ["Business Checking"], stale: true, lastSyncedAt: "2026-10-17 12:00:00" }),
            bank("Chase", { accountNames: ["Personal Checking"] }),
            bank("Citi", { accountNames: ["Citi Card"], stale: true, lastSyncedAt: "2026-10-17 12:00:00" }),
          ],
        }),
      );
      expect(behind(html)).to.deep.equal(["Chase (Business Checking): SimpleFIN synced 2026-10-17", "Citi: SimpleFIN synced 2026-10-17"]);
    });

    it("gives the account count when a login holds more than one", () => {
      const html = renderSyncBox(
        status({
          banks: [
            bank("Chase", { accountNames: ["Business Card", "Business Checking", "Business Savings"], failed: true, stale: true }),
            bank("Chase", { accountNames: ["Personal Checking"], pending: true }),
          ],
        }),
      );
      expect(behind(html)).to.deep.equal(["Chase (Business Card and 2 more): SimpleFIN sync failed · See why", "Chase (Personal Checking): an account SimpleFIN hasn't synced yet"]);
    });

    it("matches names without regard to case, and escapes the account name", () => {
      const html = renderSyncBox(
        status({
          banks: [
            bank("chase", { accountNames: ["<b>x</b>"], stale: true }),
            bank("Chase", { accountNames: ["Joint"] }),
          ],
        }),
      );
      expect(html).to.include("chase (&lt;b&gt;x&lt;/b&gt;)");
    });
  });
});

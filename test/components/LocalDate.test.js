const { expect } = require("chai");
const { pinTimezone } = require("../helpers/pinTimezone");
const { renderLocalDate, renderLocalAge, renderLocalShortDate } = require("../../dist/views/components/LocalDate");

describe("renderLocalDate (#288)", () => {
  pinTimezone("America/Los_Angeles");

  it("emits the instant in UTC with the server's local day as fallback text", () => {
    expect(renderLocalDate("2026-10-13 03:46:54")).to.equal(
      '<time datetime="2026-10-13T03:46:54.000Z" data-local-date>2026-10-12</time>',
    );
  });

  it("leaves a date-only value as plain text, since it has no instant to localize", () => {
    expect(renderLocalDate("2026-10-13")).to.equal("2026-10-13");
  });

  it("escapes unparseable values as plain text", () => {
    expect(renderLocalDate("<b>bad</b>")).to.equal("&lt;b&gt;bad&lt;/b&gt;");
  });
});

describe("renderLocalShortDate (#1999)", () => {
  pinTimezone("America/Los_Angeles");

  it("emits the instant with the server's local day as a short date fallback", () => {
    expect(renderLocalShortDate("2026-10-13 03:46:54")).to.equal(
      '<time datetime="2026-10-13T03:46:54.000Z" data-local-date="short">Oct 12</time>',
    );
  });

  it("shows a date-only value as a short date", () => {
    expect(renderLocalShortDate("2026-10-13")).to.equal("Oct 13");
  });

  it("escapes unparseable values as plain text", () => {
    expect(renderLocalShortDate("<b>bad</b>")).to.equal("&lt;b&gt;bad&lt;/b&gt;");
  });
});

describe("renderLocalAge (#502)", () => {
  pinTimezone("America/Los_Angeles");

  it("marks the instant for a relative age, with the server's local day as fallback text", () => {
    expect(renderLocalAge("2026-10-13 03:46:54")).to.equal(
      '<time datetime="2026-10-13T03:46:54.000Z" data-local-age>2026-10-12</time>',
    );
  });

  it("escapes unparseable values as plain text", () => {
    expect(renderLocalAge("<b>bad</b>")).to.equal("&lt;b&gt;bad&lt;/b&gt;");
  });
});

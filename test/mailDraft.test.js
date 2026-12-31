const { expect } = require("chai");
const {
  MAIL_DRAFT_MAX_LENGTH,
  buildMailDraftUrl,
  isSimpleMailDraftUrl,
  isSingleMailAddress,
} = require("../dist/utils/mailDraft");

// #2689: the one shape of mailto the desktop hands to the mail app (owner, 23 December 2026).
describe("mailDraft (#2689)", function () {
  describe("isSingleMailAddress", function () {
    it("takes one plain address", function () {
      for (const address of ["partner@example.com", "a.b+checkin@mail.example.co.uk", "x_y-z@sub-domain.example.org"]) {
        expect(isSingleMailAddress(address), address).to.equal(true);
      }
    });

    it("refuses several addresses, a name part, an encoded character or a bare word", function () {
      for (const address of [
        "",
        "partner",
        "partner@",
        "@example.com",
        "partner@localhost",
        "a@x.example,b@y.example",
        "a@x.example;b@y.example",
        "a@x.example b@y.example",
        "a%2Cb@x.example",
        "Partner <partner@example.com>",
        "partner@example.com?cc=x@y.example",
        "a@b@example.com",
        "partner@-example.com",
        `${"a".repeat(250)}@example.com`,
      ]) {
        expect(isSingleMailAddress(address), address).to.equal(false);
      }
    });
  });

  describe("buildMailDraftUrl", function () {
    it("encodes subject and body after one address, and nothing else", function () {
      const url = buildMailDraftUrl({
        to: "partner@example.com",
        subject: "Question about a $75.00 Venmo charge",
        body: "Hey & hi?\nWhat was this?",
      });
      expect(url).to.equal(
        "mailto:partner@example.com?subject=Question%20about%20a%20%2475.00%20Venmo%20charge&body=Hey%20%26%20hi%3F%0AWhat%20was%20this%3F",
      );
      expect(isSimpleMailDraftUrl(url)).to.equal(true);
    });
  });

  describe("isSimpleMailDraftUrl", function () {
    const ok = "mailto:partner@example.com?subject=Hi&body=What%20was%20this%3F";

    it("takes one address with a subject, a body, both or neither", function () {
      for (const url of [
        ok,
        "mailto:partner@example.com",
        "mailto:partner@example.com?subject=Hi",
        "mailto:partner@example.com?body=Hi",
        "MAILTO:partner@example.com?subject=Hi",
      ]) {
        expect(isSimpleMailDraftUrl(url), url).to.equal(true);
      }
    });

    it("refuses every header but subject and body", function () {
      for (const header of ["cc", "bcc", "to", "attach", "attachment", "from", "reply-to", "in-reply-to", "Subject", "x-anything"]) {
        const url = `mailto:partner@example.com?${header}=evil%40x.example&subject=Hi`;
        expect(isSimpleMailDraftUrl(url), header).to.equal(false);
      }
    });

    it("refuses a subject or body given twice, and a fragment", function () {
      for (const url of [
        "mailto:partner@example.com?subject=a&subject=b",
        "mailto:partner@example.com?body=a&body=b",
        "mailto:partner@example.com?subject=a#cc=x@y.example",
      ]) {
        expect(isSimpleMailDraftUrl(url), url).to.equal(false);
      }
    });

    it("refuses a line break in the subject, which some mail apps read as a new header", function () {
      expect(isSimpleMailDraftUrl("mailto:partner@example.com?subject=Hi%0D%0ABcc:%20evil@x.example")).to.equal(false);
      expect(isSimpleMailDraftUrl("mailto:partner@example.com?subject=Hi%0Abcc:evil@x.example")).to.equal(false);
    });

    it("refuses raw characters the parser would drop or the mail app would read, such as a raw line break or quote", function () {
      for (const url of [
        "mailto:partner@example.com?subject=hi\r\nBcc: evil@x.example",
        "mailto:partner@example.com?subject=hi\nbcc:evil@x.example",
        "mailto:partner@example.com?subject=hi\tthere",
        'mailto:partner@example.com?subject="hi"',
        "mailto:partner@example.com?subject=hi there",
        "mailto:partner@example.com?subject=<b>",
        "mailto:partner@example.com?subject=hi#",
        "mailto:partner@example.com?subject=caf\u00e9",
      ]) {
        expect(isSimpleMailDraftUrl(url), JSON.stringify(url)).to.equal(false);
      }
    });

    it("refuses a control character or a Unicode line break in the subject, encoded", function () {
      for (const code of ["%00", "%0B", "%0C", "%7F", "%C2%85", "%C2%9B", "%E2%80%A8", "%E2%80%A9", "%E2%80%AE", "%E2%81%A6", "%E2%80%8B"]) {
        expect(isSimpleMailDraftUrl(`mailto:partner@example.com?subject=hi${code}x`), code).to.equal(false);
      }
    });

    it("refuses a raw separator inside a subject or body, which a mail app splitting on it would read as another header", function () {
      for (const url of [
        "mailto:partner@example.com?subject=hi&body=x?cc=evil@x.example",
        "mailto:partner@example.com?subject=hi;cc=evil@x.example",
        "mailto:partner@example.com?subject=a:b",
        "mailto:partner@example.com?body=a/b",
        "mailto:partner@example.com?body=a@b",
        "mailto:partner@example.com?body=a+b",
        "mailto:partner@example.com?",
      ]) {
        expect(isSimpleMailDraftUrl(url), url).to.equal(false);
      }
    });

    it("refuses several addresses, written or encoded, and no address", function () {
      for (const url of [
        "mailto:a@x.example,b@y.example?subject=Hi",
        "mailto:a@x.example%2Cb@y.example?subject=Hi",
        "mailto:a@x.example;b@y.example",
        "mailto:a@x.example%20b@y.example",
        "mailto:?to=a@x.example",
        "mailto:",
        "mailto",
      ]) {
        expect(isSimpleMailDraftUrl(url), url).to.equal(false);
      }
    });

    it("takes a link of exactly the limit and refuses one character more", function () {
      const head = "mailto:partner@example.com?body=";
      const atLimit = head + "a".repeat(MAIL_DRAFT_MAX_LENGTH - head.length);
      expect(atLimit.length).to.equal(MAIL_DRAFT_MAX_LENGTH);
      expect(isSimpleMailDraftUrl(atLimit)).to.equal(true);
      expect(isSimpleMailDraftUrl(atLimit + "a")).to.equal(false);
    });

    it("caps a link at about 2,000 characters", function () {
      expect(MAIL_DRAFT_MAX_LENGTH).to.equal(2000);
    });

    it("refuses every other scheme", function () {
      for (const url of ["https://example.com/", "file:///C:/x", "javascript:alert(1)", "tel:+1555", "not a url", "news:partner@example.com"]) {
        expect(isSimpleMailDraftUrl(url), url).to.equal(false);
      }
    });
  });
});

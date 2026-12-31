const { expect } = require("chai");
const { buildRequestMailto } = require("../dist/utils/requestMailto");
const { openRequestMail } = require("../dist/electron/requestMail");
const { REQUEST_ADDRESS } = require("../dist/models/RequestContact");
const { isSimpleMailDraftUrl, MAIL_DRAFT_MAX_LENGTH } = require("../dist/utils/mailDraft");

function parts(url) {
  const parsed = new URL(url);
  return { to: decodeURIComponent(parsed.pathname), subject: parsed.searchParams.get("subject"), body: parsed.searchParams.get("body") };
}

describe("Request mailto (#1867)", () => {
  it("goes to the one request address with the subject prefilled", () => {
    const url = buildRequestMailto({ version: "1.4.0", system: "Windows_NT 10.0.26300 x64" });
    expect(url.startsWith("mailto:")).to.equal(true);
    expect(REQUEST_ADDRESS).to.equal("alex@fi-fore.com");
    expect(parts(url).to).to.equal("alex@fi-fore.com");
    expect(parts(url).subject).to.equal("fi-fore: request or problem");
  });

  it("carries the app version and system, and nothing else, below the prompt", () => {
    const { body } = parts(buildRequestMailto({ version: "1.4.0", system: "Windows_NT 10.0.26300 x64" }));
    const facts = body.split("---\n")[1];
    expect(facts).to.equal("fi-fore 1.4.0\nWindows_NT 10.0.26300 x64");
  });

  it("leaves the system out when it isn't known, as on a server", () => {
    const { body } = parts(buildRequestMailto({ version: "1.4.0" }));
    expect(body.split("---\n")[1]).to.equal("fi-fore 1.4.0");
  });

  it("percent-encodes the subject and body so a mail client reads them whole", () => {
    const url = buildRequestMailto({ version: "1.4.0", system: "a&b=c" });
    expect(url).to.not.match(/\s/);
    expect(url.split("?")[1].split("&")).to.have.length(2);
    expect(parts(url).body).to.include("a&b=c");
  });

  it("passes the same mail-draft guard as every other mailto the app opens (#2768)", () => {
    const url = buildRequestMailto({ version: "1.4.0", system: "Windows_NT 10.0.26300 x64" });
    expect(isSimpleMailDraftUrl(url), "isSimpleMailDraftUrl").to.equal(true);
    expect(url.length).to.be.at.most(MAIL_DRAFT_MAX_LENGTH);
  });

  it("passes the guard without a system string too", () => {
    const url = buildRequestMailto({ version: "1.4.0" });
    expect(isSimpleMailDraftUrl(url), "isSimpleMailDraftUrl").to.equal(true);
  });

  it("hands the Help menu's mail to the system's mail client, as a mailto: URL", async () => {
    const opened = [];
    await openRequestMail(async (url) => opened.push(url), "1.4.0", "Linux 6 x64");
    expect(opened).to.have.length(1);
    expect(opened[0].startsWith("mailto:alex@fi-fore.com?")).to.equal(true);
  });
});

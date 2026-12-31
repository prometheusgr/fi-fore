const { expect } = require("chai");
const { assessSignInPage, hasSignInAffordance, checkSignInPage } = require("../dist/utils/signInPage");

const SIGN_IN_LINK = '<html><body><a href="/auth/login">Sign in</a></body></html>';
const PASSWORD_FORM = '<form action="/session" method="post"><input type="password" name="p"></form>';
const OK_PAGE = { status: 200, finalUrl: "https://beta-bridge.simplefin.org/", html: SIGN_IN_LINK };

describe("hasSignInAffordance (#741)", () => {
  it("accepts a password field, a login form, a sign-in link or a sign-in button", () => {
    expect(hasSignInAffordance(PASSWORD_FORM)).to.equal(true);
    expect(hasSignInAffordance('<form action="/auth/login" method="post"></form>')).to.equal(true);
    expect(hasSignInAffordance(SIGN_IN_LINK)).to.equal(true);
    expect(hasSignInAffordance('<a class="button" href="/go">Log in</a>')).to.equal(true);
    expect(hasSignInAffordance("<button>SIGN IN</button>")).to.equal(true);
  });

  it("rejects a page with none of them", () => {
    expect(hasSignInAffordance("<html><body><h1>We moved</h1><a href='/new'>Go there</a></body></html>")).to.equal(false);
    expect(hasSignInAffordance("")).to.equal(false);
  });
});

describe("assessSignInPage (#741)", () => {
  it("passes a sign-in page on a SimpleFIN host, including after a hop between SimpleFIN hosts", () => {
    expect(assessSignInPage(OK_PAGE)).to.deep.equal({ ok: true });
  });

  it("fails a page that moved off SimpleFIN's hosts, naming where", () => {
    const verdict = assessSignInPage({ ...OK_PAGE, finalUrl: "https://elsewhere.example/signin" });
    expect(verdict.ok).to.equal(false);
    expect(verdict.reason).to.include("redirected off SimpleFIN to https://elsewhere.example/signin");
  });

  it("fails a lookalike host", () => {
    expect(assessSignInPage({ ...OK_PAGE, finalUrl: "https://notsimplefin.org/" }).ok).to.equal(false);
  });

  it("fails a page that no longer presents a sign-in form", () => {
    const verdict = assessSignInPage({ ...OK_PAGE, html: "<html><body>Maintenance</body></html>" });
    expect(verdict).to.deep.equal({ ok: false, reason: "the page no longer presents a sign-in form or link" });
  });

  it("fails a non-2xx answer, naming the status", () => {
    expect(assessSignInPage({ ...OK_PAGE, status: 404 })).to.deep.equal({ ok: false, reason: "answered HTTP 404" });
  });
});

describe("checkSignInPage (#741)", () => {
  const respondWith = (body, { status = 200, url = "https://beta-bridge.simplefin.org/" } = {}) => async () => {
    const res = new Response(body, { status });
    Object.defineProperty(res, "url", { value: url });
    return res;
  };

  it("passes when the fetched page is a sign-in page", async () => {
    expect(await checkSignInPage("https://bridge.simplefin.org/", respondWith(SIGN_IN_LINK))).to.deep.equal({ ok: true });
  });

  it("reports a moved page", async () => {
    const verdict = await checkSignInPage("https://bridge.simplefin.org/", respondWith(SIGN_IN_LINK, { url: "https://x.example/" }));
    expect(verdict.ok).to.equal(false);
    expect(verdict.reason).to.include("redirected off SimpleFIN");
  });

  it("reports a network failure without echoing the error text", async () => {
    const verdict = await checkSignInPage("https://bridge.simplefin.org/", async () => {
      throw new Error("getaddrinfo ENOTFOUND secret-host");
    });
    expect(verdict).to.deep.equal({ ok: false, reason: "could not be reached (network error)" });
  });

  it("asks for the page with a timeout signal and follows redirects", async () => {
    let init;
    await checkSignInPage("https://bridge.simplefin.org/", async (_url, i) => {
      init = i;
      return respondWith(SIGN_IN_LINK)();
    });
    expect(init.redirect).to.equal("follow");
    expect(init.signal).to.be.instanceOf(AbortSignal);
  });
});

const { expect } = require("chai");
const {
  SESSION_COOKIE_NAME,
  signSessionCookie,
  readSessionCookie,
} = require("../../dist/auth/SessionCookie");

/**
 * Cookie signing for the session id (#107). The cookie carries only an
 * opaque, HMAC-signed session id — never member/household data — so a
 * tampered or forged cookie is rejected before it ever reaches AuthService.
 */
describe("SessionCookie", () => {
  const secret = "test-secret-do-not-use-in-prod";

  it("round-trips a session id through signing and reading", () => {
    const cookieValue = signSessionCookie("abc123", secret);
    const recovered = readSessionCookie(
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(cookieValue)}`,
      secret,
    );

    expect(recovered).to.equal("abc123");
  });

  it("rejects a tampered session id", () => {
    const cookieValue = signSessionCookie("abc123", secret);
    const tampered = cookieValue.replace("abc123", "zzz999");

    const recovered = readSessionCookie(
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(tampered)}`,
      secret,
    );

    expect(recovered).to.equal(null);
  });

  it("rejects a cookie signed with a different secret", () => {
    const cookieValue = signSessionCookie("abc123", secret);

    const recovered = readSessionCookie(
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(cookieValue)}`,
      "a-different-secret",
    );

    expect(recovered).to.equal(null);
  });

  it("returns null when the cookie header has no session cookie", () => {
    expect(readSessionCookie("other=value", secret)).to.equal(null);
    expect(readSessionCookie(undefined, secret)).to.equal(null);
    expect(readSessionCookie("", secret)).to.equal(null);
  });

  it("returns null for a malformed cookie value", () => {
    const recovered = readSessionCookie(
      `${SESSION_COOKIE_NAME}=not-a-signed-value`,
      secret,
    );

    expect(recovered).to.equal(null);
  });

  it("reads the right cookie out of a header with several cookies present", () => {
    const cookieValue = signSessionCookie("abc123", secret);
    const header = `theme=dark; ${SESSION_COOKIE_NAME}=${encodeURIComponent(cookieValue)}; other=1`;

    expect(readSessionCookie(header, secret)).to.equal("abc123");
  });
});

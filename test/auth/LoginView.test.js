const { expect } = require("chai");
const { renderLoginView } = require("../../dist/views/LoginView");

/**
 * LoginView: a pure function, data -> HTML string, per AGENTS.md's Clean
 * Code Principles. Deliberately does NOT use wrapWithNavigation() — there is
 * no household session yet at this point, so there is no household data for
 * the nav to point at.
 */
describe("LoginView", () => {
  it("renders a login form posting to /login", () => {
    const html = renderLoginView({});

    expect(html).to.include('action="/login"');
    expect(html).to.include('method="POST"');
    expect(html).to.include('name="email"');
    expect(html).to.include('type="password"');
    expect(html).to.include('name="password"');
  });

  it("shows an error message when one is passed", () => {
    const html = renderLoginView({ error: "Invalid email or password." });

    expect(html).to.include("Invalid email or password.");
  });

  it("renders no error markup when none is passed", () => {
    const html = renderLoginView({});

    expect(html).to.not.include('class="error"');
  });

  it("escapes an error message rather than injecting it raw", () => {
    const html = renderLoginView({ error: '<script>alert(1)</script>' });

    expect(html).to.not.include("<script>alert(1)</script>");
    expect(html).to.include("&lt;script&gt;");
  });
});

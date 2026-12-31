/** The Electron recovery page reads the same palette as the app (#2359). */

const { expect } = require("chai");
const { renderRecoveryHtml } = require("../dist/electron/recoveryPage");
const { PALETTE } = require("../dist/views/palette");

const health = { healthy: false, message: "boom <b>", diagnostics: {} };

describe("Electron recovery page (#2359)", () => {
  const html = renderRecoveryHtml(health);
  const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];

  it("declares every palette token, so it cannot drift from palette.ts", () => {
    for (const [name, value] of Object.entries(PALETTE)) expect(style).to.include(`${name}: ${value};`);
  });

  it("paints the ground and soft-shadow cards from tokens", () => {
    expect(style).to.match(/body\s*\{[^}]*background:\s*var\(--ground\)/);
    expect(style).to.match(/\.card\s*\{[^}]*background:\s*var\(--surface\)/);
    expect(style).to.match(/\.card\s*\{[^}]*box-shadow:\s*var\(--card-shadow\)/);
  });

  it("uses no raw hex outside the palette declarations", () => {
    const rest = style.replace(/:root\s*\{[^}]*\}/, "") + html.split("<script>")[1];
    expect(rest).to.not.match(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("escapes the diagnostics", () => {
    expect(html).to.include("boom &lt;b&gt;");
  });
});

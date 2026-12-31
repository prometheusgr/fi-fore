/** One palette module feeds getDesignTokens() and the generated palette.css / palette.json (#1249). */

const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { PALETTE, resolvePalette, paletteToCss } = require("../dist/views/palette");
const { getDesignTokens } = require("../dist/views/SharedStyles");

const ROOT = path.join(__dirname, "..");

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function rootTokens(css) {
  const body = css.match(/:root\s*\{([^}]*)\}/)[1];
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

describe("Palette (#1249)", () => {
  const values = resolvePalette();

  it("holds the spec's palette tokens", () => {
    const expected = [
      "--surface", "--page-bg", "--surface-sunken", "--border", "--border-strong", "--text", "--text-muted", "--text-disabled", "--text-on-color",
      "--accent", "--accent-hover", "--accent-tint", "--accent-border",
      ...["good", "attention", "danger", "info"].flatMap((r) => [`--${r}`, `--${r}-tint`, `--${r}-border`]),
      "--needs", "--wants", "--savings", "--bucket-other", "--forecast-color",
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `--series-${n}`),
    ];
    expect(Object.keys(PALETTE)).to.include.members(expected);
  });

  it("holds the app bar's brand tokens, owner-picked 13 December 2026 (#2343)", () => {
    expect(PALETTE["--brand"]).to.equal("#1d4e89");
    expect(PALETTE["--brand-deep"]).to.equal("#163e6e");
    expect(PALETTE["--text-on-brand-muted"]).to.equal("#dce7f5");
  });

  it("holds the page ground, owner-picked 13 December 2026 (#2346)", () => {
    expect(PALETTE["--ground"]).to.equal("#eef3fa");
  });

  it("keeps the brand accent as the single assumed default", () => {
    expect(PALETTE["--accent"]).to.equal("#1976d2");
  });

  const pairs = [
    ["--text", "--page-bg", 4.5],
    ["--text-muted", "--page-bg", 4.5],
    ["--text-muted", "--surface-sunken", 4.5],
    ["--text-on-color", "--accent", 4.5],
    ["--text-on-color", "--accent-hover", 4.5],
    ["--accent-hover", "--page-bg", 4.5],
    ["--accent-hover", "--accent-tint", 4.5],
    ["--good", "--surface", 4.5],
    ["--good", "--good-tint", 4.5],
    ["--text-on-color", "--good", 4.5],
    ["--attention", "--surface", 4.5],
    ["--attention", "--attention-tint", 4.5],
    ["--danger", "--surface", 4.5],
    ["--danger", "--danger-tint", 4.5],
    ["--text-on-color", "--danger", 4.5],
    ["--border-strong", "--surface", 3],
    ["--text-disabled", "--surface", 3],
    ["--needs", "--surface", 3],
    ["--wants", "--surface", 3],
    ["--savings", "--surface", 3],
    ["--text-on-color", "--needs", 4.5],
    ["--text-on-color", "--wants", 4.5],
    ["--text-on-color", "--savings", 4.5],
    ["--text-on-color", "--brand", 7],
    ["--text-on-brand-muted", "--brand", 4.5],
    ["--text-on-color", "--brand-deep", 3],
    ["--accent-border", "--brand-deep", 3],
    ["--text", "--ground", 4.5],
    ["--text-muted", "--ground", 4.5],
    ["--accent-hover", "--ground", 4.5],
    ["--good", "--ground", 4.5],
    ["--attention", "--ground", 4.5],
    ["--danger", "--ground", 4.5],
    ["--border-strong", "--ground", 3],
    ["--border-strong", "--page-bg", 3],
    ["--border-strong", "--surface-sunken", 3],
    ["--accent", "--ground", 3],
    ["--text-unused", "--surface", 4.5],
    ["--text-unused", "--page-bg", 4.5],
    ["--text-unused", "--accent-tint", 4.5],
  ];
  for (const [fg, bg, need] of pairs) {
    it(`${fg} on ${bg} meets ${need}:1`, () => {
      expect(contrast(values[fg], values[bg])).to.be.at.least(need);
    });
  }

  it("holds one muted token for unused categories, owner-picked gray, 15 December 2026 (#2477)", () => {
    expect(PALETTE["--text-unused"]).to.equal("var(--text-muted)");
  });

  it("resolves var() references in values", () => {
    expect(values["--info"]).to.equal(values["--accent-hover"]);
    expect(values["--bucket-other"]).to.equal(values["--text-disabled"]);
  });

  describe("old tokens", () => {
    const tokens = rootTokens(getDesignTokens());
    const resolve = (name, seen = new Set()) => {
      const value = tokens[name] ?? PALETTE[name];
      const ref = value && value.match(/^var\((--[\w-]+)\)$/);
      if (!ref) return value;
      if (seen.has(name)) throw new Error(`cycle at ${name}`);
      return resolve(ref[1], seen.add(name));
    };

    const keptUntilLaterStep = ["--forecast-color"];

    it("emits every palette token in getDesignTokens()", () => {
      for (const name of Object.keys(PALETTE).filter((n) => !keptUntilLaterStep.includes(n))) {
        expect(resolve(name), name).to.equal(values[name]);
      }
    });

    const aliases = {
      "--primary-color": "--accent",
      "--accent-color": "--accent",
      "--login-accent": "--accent",
      "--link-color": "--accent-hover",
      "--primary-hover": "--accent-hover",
      "--primary-bg": "--accent-tint",
      "--info-bg": "--accent-tint",
      "--primary-border": "--accent-border",
      "--info-color": "--info",
      "--bg-color": "--page-bg",
      "--card-bg": "--surface",
      "--surface-color": "--surface",
      "--border-color": "--border",
      "--text-color": "--text",
      "--heading-color": "--text",
      "--muted-color": "--text-muted",
      "--secondary-color": "--text-muted",
      "--text-faint": "--text-disabled",
      "--success-color": "--good",
      "--good-color": "--good",
      "--success-bg": "--good-tint",
      "--success-border": "--good-border",
      "--warning-color": "--attention",
      "--warning-bg": "--attention-tint",
      "--warning-border": "--attention-border",
      "--danger-color": "--danger",
      "--bad-color": "--danger",
      "--login-danger": "--danger",
      "--danger-border": "--danger-border",
      "--danger-text": "--danger",
      "--danger-bg": "--danger-tint",
      "--danger-bg-subtle": "--danger-tint",
      "--success-text": "--good",
      "--warning-accent": "--attention",
      "--balance-color": "--accent",
    };
    for (const [old, target] of Object.entries(aliases)) {
      it(`${old} resolves to ${target}`, () => {
        expect(resolve(old)).to.equal(values[target]);
      });
    }

    it("keeps tokens whose meaning changes in a later step at their old value", () => {
      expect(tokens["--income-color"]).to.equal("var(--text)");
      expect(tokens["--expense-color"]).to.equal("var(--text)");
    });

    it("drops --attention-color, renamed --danger (#1250)", () => {
      expect(tokens).to.not.have.property("--attention-color");
    });
  });

  describe("generated files", () => {
    const out = fs.mkdtempSync(path.join(require("os").tmpdir(), "palette-"));
    const run = () => execFileSync(process.execPath, [path.join(ROOT, "scripts/generate-palette.js"), out], { cwd: ROOT });

    it("writes palette.css with the :root custom properties", () => {
      run();
      const css = fs.readFileSync(path.join(out, "palette.css"), "utf8");
      expect(css).to.equal(paletteToCss());
      expect(rootTokens(css)["--accent"]).to.equal("#1976d2");
    });

    it("writes palette.json with resolved values", () => {
      run();
      const json = JSON.parse(fs.readFileSync(path.join(out, "palette.json"), "utf8"));
      expect(json).to.deep.equal(values);
    });

    it("is reproducible", () => {
      run();
      const first = fs.readFileSync(path.join(out, "palette.css"), "utf8");
      run();
      expect(fs.readFileSync(path.join(out, "palette.css"), "utf8")).to.equal(first);
    });
  });
});

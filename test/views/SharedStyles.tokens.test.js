const { expect } = require("chai");
const { getBaseStyles, getAlertStyles, getButtonStyles, getFormStyles } = require("../../dist/views/SharedStyles");

const declares = (css, name, valuePattern) =>
  new RegExp("--" + name + ": *" + valuePattern).test(css);

describe("SharedStyles design tokens (#285)", () => {
  const base = getBaseStyles();

  it("defines a spacing scale", () => {
    for (let i = 1; i <= 6; i++) expect(declares(base, "space-" + i, "[0-9.]+(px|rem)"), "space-" + i).to.equal(true);
  });

  it("defines a type scale", () => {
    for (const s of ["xs", "sm", "base", "lg", "xl"]) expect(declares(base, "text-" + s, "[0-9.]+rem"), "text-" + s).to.equal(true);
  });

  it("defines warning and info color tokens, aliased onto the palette (#1249)", () => {
    for (const t of ["warning", "info"]) {
      for (const part of ["color", "bg", "border"]) expect(declares(base, t + "-" + part, "(#|var[(]--)"), t + "-" + part).to.equal(true);
    }
  });

  it("styles .alert-warning and .alert-info from the status tokens (#1250)", () => {
    const alerts = getAlertStyles();
    expect(alerts).to.match(/\.alert-warning \{[^}]*var\(--attention\)/);
    expect(alerts).to.match(/\.alert-info \{[^}]*var\(--info\)/);
  });

  it("uses the scales in shared rules", () => {
    expect(getButtonStyles()).to.match(/\.btn \{[^}]*padding: var\(--space-2\) var\(--space-4\)/);
    expect(getFormStyles()).to.match(/\.forecast-start-evidence \{[^}]*font-size: var\(--text-sm\)/);
  });
});

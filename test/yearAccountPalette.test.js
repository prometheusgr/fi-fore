// Year's account band colours (#2613): every pair a chart can draw together stays apart, also for colour-blind readers.

const { expect } = require("chai");
const { ACCOUNT_FILLS } = require("../dist/views/year/YearAccounts");
const { ACCOUNT_COLOUR_SLOTS } = require("../dist/models/NetWorthBands");
const { resolvePalette } = require("../dist/views/palette");

const SIMULATIONS = {
  normal: { floor: 20, matrix: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] },
  protanopia: { floor: 20, matrix: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]] },
  deuteranopia: { floor: 20, matrix: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]] },
  tritanopia: { floor: 10, matrix: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]] },
};

const linear = (channel) => {
  const v = channel / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const rgbOf = (hex) => [1, 3, 5].map((i) => linear(parseInt(hex.slice(i, i + 2), 16)));
const apply = (matrix, rgb) => matrix.map((row) => row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2]);

function labOf([r, g, b]) {
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

describe("Year account band colours (#2613)", () => {
  const palette = resolvePalette();
  const colours = ACCOUNT_FILLS.map((fill) => palette[fill.match(/var\((--[\w-]+)\)/)[1]]);

  it("holds one colour for each slot an account can take", () => {
    expect(ACCOUNT_FILLS).to.have.length(ACCOUNT_COLOUR_SLOTS);
  });

  for (const [name, { floor, matrix }] of Object.entries(SIMULATIONS)) {
    it(`keeps every pair of slots ${floor} apart in CIELAB under ${name} vision`, () => {
      const seen = colours.map((hex) => labOf(apply(matrix, rgbOf(hex))));
      for (let i = 0; i < seen.length; i++) {
        for (let j = i + 1; j < seen.length; j++) expect(distance(seen[i], seen[j]), `slots ${i} and ${j}`).to.be.at.least(floor);
      }
    });
  }
});

const { expect } = require("chai");
const { writePdf, textWidth, fitText } = require("../dist/utils/pdfDocument");

// #1143: a plain text PDF made on the household's own machine, for the label report's receipt.
describe("pdfDocument (#1143)", () => {
  const text = (pdf) => pdf.toString("latin1");
  const page = (texts) => ({ texts });

  it("writes a PDF whose cross-reference table points at every object", () => {
    const pdf = text(writePdf([page([{ x: 54, y: 700, size: 12, text: "Hello" }])], { title: "Receipt" }));
    expect(pdf.startsWith("%PDF-1.4\n")).to.equal(true);
    expect(pdf.trimEnd().endsWith("%%EOF")).to.equal(true);
    const startxref = Number(/startxref\n(\d+)\n/.exec(pdf)[1]);
    expect(pdf.slice(startxref, startxref + 4)).to.equal("xref");
    const offsets = [...pdf.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets.length).to.be.greaterThan(4);
    offsets.forEach((offset, i) => expect(pdf.slice(offset, offset + 12), `object ${i + 1}`).to.match(new RegExp(`^${i + 1} 0 obj`)));
    expect(pdf).to.include("/Title (Receipt)");
  });

  it("writes one page per page given", () => {
    const pdf = text(writePdf([page([]), page([]), page([])], { title: "Three" }));
    expect(pdf.match(/\/Type \/Page\b/g)).to.have.length(3);
    expect(pdf).to.include("/Count 3");
  });

  it("escapes PDF string characters and writes Latin text in WinAnsi", () => {
    const pdf = text(writePdf([page([{ x: 54, y: 700, size: 10, text: "Caf\u00e9 (old) \\ \u2013 \u4e2d" }])], { title: "x" }));
    expect(pdf).to.include("(Caf\\351 \\(old\\) \\\\ \\226 ?) Tj");
  });

  it("right-aligns text on its x by the font's widths", () => {
    const pdf = text(writePdf([page([{ x: 558, y: 700, size: 10, text: "$1.00", align: "right" }])], { title: "x" }));
    const width = textWidth("$1.00", 10);
    expect(width).to.be.closeTo((556 * 4 + 278) / 100, 0.001);
    expect(pdf).to.include(`${(558 - width).toFixed(2)} 700.00 Td`);
  });

  it("uses the bold face where asked", () => {
    const pdf = text(writePdf([page([{ x: 54, y: 700, size: 10, text: "Total", bold: true }])], { title: "x" }));
    expect(pdf).to.include("/BaseFont /Helvetica-Bold");
    expect(pdf).to.match(/\/F2 10 Tf/);
  });

  it("cuts text to a width with an ellipsis, and leaves text that fits alone", () => {
    expect(fitText("Short", 9, 200)).to.equal("Short");
    const cut = fitText("A very long description from the bank statement", 9, 80);
    expect(cut.endsWith("...")).to.equal(true);
    expect(textWidth(cut, 9)).to.be.at.most(80);
  });
});

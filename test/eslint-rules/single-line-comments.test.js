const { expect } = require("chai");
const { Linter } = require("eslint");
const rule = require("../../eslint-rules/single-line-comments");

function lint(code) {
  const linter = new Linter();
  return linter.verify(
    code,
    {
      linterOptions: { reportUnusedDisableDirectives: "off" },
      plugins: { local: { rules: { "single-line-comments": rule } } },
      rules: { "local/single-line-comments": "error" },
    },
    "file.js",
  );
}

describe("local/single-line-comments", () => {
  it("accepts one-line comments of every kind", () => {
    const code = [
      "/** One line doc */",
      "/* one line block */",
      "// one line",
      "const a = 1; // trailing",
      "const b = 2; // trailing",
      "",
    ].join("\n");
    expect(lint(code)).to.deep.equal([]);
  });

  it("rejects a multi-line JSDoc block", () => {
    const messages = lint("/**\n * Does a thing.\n * @param x the x\n */\nfunction f(x) {}\n");
    expect(messages).to.have.length(1);
    expect(messages[0].line).to.equal(1);
    expect(messages[0].endLine).to.equal(4);
  });

  it("rejects a multi-line plain block comment", () => {
    expect(lint("/* first\n   second */\nconst a = 1;\n")).to.have.length(1);
  });

  it("rejects a run of two own-line // comments, once per run", () => {
    const messages = lint("// first\n// second\n// third\nconst a = 1;\n");
    expect(messages).to.have.length(1);
    expect(messages[0].endLine).to.equal(3);
  });

  it("allows // comments separated by code or a blank line", () => {
    expect(lint("// one\nconst a = 1;\n// two\nconst b = 2;\n\n// three\n")).to.deep.equal([]);
  });

  it("does not join a trailing comment to the comment below it", () => {
    expect(lint("const a = 1; // trailing\n// own line\nconst b = 2;\n")).to.deep.equal([]);
  });

  it("leaves tool directives alone", () => {
    const code = "/* eslint-disable no-console */\n// eslint-disable-next-line no-undef\nconst a = b;\n/*!\n license\n*/\n";
    expect(lint(code)).to.deep.equal([]);
  });
});

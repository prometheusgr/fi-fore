const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const { findVoiceBreaches } = require("../../dist/utils/voiceGuard");

const ROOT = path.join(__dirname, "..", "..");

function walk(dir, ext) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return walk(rel, ext);
    return rel.endsWith(ext) ? [rel] : [];
  });
}

// Comments, try blocks and media queries in embedded CSS and scripts are code, not copy.
function stripCode(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|\s)\/\/[^\n]*/g, " ")
    .replace(/\btry\s*\{/g, " ")
    .replace(/@media[^{]*/g, " ");
}

// A template piece between two ${} inside a <script> or <style> has no tag of its own, only code punctuation.
const looksLikeCode = (text) => !/<[a-z][^>]*>/i.test(text) && /[;{}]|=>/.test(text);

function copyOf(text) {
  if (looksLikeCode(text)) return stripCode(text);
  return text
    .replace(/<style\b[\s\S]*?(<\/style>|$)/gi, (block) => stripCode(block))
    .replace(/<script\b[\s\S]*?(<\/script>|$)/gi, (block) => stripCode(block));
}

function stringsOfSource(file, sourceText) {
  const source = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
  const texts = [];
  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      texts.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return texts;
}

// A bare lowercase token ("bad", "is-open") is a key or class name, not copy.
const isToken = (text) => /^[a-z][a-z0-9-]*$/.test(text);

function breachesInSource(file, sourceText) {
  return stringsOfSource(file, sourceText)
    .filter((text) => !isToken(text))
    .flatMap((text) => findVoiceBreaches(copyOf(text)))
    .map((b) => b.phrase.toLowerCase())
    .sort();
}

function breachesIn(file) {
  return breachesInSource(file, fs.readFileSync(path.join(ROOT, file), "utf8"));
}

module.exports = { ROOT, walk, copyOf, isToken, breachesIn, breachesInSource };

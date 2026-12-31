#!/usr/bin/env node
/**
 * Reads CHANGELOG.md for the release workflow.
 *
 *   changelog.js notes <version> [output]   one release's notes; exits 1 if missing
 *   changelog.js json <output>              every release, for fi-fore-site, merged
 *                                           into <output> if it already exists
 *
 * Both take --changelog <path> (default: CHANGELOG.md at the repo root).
 */

const fs = require("fs");
const path = require("path");

// Released versions only; any other "## " heading (e.g. [Unreleased]) ends the previous section.
const HEADING = /^## (?:\[(\d+\.\d+\.\d+)\](?: - (\d{4}-\d{2}-\d{2}))?)?/;

function parseReleases(markdown) {
  const releases = [];
  let current = null;
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(HEADING);
    if (match) {
      current = match[1] ? { version: match[1], date: match[2] || null, lines: [] } : null;
      if (current) releases.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  return releases.map(({ version, date, lines }) => ({
    version,
    date,
    notes: lines.join("\n").trim(),
  }));
}

function extractSection(markdown, version) {
  const wanted = version.replace(/^v/, "");
  const release = parseReleases(markdown).find((r) => r.version === wanted);
  return release && release.notes ? release.notes : null;
}

function compareVersionsDesc(a, b) {
  const pa = a.version.split(".").map(Number);
  const pb = b.version.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pb[i] - pa[i];
  return 0;
}

// An older ref's CHANGELOG lacks later releases, so keep what the site already lists.
function mergeReleases(published, releases) {
  const byVersion = new Map(published.map((r) => [r.version, r]));
  for (const release of releases) byVersion.set(release.version, release);
  return [...byVersion.values()].sort(compareVersionsDesc);
}

const USAGE = "Usage: changelog.js notes <version> [output] | json <output> [--changelog <path>]";

function main(argv) {
  const args = [...argv];
  let changelogPath = path.join(__dirname, "..", "CHANGELOG.md");
  const flag = args.indexOf("--changelog");
  if (flag !== -1) {
    if (!args[flag + 1]) {
      console.error(USAGE);
      return 1;
    }
    changelogPath = args[flag + 1];
    args.splice(flag, 2);
  }
  const [command, ...rest] = args;
  const markdown = fs.readFileSync(changelogPath, "utf8");

  if (command === "notes" && rest[0]) {
    const notes = extractSection(markdown, rest[0]);
    if (!notes) {
      console.error(
        `CHANGELOG.md has no notes for ${rest[0]}. Add a "## [${rest[0].replace(/^v/, "")}] - YYYY-MM-DD" section (see agents/product-owner/playbooks/release-notes.md).`,
      );
      return 1;
    }
    if (rest[1]) fs.writeFileSync(rest[1], notes + "\n");
    else console.log(notes);
    return 0;
  }

  if (command === "json" && rest[0]) {
    const published = fs.existsSync(rest[0]) ? JSON.parse(fs.readFileSync(rest[0], "utf8")).releases : [];
    const releases = mergeReleases(published, parseReleases(markdown).filter((r) => r.notes));
    fs.writeFileSync(rest[0], JSON.stringify({ releases }, null, 2) + "\n");
    return 0;
  }

  console.error(USAGE);
  return 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { extractSection, parseReleases };

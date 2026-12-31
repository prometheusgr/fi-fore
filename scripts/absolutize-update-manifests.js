#!/usr/bin/env node
/**
 * Point electron-builder's latest*.yml at the GitHub release assets.
 * The manifests are served from GitHub Pages, but the installers live on
 * GitHub Releases (over Pages' 100 MB file limit), so relative URLs 404.
 */

const fs = require("fs");
const path = require("path");

function releaseDownloadUrl(tag) {
  return `https://github.com/prometheusgr/fi-fore-site/releases/download/${tag}/`;
}

const RELATIVE_ASSET = /^( {2}- url: |path: )(?!\S*:\/\/)(\S+)(\r?)$/;

function absolutizeManifest(text, tag) {
  const base = releaseDownloadUrl(tag);
  let section = "";
  return text
    .split("\n")
    .map((line) => {
      const topKey = /^([A-Za-z]\w*):/.exec(line);
      if (topKey) section = topKey[1];
      // Only files[].url and top-level path; releaseNotes may hold look-alike lines.
      const isAsset = line.startsWith("path: ") || (section === "files" && line.startsWith("  - url: "));
      return isAsset ? line.replace(RELATIVE_ASSET, (_, key, file, cr) => key + base + file + cr) : line;
    })
    .join("\n");
}

function absolutizeManifests(dir, tag) {
  for (const file of fs.readdirSync(dir)) {
    if (!/^latest.*\.yml$/.test(file)) continue;
    const filePath = path.join(dir, file);
    fs.writeFileSync(filePath, absolutizeManifest(fs.readFileSync(filePath, "utf8"), tag));
    console.log(`Absolutized ${filePath}`);
  }
}

if (require.main === module) {
  const [dir, tag] = process.argv.slice(2);
  if (!dir || !tag) {
    console.error("Usage: absolutize-update-manifests.js <release-dir> <tag>");
    process.exit(1);
  }
  absolutizeManifests(dir, tag);
}

module.exports = { releaseDownloadUrl, absolutizeManifest, absolutizeManifests };

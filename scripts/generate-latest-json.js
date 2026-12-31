#!/usr/bin/env node
/**
 * Generate latest.json manifest for GitHub Pages
 * This file contains information about the latest release and download URLs
 */

const fs = require("fs");
const path = require("path");
const { releaseDownloadUrl } = require("./absolutize-update-manifests");

function generateLatestJson(releaseDir, tag, outputPath) {
  if (!fs.existsSync(releaseDir)) {
    console.error(`Release directory not found: ${releaseDir}`);
    process.exit(1);
  }

  const version = tag.startsWith("v") ? tag.substring(1) : tag;
  const files = fs.readdirSync(releaseDir);
  const assets = [];

  // Supported installer extensions
  const installerExtensions = [".exe", ".dmg", ".AppImage"];
  const baseUrl = releaseDownloadUrl(tag);

  // Collect all installer files
  for (const file of files) {
    for (const ext of installerExtensions) {
      if (file.endsWith(ext)) {
        const filePath = path.join(releaseDir, file);
        const stats = fs.statSync(filePath);

        // Determine platform from file extension
        let platform = "unknown";
        if (ext === ".exe") platform = "windows";
        else if (ext === ".dmg") platform = "macos";
        else if (ext === ".AppImage") platform = "linux";

        assets.push({
          name: file,
          size: stats.size,
          url: baseUrl + file,
          platform: platform,
        });

        console.log(`Found installer: ${file} (${stats.size} bytes)`);
      }
    }
  }

  if (assets.length === 0) {
    console.warn("Warning: No installer files found in release directory");
  }

  // Generate manifest
  const manifest = {
    version: version,
    tag: tag,
    publishedAt: new Date().toISOString(),
    assets: assets,
  };

  // Write to output file
  fs.writeFileSync(outputPath, JSON.stringify(manifest, null, 2));
  console.log(`Generated ${outputPath}`);
  console.log(JSON.stringify(manifest, null, 2));

  return manifest;
}

// CLI usage
if (require.main === module) {
  const args = process.argv.slice(2);

  if (args.length < 2) {
    console.error("Usage: generate-latest-json.js <release-dir> <tag> [output]");
    console.error("Example: generate-latest-json.js ./release v0.1.0 ./latest.json");
    process.exit(1);
  }

  const releaseDir = args[0];
  const tag = args[1];
  const outputPath = args[2] || "latest.json";

  generateLatestJson(releaseDir, tag, outputPath);
}

module.exports = { generateLatestJson };

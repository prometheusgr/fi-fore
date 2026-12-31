#!/usr/bin/env node
/**
 * Checks a release's versions agree, for the release workflow's preflight job.
 *
 *   release-version.js [tag] [--root <dir>]
 *
 * Fails when the tag (if given) isn't "v" + the package.json version, or when the
 * Home Assistant add-on's config.json version or a build_from tag for one of its archs differ.
 * Manual runs from a branch pass no tag. --root defaults to the repo root.
 */

const fs = require("fs");
const path = require("path");

const SERVER_IMAGE = "ghcr.io/prometheusgr/fi-fore";

function versionMismatches({ version, tag, addonVersion, arch, buildFrom }) {
  if (!version) return ["package.json has no version."];
  const errors = [];
  if (tag && tag !== `v${version}`) {
    errors.push(
      `Tag ${tag} does not match package.json version ${version}. Tag the version-bump commit as v${version}, or bump package.json first.`,
    );
  }
  if (addonVersion !== version) {
    errors.push(`homeassistant/fi-fore/config.json version is ${addonVersion}, expected ${version}.`);
  }
  // The add-on's declared architectures are what the Supervisor builds, so each needs a build_from.
  if (!arch || arch.length === 0) errors.push("homeassistant/fi-fore/config.json declares no arch.");
  for (const name of arch || []) {
    const image = buildFrom && buildFrom[name];
    if (image !== `${SERVER_IMAGE}:${version}`) {
      errors.push(`homeassistant/fi-fore/build.json build_from.${name} is ${image}, expected ${SERVER_IMAGE}:${version}.`);
    }
  }
  return errors;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function main(argv) {
  const args = [...argv];
  let root = path.join(__dirname, "..");
  const flag = args.indexOf("--root");
  if (flag !== -1) {
    if (!args[flag + 1]) {
      console.error("Usage: release-version.js [tag] [--root <dir>]");
      return 1;
    }
    root = args[flag + 1];
    args.splice(flag, 2);
  }
  const addonDir = path.join(root, "homeassistant", "fi-fore");
  const config = readJson(path.join(addonDir, "config.json"));
  const errors = versionMismatches({
    version: readJson(path.join(root, "package.json")).version,
    tag: args[0],
    addonVersion: config.version,
    arch: config.arch,
    buildFrom: readJson(path.join(addonDir, "build.json")).build_from,
  });
  for (const error of errors) console.error(error);
  return errors.length ? 1 : 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { versionMismatches };

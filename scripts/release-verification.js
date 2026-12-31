#!/usr/bin/env node
/**
 * Checksums, image pin and "Verify this release" notes for a public release.
 * The release carries the proof of which public source commit it was built from.
 */

const { createHash } = require("crypto");
const fs = require("fs");
const path = require("path");

const SIGNER_IDENTITY = "https://github.com/prometheusgr/fi-fore/.github/workflows/release.yaml@refs/tags/";
const SOURCE_URL = "https://github.com/prometheusgr/fi-fore/tree/";
const OIDC_ISSUER = "https://token.actions.githubusercontent.com";

function sha256File(filePath) {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function checksums(dir, files) {
  return [...files]
    .sort()
    .map((file) => `${sha256File(path.join(dir, file))}  ${file}\n`)
    .join("");
}

function writeChecksums(dir, files) {
  fs.writeFileSync(path.join(dir, "SHA256SUMS"), checksums(dir, files));
}

function imagePin(image, version, digest) {
  return `${image}:${version}@${digest}\n`;
}

function imageSection(imageRef, cosignIdentity) {
  if (!imageRef) return "";
  return `
**Server image and Home Assistant add-on** (the add-on builds on this image):

\`\`\`sh
cosign verify ${imageRef} \\
${cosignIdentity}
\`\`\`
`;
}

function verificationNotes({ tag, commit, runUrl, imageRef }) {
  const version = tag.replace(/^v/, "");
  const cosignIdentity = [
    `  --certificate-identity ${SIGNER_IDENTITY}${tag}`,
    `  --certificate-oidc-issuer ${OIDC_ISSUER}`,
    `  --certificate-github-workflow-sha ${commit}`,
  ].join(" \\\n");

  return `
## Verify this release

Built from commit \`${commit}\` by [this workflow run](${runUrl}).

**1. Check your download matches.** Download \`SHA256SUMS\`, then compare its line for your file with what this prints:

- Windows (PowerShell or Command Prompt): \`certutil -hashfile fi-fore-${version}.exe SHA256\`
- macOS (Terminal): \`shasum -a 256 fi-fore-${version}.dmg\`
- Linux, from the download folder: \`sha256sum --check --ignore-missing SHA256SUMS\`

**2. Check \`SHA256SUMS\` was signed by fi-fore's release build.** Install [cosign](https://docs.sigstore.dev/cosign/system_config/installation/), download \`SHA256SUMS.sigstore.json\` next to it, then run:

\`\`\`sh
cosign verify-blob SHA256SUMS --bundle SHA256SUMS.sigstore.json \\
${cosignIdentity}
\`\`\`

\`Verified OK\` means the file came from fi-fore's release workflow for \`${tag}\` at that commit. The signature is keyless ([Sigstore](https://www.sigstore.dev/)): there is no private key that could leak, and every signature is recorded in a public transparency log.
${imageSection(imageRef, cosignIdentity)}
**The source, and your data.** This release was built from the [public source for \`${tag}\`](${SOURCE_URL}${tag}), under the AGPL-3.0 license, so you can read what fi-fore does with your data or build it yourself. On desktop and self-host your database stays on your machine, and you can back it up or take it with you at any time from Setup › Backup. The app goes online only to check for updates and, if you connect a bank, to sync through SimpleFIN with your own token. The checks above prove what you are running is exactly what fi-fore's release build produced.
`;
}

if (require.main === module) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "sums" && args.length >= 2) {
    writeChecksums(args[0], args.slice(1));
  } else if (command === "pin" && args.length === 4) {
    const [dir, image, version, digest] = args;
    fs.writeFileSync(path.join(dir, `fi-fore-${version}-server-image.txt`), imagePin(image, version, digest));
  } else if (command === "notes" && args.length >= 4) {
    const [notesFile, tag, commit, runUrl, imageRef = ""] = args;
    fs.appendFileSync(notesFile, verificationNotes({ tag, commit, runUrl, imageRef }));
  } else {
    console.error(
      [
        "Usage: release-verification.js sums <dir> <file...>",
        "       release-verification.js pin <dir> <image> <version> <digest>",
        "       release-verification.js notes <notes-file> <tag> <commit> <run-url> [image-ref]",
      ].join("\n"),
    );
    process.exit(1);
  }
}

module.exports = { SIGNER_IDENTITY, checksums, writeChecksums, imagePin, verificationNotes };

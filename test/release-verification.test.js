const { expect } = require("chai");
const { createHash } = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  SIGNER_IDENTITY,
  checksums,
  writeChecksums,
  imagePin,
  verificationNotes,
} = require("../scripts/release-verification");

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

const RELEASE = {
  tag: "v0.8.2",
  commit: "5efcb0a1b2c3d4e5f60718293a4b5c6d7e8f9012",
  runUrl: "https://github.com/prometheusgr/fi-fore/actions/runs/123",
  imageRef: "ghcr.io/prometheusgr/fi-fore:0.8.2@sha256:" + "a".repeat(64),
};

describe("release-verification", () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-verification-"));
    fs.writeFileSync(path.join(dir, "fi-fore-0.8.2.exe"), "windows");
    fs.writeFileSync(path.join(dir, "fi-fore-0.8.2.AppImage"), "linux");
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("lists each file's SHA-256 in the sha256sum -c format, sorted by name", () => {
    const out = checksums(dir, ["fi-fore-0.8.2.exe", "fi-fore-0.8.2.AppImage"]);

    expect(out).to.equal(
      `${sha256("linux")}  fi-fore-0.8.2.AppImage\n${sha256("windows")}  fi-fore-0.8.2.exe\n`,
    );
  });

  it("writes SHA256SUMS next to the files it covers", () => {
    writeChecksums(dir, ["fi-fore-0.8.2.exe"]);

    expect(fs.readFileSync(path.join(dir, "SHA256SUMS"), "utf8")).to.equal(
      `${sha256("windows")}  fi-fore-0.8.2.exe\n`,
    );
  });

  it("pins the server image by tag and digest", () => {
    expect(imagePin("ghcr.io/prometheusgr/fi-fore", "0.8.2", "sha256:" + "a".repeat(64))).to.equal(
      `${RELEASE.imageRef}\n`,
    );
  });

  it("signs as the release workflow on a version tag", () => {
    expect(SIGNER_IDENTITY).to.equal(
      "https://github.com/prometheusgr/fi-fore/.github/workflows/release.yaml@refs/tags/",
    );
  });

  describe("verificationNotes", () => {
    const notes = verificationNotes(RELEASE);

    it("states the commit and the workflow run the release was built from", () => {
      expect(notes).to.include("## Verify this release");
      expect(notes).to.include(RELEASE.commit);
      expect(notes).to.include(RELEASE.runUrl);
    });

    it("gives a checksum command per platform", () => {
      expect(notes).to.include("certutil -hashfile fi-fore-0.8.2.exe SHA256");
      expect(notes).to.include("shasum -a 256 fi-fore-0.8.2.dmg");
      expect(notes).to.include("sha256sum --check --ignore-missing SHA256SUMS");
    });

    it("pins the cosign check to this tag's workflow identity and commit", () => {
      expect(notes).to.include("cosign verify-blob");
      expect(notes).to.include("--bundle SHA256SUMS.sigstore.json");
      expect(notes).to.include(`--certificate-identity ${SIGNER_IDENTITY}v0.8.2`);
      expect(notes).to.include("--certificate-oidc-issuer https://token.actions.githubusercontent.com");
      expect(notes).to.include(`--certificate-github-workflow-sha ${RELEASE.commit}`);
    });

    it("verifies the server image by its pinned digest", () => {
      expect(notes).to.include(`cosign verify ${RELEASE.imageRef}`);
    });

    it("leaves the image check out when no image was published", () => {
      expect(verificationNotes({ ...RELEASE, imageRef: "" })).not.to.include("cosign verify ghcr.io");
    });

    it("links the public source of the tag, and never calls the source closed (#2289)", () => {
      expect(notes).to.include(`https://github.com/prometheusgr/fi-fore/tree/${RELEASE.tag}`);
      expect(notes).to.include("AGPL-3.0");
      expect(notes).not.to.match(/closed source|not published/i);
    });

    it("says where the user's data stays", () => {
      expect(notes).to.match(/stays on your machine/i);
      expect(notes).to.include("Setup › Backup");
    });
  });
});

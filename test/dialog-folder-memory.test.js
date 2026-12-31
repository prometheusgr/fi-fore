const path = require("path");
const { expect } = require("chai");
const {
  parseDialogPurpose,
  folderPreferenceKey,
  resolveDefaultPath,
  folderToRemember,
} = require("../dist/electron/dialogFolderMemory");

const exists = (...dirs) => (dir) => dirs.includes(dir);
const DIR = path.join(path.sep, "backups", "fi-fore");

describe("Dialog folder memory (#1879)", () => {
  describe("parseDialogPurpose", () => {
    it("accepts the known purposes only", () => {
      expect(parseDialogPurpose("backup")).to.equal("backup");
      expect(parseDialogPurpose("import-folder")).to.equal("import-folder");
      expect(parseDialogPurpose("other")).to.equal(null);
      expect(parseDialogPurpose(42)).to.equal(null);
    });
  });

  it("keeps one preference key per purpose", () => {
    expect(folderPreferenceKey("backup")).to.not.equal(folderPreferenceKey("import-folder"));
  });

  describe("resolveDefaultPath", () => {
    it("joins the suggested filename to the remembered folder", () => {
      expect(
        resolveDefaultPath({ storedFolder: DIR, requested: "fi-fore-backup.sqlite", folderExists: exists(DIR) }),
      ).to.equal(path.join(DIR, "fi-fore-backup.sqlite"));
    });

    it("uses the bare remembered folder when no filename is suggested", () => {
      expect(resolveDefaultPath({ storedFolder: DIR, requested: undefined, folderExists: exists(DIR) })).to.equal(DIR);
    });

    it("falls back to the requested path when the folder is gone", () => {
      expect(
        resolveDefaultPath({ storedFolder: DIR, requested: "b.sqlite", folderExists: exists() }),
      ).to.equal("b.sqlite");
      expect(resolveDefaultPath({ storedFolder: DIR, requested: undefined, folderExists: exists() })).to.equal(undefined);
    });

    it("falls back when nothing is stored", () => {
      expect(resolveDefaultPath({ storedFolder: null, requested: "b.sqlite", folderExists: exists(DIR) })).to.equal(
        "b.sqlite",
      );
    });

    it("keeps an absolute requested path as is", () => {
      const abs = path.join(DIR, "x.sqlite");
      expect(resolveDefaultPath({ storedFolder: "/other", requested: abs, folderExists: exists("/other") })).to.equal(abs);
    });
  });

  describe("folderToRemember", () => {
    it("takes the folder of a chosen file or save path", () => {
      expect(folderToRemember({ filePath: path.join(DIR, "a.sqlite") })).to.equal(DIR);
      expect(folderToRemember({ filePaths: [path.join(DIR, "a.sqlite")] })).to.equal(DIR);
    });

    it("takes a chosen folder itself", () => {
      expect(folderToRemember({ filePaths: [DIR] }, true)).to.equal(DIR);
    });

    it("remembers nothing from a cancelled dialog", () => {
      expect(folderToRemember({ canceled: true, filePath: path.join(DIR, "a") })).to.equal(null);
      expect(folderToRemember({ filePaths: [] })).to.equal(null);
    });
  });
});

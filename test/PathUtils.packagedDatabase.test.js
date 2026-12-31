const path = require("path");
const { expect } = require("chai");

describe("PathUtils packaged database path stays put when userData moves (#1896)", () => {
  const electronPath = require.resolve("electron");
  const pathUtilsPath = path.resolve(__dirname, "../dist/utils/pathUtils.js");
  const APP_DATA = path.resolve("/appdata");
  let previousElectron;
  let previousPathUtils;

  function loadWithFakeApp(fakeApp) {
    previousElectron = require.cache[electronPath];
    previousPathUtils = require.cache[pathUtilsPath];
    require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: { app: fakeApp } };
    delete require.cache[pathUtilsPath];
    return require(pathUtilsPath).PathUtils;
  }

  function restore(key, previous) {
    if (previous) require.cache[key] = previous;
    else delete require.cache[key];
  }

  afterEach(() => {
    restore(electronPath, previousElectron);
    restore(pathUtilsPath, previousPathUtils);
  });

  it("stays under appData/fi-fore/data whatever userData or the app name say", () => {
    const PathUtils = loadWithFakeApp({
      isPackaged: true,
      getName: () => "Electron",
      getPath: (name) => ({ appData: APP_DATA, userData: path.resolve("/home/owner/.fi-fore") })[name],
    });
    expect(PathUtils.getDatabasePath()).to.equal(
      path.join(APP_DATA, "fi-fore", "data", "transactions.sqlite"),
    );
  });

  it("throws instead of falling back to <cwd>/data when appData cannot be resolved (#1931)", () => {
    const PathUtils = loadWithFakeApp({
      isPackaged: true,
      getName: () => "fi-fore",
      getPath: () => {
        throw new Error("no appData");
      },
    });
    expect(() => PathUtils.getDatabasePath()).to.throw(/data folder.*no appData/s);
  });
});

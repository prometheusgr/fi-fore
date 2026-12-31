const { expect } = require("chai");
const path = require("path");

const featuresModulePath = path.resolve(
  __dirname,
  "../dist/config/features.js",
);

function loadFeatures() {
  delete require.cache[featuresModulePath];
  return require(featuresModulePath).Features;
}

describe("Importer standalone UI feature flag", () => {
  const originalValue = process.env.FEATURE_IMPORTER_STANDALONE_UI;
  const originalApiValue = process.env.FEATURE_IMPORTER_API_ENABLED;

  afterEach(() => {
    if (originalValue === undefined) {
      delete process.env.FEATURE_IMPORTER_STANDALONE_UI;
    } else {
      process.env.FEATURE_IMPORTER_STANDALONE_UI = originalValue;
    }

    if (originalApiValue === undefined) {
      delete process.env.FEATURE_IMPORTER_API_ENABLED;
    } else {
      process.env.FEATURE_IMPORTER_API_ENABLED = originalApiValue;
    }

    delete require.cache[featuresModulePath];
  });

  it("is disabled by default", () => {
    delete process.env.FEATURE_IMPORTER_STANDALONE_UI;

    const features = loadFeatures();

    expect(features.IMPORTER_STANDALONE_UI).to.equal(false);
  });

  it("is enabled when FEATURE_IMPORTER_STANDALONE_UI=true", () => {
    process.env.FEATURE_IMPORTER_STANDALONE_UI = "true";

    const features = loadFeatures();

    expect(features.IMPORTER_STANDALONE_UI).to.equal(true);
  });

  it("importer API is disabled by default", () => {
    delete process.env.FEATURE_IMPORTER_API_ENABLED;

    const features = loadFeatures();

    expect(features.IMPORTER_API_ENABLED).to.equal(false);
  });

  it("importer API is enabled when FEATURE_IMPORTER_API_ENABLED=true", () => {
    process.env.FEATURE_IMPORTER_API_ENABLED = "true";

    const features = loadFeatures();

    expect(features.IMPORTER_API_ENABLED).to.equal(true);
  });
});

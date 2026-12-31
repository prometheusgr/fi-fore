// public/chart.js is a build output, so the served copy always matches the installed chart.js package.
const fs = require("fs");
const path = require("path");

// The package's exports map hides the UMD bundle, so locate it beside the main entry.
const src = path.join(path.dirname(require.resolve("chart.js")), "chart.umd.min.js");
const dest = path.join("public", "chart.js");

fs.copyFileSync(src, dest);
console.log(`Copied ${path.relative(process.cwd(), src)} to ${dest}`);

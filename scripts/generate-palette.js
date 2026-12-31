/** Write palette.css and palette.json from dist/views/palette.js; run after tsc. fi-fore-site links the CSS. */
const fs = require("fs");
const path = require("path");
const { paletteToCss, paletteToJson } = require("../dist/views/palette");

const outDir = path.resolve(process.argv[2] || "dist");
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "palette.css"), paletteToCss());
fs.writeFileSync(path.join(outDir, "palette.json"), paletteToJson());
console.log(`Wrote palette.css and palette.json to ${outDir}`);

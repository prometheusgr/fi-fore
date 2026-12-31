const zlib = require("node:zlib");
const { JSDOM } = require("jsdom");

// Independent of the writer: reads the zip from its central directory and checks each entry's CRC.
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_HEADER = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

function findEndOfCentralDirectory(buffer) {
  for (let at = buffer.length - 22; at >= 0; at--) {
    if (buffer.readUInt32LE(at) === END_OF_CENTRAL_DIRECTORY) return at;
  }
  throw new Error("not a zip file: no end of central directory");
}

function readEntryData(buffer, header) {
  if (buffer.readUInt32LE(header.offset) !== LOCAL_HEADER) throw new Error(`bad local header for ${header.name}`);
  const nameLength = buffer.readUInt16LE(header.offset + 26);
  const extraLength = buffer.readUInt16LE(header.offset + 28);
  const start = header.offset + 30 + nameLength + extraLength;
  const raw = buffer.subarray(start, start + header.compressedSize);
  if (header.method === STORED) return raw;
  if (header.method === DEFLATED) return zlib.inflateRawSync(raw);
  throw new Error(`unsupported compression ${header.method} for ${header.name}`);
}

/** Every entry of a zip, by name, each CRC-checked */
function readZip(buffer) {
  const end = findEndOfCentralDirectory(buffer);
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(at) !== CENTRAL_HEADER) throw new Error("bad central directory header");
    const nameLength = buffer.readUInt16LE(at + 28);
    const header = {
      method: buffer.readUInt16LE(at + 10),
      crc: buffer.readUInt32LE(at + 16),
      compressedSize: buffer.readUInt32LE(at + 20),
      size: buffer.readUInt32LE(at + 24),
      offset: buffer.readUInt32LE(at + 42),
      name: buffer.subarray(at + 46, at + 46 + nameLength).toString("utf8"),
    };
    const data = readEntryData(buffer, header);
    if (data.length !== header.size) throw new Error(`size mismatch for ${header.name}`);
    if (zlib.crc32(data) !== header.crc) throw new Error(`CRC mismatch for ${header.name}`);
    entries.set(header.name, data);
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return entries;
}

const parser = new new JSDOM("").window.DOMParser();

function parseXml(text, name) {
  const doc = parser.parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) throw new Error(`${name} is not well-formed XML`);
  return doc;
}

function cellOf(element, styles) {
  const type = element.getAttribute("t");
  const style = styles[Number(element.getAttribute("s") ?? 0)];
  if (type === "inlineStr") {
    return { ref: element.getAttribute("r"), type: "text", format: style, value: element.getElementsByTagName("t")[0].textContent };
  }
  const v = element.getElementsByTagName("v")[0];
  return { ref: element.getAttribute("r"), type: type ?? "n", format: style, value: v ? Number(v.textContent) : null };
}

// The number format each cellXfs entry applies, by index.
function cellFormats(stylesXml) {
  const doc = parseXml(stylesXml, "styles.xml");
  const custom = new Map(
    [...doc.getElementsByTagName("numFmt")].map((fmt) => [fmt.getAttribute("numFmtId"), fmt.getAttribute("formatCode")]),
  );
  const cellXfs = doc.getElementsByTagName("cellXfs")[0];
  return [...cellXfs.getElementsByTagName("xf")].map((xf) => {
    const id = xf.getAttribute("numFmtId");
    return { numFmtId: Number(id), formatCode: custom.get(id) ?? null, bold: xf.getAttribute("fontId") !== "0" };
  });
}

function readSheet(xml, name, styles) {
  const doc = parseXml(xml, name);
  const pane = doc.getElementsByTagName("pane")[0];
  const rows = [...doc.getElementsByTagName("row")].map((row) => [...row.getElementsByTagName("c")].map((c) => cellOf(c, styles)));
  return {
    frozen: pane ? { ySplit: Number(pane.getAttribute("ySplit")), state: pane.getAttribute("state") } : null,
    formulas: doc.getElementsByTagName("f").length,
    rows,
  };
}

/** Opens an .xlsx: its sheet names in order, each sheet's cells with their number format, and every part's text */
function readWorkbook(buffer) {
  const entries = readZip(buffer);
  const text = (name) => {
    const data = entries.get(name);
    if (!data) throw new Error(`missing part ${name}`);
    return data.toString("utf8");
  };
  parseXml(text("[Content_Types].xml"), "[Content_Types].xml");
  parseXml(text("_rels/.rels"), "_rels/.rels");
  const workbook = parseXml(text("xl/workbook.xml"), "workbook.xml");
  const rels = parseXml(text("xl/_rels/workbook.xml.rels"), "workbook.xml.rels");
  const targets = new Map([...rels.getElementsByTagName("Relationship")].map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
  const styles = cellFormats(text("xl/styles.xml"));
  const sheets = {};
  const sheetNames = [];
  for (const sheet of workbook.getElementsByTagName("sheet")) {
    const name = sheet.getAttribute("name");
    const part = `xl/${targets.get(sheet.getAttribute("r:id"))}`;
    sheetNames.push(name);
    sheets[name] = readSheet(text(part), part, styles);
  }
  const allText = [...entries.values()].map((data) => data.toString("utf8")).join("\n");
  return { sheetNames, sheets, entries, allText };
}

/** A sheet's rows as plain values, header row first */
function sheetValues(sheet) {
  return sheet.rows.map((row) => {
    const values = [];
    for (const cell of row) values[columnIndex(cell.ref)] = cell.value;
    return values;
  });
}

function columnIndex(ref) {
  const letters = /^[A-Z]+/.exec(ref)[0];
  return [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}

/** Excel's 1900 date system: day 0 is 1899-12-30 */
function serialToDate(serial) {
  const ms = Date.UTC(1899, 11, 30) + serial * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

module.exports = { readZip, readWorkbook, sheetValues, serialToDate };

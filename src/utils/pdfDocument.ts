// A plain text PDF in the two Helvetica faces every reader has: no embedded fonts, images or scripts (#1143).

export const LETTER = { width: 612, height: 792 } as const;

export interface PdfText {
  x: number;
  y: number;
  size: number;
  text: string;
  bold?: boolean;
  /** right: the text ends at x */
  align?: "left" | "right";
}

export interface PdfPage {
  texts: PdfText[];
}

// Helvetica and Helvetica-Bold advance widths for ASCII 32-126, in 1/1000 em, from Adobe's core font metrics.
const REGULAR_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778,
  722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
  500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778,
  722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278,
  556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
// Wide enough for any Latin letter outside ASCII, so a cut never overruns its column.
const OTHER_WIDTH = 778;
const ELLIPSIS = "...";

// WinAnsiEncoding's 0x80-0x9F block; 0xA0-0xFF is Latin-1 as is.
const WIN_ANSI_EXTRA: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
  0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};
const QUESTION_MARK = 0x3f;
const SPACE = 0x20;

function winAnsiByte(codePoint: number): number {
  if (codePoint < SPACE || codePoint === 0x7f) return SPACE;
  if (codePoint < 0x7f || (codePoint >= 0xa0 && codePoint <= 0xff)) return codePoint;
  return WIN_ANSI_EXTRA[codePoint] ?? QUESTION_MARK;
}

function winAnsiBytes(text: string): number[] {
  return [...text.normalize("NFC")].map((char) => winAnsiByte(char.codePointAt(0) ?? QUESTION_MARK));
}

function charWidth(byte: number, bold: boolean): number {
  if (byte < SPACE || byte > 0x7e) return OTHER_WIDTH;
  return (bold ? BOLD_WIDTHS : REGULAR_WIDTHS)[byte - SPACE];
}

export function textWidth(text: string, size: number, bold = false): number {
  return (winAnsiBytes(text).reduce((sum, byte) => sum + charWidth(byte, bold), 0) * size) / 1000;
}

/** The text, or as much of it as fits in maxWidth with an ellipsis */
export function fitText(text: string, size: number, maxWidth: number, bold = false): string {
  if (textWidth(text, size, bold) <= maxWidth) return text;
  const chars = [...text];
  while (chars.length > 0 && textWidth(chars.join("") + ELLIPSIS, size, bold) > maxWidth) chars.pop();
  return chars.join("").trimEnd() + ELLIPSIS;
}

function pdfString(text: string): string {
  const body = winAnsiBytes(text)
    .map((byte) => {
      if (byte === 0x28 || byte === 0x29 || byte === 0x5c) return `\\${String.fromCharCode(byte)}`;
      if (byte > 0x7e) return `\\${byte.toString(8).padStart(3, "0")}`;
      return String.fromCharCode(byte);
    })
    .join("");
  return `(${body})`;
}

const coordinate = (value: number): string => value.toFixed(2);

function textOperator(item: PdfText): string {
  const font = item.bold ? "F2" : "F1";
  const x = item.align === "right" ? item.x - textWidth(item.text, item.size, item.bold) : item.x;
  return `BT /${font} ${item.size} Tf ${coordinate(x)} ${coordinate(item.y)} Td ${pdfString(item.text)} Tj ET`;
}

function streamObject(content: string): string {
  return `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`;
}

const FIRST_PAGE_OBJECT = 6;

function documentObjects(pages: PdfPage[], title: string): string[] {
  const pageIds = pages.map((_page, i) => FIRST_PAGE_OBJECT + i * 2);
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    font("Helvetica"),
    font("Helvetica-Bold"),
    `<< /Title ${pdfString(title)} /Producer (fi-fore) >>`,
  ];
  pages.forEach((page, i) => {
    const mediaBox = `[0 0 ${LETTER.width} ${LETTER.height}]`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox ${mediaBox} /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`,
      streamObject(page.texts.map(textOperator).join("\n")),
    );
  });
  return objects;
}

/** One Letter-size page per entry, each text placed where it says */
export function writePdf(pages: PdfPage[], info: { title: string }): Buffer {
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  documentObjects(pages, info.title).forEach((object, i) => {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, "latin1");
  const entries = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  body += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${entries}`;
  body += `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

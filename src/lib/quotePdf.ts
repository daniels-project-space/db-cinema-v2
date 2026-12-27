/** Dependency-free, print-ready A4 quote PDF (PDF 1.4, built-in Helvetica). */
export type QuotePdfLine = { title: string; start: string; end: string; days: number; perDay: number; total: number };
export type QuotePdfInput = { quoteDate: string; lines: QuotePdfLine[]; subtotal: number; reference?: string };

export const QUOTE_PDF_BUSINESS = {
  name: "DB Cinema Rentals",
  location: "Collection · Trafalgar Square, London",
  web: "dbcinemarentals.com",
};
export const QUOTE_PDF_DISCLAIMER = "Estimate only. Stock is held only once your booking is confirmed; availability and final pricing are checked again at checkout.";

const WIN_ANSI: Record<string, number> = { "€": 0x80, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "™": 0x99 };
const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 48;

/** Map to single-byte WinAnsi, then escape PDF string delimiters. */
export function pdfText(value: string): string {
  let out = "";
  for (const char of value.normalize("NFC")) {
    const code = char.codePointAt(0)!;
    const byte = WIN_ANSI[char] ?? (code >= 0x20 && code < 0x7f || code >= 0xa0 && code <= 0xff ? code : 0x3f);
    const mapped = String.fromCharCode(byte);
    out += mapped === "\\" || mapped === "(" || mapped === ")" ? "\\" + mapped : mapped;
  }
  return out;
}

const money = (value: number) => "£" + (Math.round(value * 100) / 100).toLocaleString("en-GB", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });
const dayLabel = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
const rangeLabel = (start: string, end: string) => start === end ? dayLabel(start) : dayLabel(start) + " – " + dayLabel(end);
export function wrapPdfText(value: string, max: number): string[] {
  const rows: string[] = [];
  let row = "";
  for (const word of value.split(/\s+/)) {
    if (row && (row + " " + word).length > max) { rows.push(row); row = word; }
    else row = row ? row + " " + word : word;
  }
  if (row) rows.push(row);
  return rows;
}
const clip = (value: string, max: number) => value.length > max ? value.slice(0, max - 1).trimEnd() + "…" : value;

function text(x: number, y: number, value: string, size: number, bold = false, rgb = "0.1 0.1 0.11", align: "left" | "right" = "left") {
  // Helvetica averages ~0.5em per glyph; good enough to right-align short money columns.
  const width = align === "right" ? value.length * size * (bold ? 0.56 : 0.52) : 0;
  return `BT ${rgb} rg /${bold ? "F2" : "F1"} ${size} Tf ${(x - width).toFixed(1)} ${y.toFixed(1)} Td (${pdfText(value)}) Tj ET\n`;
}

export function quoteShootDates(lines: QuotePdfLine[]): string {
  if (!lines.length) return "—";
  const first = lines.reduce((min, line) => line.start < min ? line.start : min, lines[0].start);
  const last = lines.reduce((max, line) => line.end > max ? line.end : max, lines[0].end);
  return rangeLabel(first, last);
}

function pageStreams(input: QuotePdfInput): string[] {
  const pages: string[] = [];
  let body = "";
  let y = 0;
  const startPage = (first: boolean) => {
    if (body) pages.push(body);
    body = "0.043 0.043 0.05 rg 0 " + (PAGE_H - 96) + " " + PAGE_W + " 96 re f\n";
    body += "0.86 0.6 0.27 rg 0 " + (PAGE_H - 99) + " " + PAGE_W + " 3 re f\n";
    body += text(MARGIN, PAGE_H - 50, QUOTE_PDF_BUSINESS.name.toUpperCase(), 20, true, "0.97 0.95 0.92");
    body += text(MARGIN, PAGE_H - 72, QUOTE_PDF_BUSINESS.location + "  ·  " + QUOTE_PDF_BUSINESS.web, 9.5, false, "0.86 0.6 0.27");
    body += text(PAGE_W - MARGIN, PAGE_H - 50, "RENTAL QUOTE", 12, true, "0.97 0.95 0.92", "right");
    y = PAGE_H - 132;
    if (first) {
      body += text(MARGIN, y, "Quote date", 8.5, true, "0.45 0.45 0.47") + text(MARGIN + 150, y, "Shoot dates", 8.5, true, "0.45 0.45 0.47");
      if (input.reference) body += text(PAGE_W - MARGIN, y, "Ref " + input.reference, 8.5, false, "0.45 0.45 0.47", "right");
      y -= 15;
      body += text(MARGIN, y, dayLabel(input.quoteDate), 11, true) + text(MARGIN + 150, y, quoteShootDates(input.lines), 11, true);
      y -= 30;
    }
    body += "0.93 0.92 0.9 rg " + MARGIN + " " + (y - 6) + " " + (PAGE_W - MARGIN * 2) + " 20 re f\n";
    body += text(MARGIN + 8, y, "Gear", 8.5, true, "0.3 0.3 0.32") + text(300, y, "Dates", 8.5, true, "0.3 0.3 0.32")
      + text(440, y, "Per day", 8.5, true, "0.3 0.3 0.32", "right") + text(PAGE_W - MARGIN - 8, y, "Total", 8.5, true, "0.3 0.3 0.32", "right");
    y -= 26;
  };
  startPage(true);
  for (const line of input.lines) {
    if (y < 150) startPage(false);
    body += text(MARGIN + 8, y, clip(line.title, 46), 10, true);
    body += text(300, y, clip(rangeLabel(line.start, line.end), 26), 9);
    body += text(440, y, money(line.perDay), 9.5, false, "0.1 0.1 0.11", "right");
    body += text(PAGE_W - MARGIN - 8, y, money(line.total), 10, true, "0.1 0.1 0.11", "right");
    body += text(MARGIN + 8, y - 12, line.days + "-day hire", 8, false, "0.45 0.45 0.47");
    body += "0.88 0.87 0.85 RG 0.5 w " + MARGIN + " " + (y - 20) + " m " + (PAGE_W - MARGIN) + " " + (y - 20) + " l S\n";
    y -= 34;
  }
  if (y < 150) startPage(false);
  y -= 6;
  body += text(360, y, "Rental subtotal", 11, true) + text(PAGE_W - MARGIN - 8, y, money(input.subtotal), 13, true, "0.62 0.38 0.08", "right");
  y -= 34;
  body += "0.99 0.96 0.9 rg " + MARGIN + " " + (y - 22) + " " + (PAGE_W - MARGIN * 2) + " 34 re f\n";
  wrapPdfText(QUOTE_PDF_DISCLAIMER, 100).slice(0, 2).forEach((row, index) => { body += text(MARGIN + 10, y - index * 12, row, 8.5, false, "0.35 0.27 0.12"); });
  pages.push(body);
  return pages.map((page, index) => page + text(PAGE_W - MARGIN, 28, "Page " + (index + 1) + " of " + pages.length, 8, false, "0.55 0.55 0.57", "right")
    + text(MARGIN, 28, "Security, delivery and membership savings are shown at checkout.", 8, false, "0.55 0.55 0.57"));
}

export function buildQuotePdf(input: QuotePdfInput): Uint8Array {
  const streams = pageStreams(input);
  const objects: string[] = [];
  const pageIds = streams.map((_, index) => 5 + index * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = "<< /Type /Pages /Kids [" + pageIds.map((id) => id + " 0 R").join(" ") + "] /Count " + pageIds.length + " >>";
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  streams.forEach((stream, index) => {
    const pageId = pageIds[index];
    objects[pageId] = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + PAGE_W + " " + PAGE_H + "] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents " + (pageId + 1) + " 0 R >>";
    objects[pageId + 1] = "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream";
  });
  objects[pageIds.at(-1)! + 2] = "<< /Title (" + pdfText("DB Cinema Rentals quote " + input.quoteDate) + ") /Producer (DB Cinema Rentals) >>";
  let pdf = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = pdf.length;
    pdf += id + " 0 obj\n" + objects[id] + "\nendobj\n";
  }
  const xref = pdf.length;
  pdf += "xref\n0 " + objects.length + "\n0000000000 65535 f \n";
  for (let id = 1; id < objects.length; id++) pdf += String(offsets[id]).padStart(10, "0") + " 00000 n \n";
  pdf += "trailer\n<< /Size " + objects.length + " /Root 1 0 R /Info " + (objects.length - 1) + " 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}

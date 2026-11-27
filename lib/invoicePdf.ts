import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { PDF_LOGO_PNG } from "@/lib/brandAssets";
import type { AccountSettings, Invoice } from "@/lib/crm/accounting";

/*
 * The invoice PDF (Accounting → Invoices → Download / Email). Same logo and
 * colours as the payment receipt. "TAX INVOICE" when GST is charged,
 * "INVOICE" otherwise (with the zero-rated note). Several pages when the lines
 * don't fit on one.
 */

const purple = rgb(0.486, 0.227, 0.929);
const navy = rgb(0.06, 0.09, 0.16);
const slate = rgb(0.28, 0.34, 0.42);
const slateDark = rgb(0.12, 0.16, 0.23);
const border = rgb(0.88, 0.91, 0.94);
const zebra = rgb(0.973, 0.98, 0.988);
const green = rgb(0.086, 0.502, 0.239);
const greenBg = rgb(0.863, 0.98, 0.906);
const amber = rgb(0.706, 0.325, 0.035);
const amberBg = rgb(0.996, 0.953, 0.78);
const grayBg = rgb(0.945, 0.961, 0.976);

/* the standard PDF fonts only know Latin-1: anything else becomes a plain stand-in */
const safe = (s: string) =>
  String(s ?? "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/₹/g, "INR ")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

const fmtMoney = (n: number, cur: string) => `${cur === "USD" ? "$" : `${cur} `}${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (ymd: string | null) => {
  if (!ymd) return "";
  const d = new Date(`${ymd}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

export async function generateInvoicePdf(inv: Invoice, s: AccountSettings): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Invoice ${inv.number}`);
  doc.setAuthor(s.companyName);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await doc.embedPng(PDF_LOGO_PNG);
  const W = 595.28;
  const H = 841.89;
  const L = 48;
  const R = W - 48;
  const width = (t: string, f: PDFFont, size: number) => f.widthOfTextAtSize(safe(t), size);
  const text = (p: PDFPage, t: string, x: number, y: number, size: number, f: PDFFont = font, color = slateDark) => p.drawText(safe(t), { x, y, size, font: f, color });
  const right = (p: PDFPage, t: string, x: number, y: number, size: number, f: PDFFont = font, color = slateDark) => text(p, t, x - width(t, f, size), y, size, f, color);
  const wrap = (t: string, f: PDFFont, size: number, max: number) => {
    const out: string[] = [];
    for (const para of safe(t).split(/\n/)) {
      let line = "";
      for (const word of para.split(/\s+/)) {
        const tryLine = line ? `${line} ${word}` : word;
        if (width(tryLine, f, size) <= max) line = tryLine;
        else {
          if (line) out.push(line);
          line = word;
          while (width(line, f, size) > max && line.length > 1) {
            let cut = line.length - 1;
            while (cut > 1 && width(line.slice(0, cut), f, size) > max) cut--;
            out.push(line.slice(0, cut));
            line = line.slice(cut);
          }
        }
      }
      out.push(line);
    }
    return out.length ? out : [""];
  };

  const taxed = inv.gstType !== "none";
  let page = doc.addPage([W, H]);

  /* ------------------------------------------------ header */
  const logoW = 120;
  const logoH = logo.height * (logoW / logo.width);
  const top = H - 48;
  page.drawImage(logo, { x: L, y: top - logoH, width: logoW, height: logoH });
  let y = top - logoH - 20;
  text(page, s.companyName, L, y, 10, bold, navy);
  for (const line of wrap(s.companyAddress, font, 8.5, 250)) {
    y -= 13;
    text(page, line, L, y, 8.5, font, slate);
  }
  if (s.companyEmail) {
    y -= 13;
    text(page, `Email: ${s.companyEmail}`, L, y, 8.5, font, slate);
  }
  if (s.companyPhone) {
    y -= 13;
    text(page, `Phone: ${s.companyPhone}`, L, y, 8.5, font, slate);
  }
  if (s.companyGstin) {
    y -= 13;
    text(page, `GSTIN: ${s.companyGstin}${s.companyState ? ` (${s.companyState})` : ""}`, L, y, 8.5, bold, slateDark);
  }
  const leftBottom = y;

  right(page, taxed ? "TAX INVOICE" : "INVOICE", R, top - 18, 20, bold, navy);
  right(page, `Invoice No: ${inv.number}`, R, top - 44, 10, bold, slateDark);
  right(page, `Date: ${fmtDate(inv.issueDate)}`, R, top - 60, 9, font, slate);
  let ry = top - 60;
  if (inv.dueDate) {
    ry -= 14;
    right(page, `Due: ${fmtDate(inv.dueDate)}`, R, ry, 9, font, slate);
  }
  if (inv.orderNumber) {
    ry -= 14;
    right(page, `Order No: ${inv.orderNumber}`, R, ry, 9, font, slate);
  }
  const badge = inv.status === "cancelled" ? "CANCELLED" : inv.status === "paid" ? "PAID" : inv.status === "partially_paid" ? "PARTIALLY PAID" : "UNPAID";
  const bw = width(badge, bold, 8.5) + 24;
  const by = ry - 30;
  const [bc, bbg] = inv.status === "paid" ? [green, greenBg] : inv.status === "cancelled" ? [slate, grayBg] : [amber, amberBg];
  page.drawRectangle({ x: R - bw, y: by, width: bw, height: 19, color: bbg });
  text(page, badge, R - bw + 12, by + 6, 8.5, bold, bc);

  y = Math.min(leftBottom, by) - 20;
  page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 1, color: border });

  /* ------------------------------------------------ bill to / supply */
  y -= 22;
  text(page, "BILL TO", L, y, 10.5, bold, purple);
  const col2 = L + (R - L) / 2 + 15;
  text(page, "SUPPLY DETAILS", col2, y, 10.5, bold, purple);
  let ly = y;
  const billTo = [inv.companyName ? inv.companyName : "", inv.clientName, inv.clientAddress || "", inv.clientEmail || "", inv.clientPhone || "", inv.clientGstin ? `GSTIN: ${inv.clientGstin}` : ""].filter(Boolean);
  billTo.forEach((line, i) => {
    for (const part of wrap(line, i === 0 ? bold : font, 9, col2 - L - 20)) {
      ly -= 14;
      text(page, part, L, ly, 9, i === 0 ? bold : font, i === 0 ? navy : slateDark);
    }
  });
  let sy = y;
  const supply: [string, string][] = [
    ["Place of supply", inv.placeOfSupply || (taxed ? "" : "Outside India")],
    ["SAC code", inv.sacCode || s.sacCode || ""],
    ["Currency", inv.currency],
    ["GST", taxed ? (inv.gstType === "igst" ? `IGST ${inv.gstRate}%` : `CGST ${inv.gstRate / 2}% + SGST ${inv.gstRate / 2}%`) : "Not charged"],
  ];
  for (const [k, v] of supply) {
    if (!v) continue;
    sy -= 14;
    text(page, `${k}:`, col2, sy, 9, font, slate);
    text(page, v, col2 + 88, sy, 9, bold, slateDark);
  }
  y = Math.min(ly, sy) - 24;

  /* ------------------------------------------------ lines */
  const cols = { no: L + 8, desc: L + 34, qty: R - 190, rate: R - 100, amt: R - 8 };
  const head = (p: PDFPage, at: number) => {
    p.drawRectangle({ x: L, y: at - 7, width: R - L, height: 22, color: navy });
    text(p, "#", cols.no, at, 8.5, bold, rgb(1, 1, 1));
    text(p, "Description", cols.desc, at, 8.5, bold, rgb(1, 1, 1));
    right(p, "Qty", cols.qty, at, 8.5, bold, rgb(1, 1, 1));
    right(p, "Rate", cols.rate, at, 8.5, bold, rgb(1, 1, 1));
    right(p, "Amount", cols.amt, at, 8.5, bold, rgb(1, 1, 1));
  };
  head(page, y);
  y -= 22;
  inv.items.forEach((it, i) => {
    const lines = wrap(it.description, font, 9, cols.qty - cols.desc - 50);
    const rowH = lines.length * 12 + 10;
    if (y - rowH < 160) {
      page = doc.addPage([W, H]);
      y = H - 60;
      head(page, y);
      y -= 22;
    }
    if (i % 2 === 1) page.drawRectangle({ x: L, y: y - rowH + 12, width: R - L, height: rowH, color: zebra });
    text(page, String(i + 1), cols.no, y, 9, font, slate);
    lines.forEach((ln, k) => text(page, ln, cols.desc, y - k * 12, 9, font, slateDark));
    right(page, String(it.qty), cols.qty, y, 9, font, slateDark);
    right(page, fmtMoney(it.rate, inv.currency), cols.rate, y, 9, font, slateDark);
    right(page, fmtMoney(it.qty * it.rate, inv.currency), cols.amt, y, 9, bold, slateDark);
    y -= rowH;
  });
  page.drawLine({ start: { x: L, y: y + 6 }, end: { x: R, y: y + 6 }, thickness: 1, color: border });

  /* ------------------------------------------------ totals */
  if (y < 210) {
    page = doc.addPage([W, H]);
    y = H - 60;
  }
  const tl = R - 230;
  const row = (label: string, value: string, strong = false) => {
    y -= 16;
    text(page, label, tl, y, strong ? 10 : 9, strong ? bold : font, strong ? navy : slate);
    right(page, value, R - 8, y, strong ? 10 : 9, strong ? bold : font, strong ? navy : slateDark);
  };
  y -= 4;
  row("Subtotal (taxable value)", fmtMoney(inv.subtotal, inv.currency));
  if (inv.gstType === "cgst_sgst") {
    row(`CGST @ ${inv.gstRate / 2}%`, fmtMoney(inv.cgst, inv.currency));
    row(`SGST @ ${inv.gstRate / 2}%`, fmtMoney(inv.sgst, inv.currency));
  } else if (inv.gstType === "igst") {
    row(`IGST @ ${inv.gstRate}%`, fmtMoney(inv.igst, inv.currency));
  }
  y -= 6;
  page.drawLine({ start: { x: tl, y: y - 4 }, end: { x: R, y: y - 4 }, thickness: 1, color: border });
  y -= 4;
  row("Total", fmtMoney(inv.total, inv.currency), true);
  if (inv.status !== "cancelled") {
    row("Amount paid", fmtMoney(inv.amountPaid, inv.currency));
    row("Balance due", fmtMoney(inv.balance, inv.currency), true);
  }

  /* ------------------------------------------------ notes */
  y -= 26;
  const notes = [!taxed && s.zeroRatedNote ? s.zeroRatedNote : "", inv.notes || "", s.invoiceTerms || "", inv.status === "cancelled" ? `This invoice was cancelled${inv.cancelReason ? `: ${inv.cancelReason}` : "."}` : ""].filter(Boolean);
  for (const n of notes) {
    for (const ln of wrap(n, font, 8.5, R - L)) {
      if (y < 60) {
        page = doc.addPage([W, H]);
        y = H - 60;
      }
      text(page, ln, L, y, 8.5, font, slate);
      y -= 12;
    }
    y -= 4;
  }

  /* ------------------------------------------------ footer on every page */
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: L, y: 40 }, end: { x: R, y: 40 }, thickness: 0.5, color: border });
    text(p, "This is a computer-generated invoice.", L, 28, 7.5, font, slate);
    right(p, `${inv.number} · Page ${i + 1} of ${pages.length}`.replace("·", "-"), R, 28, 7.5, font, slate);
  });

  return Buffer.from(await doc.save());
}

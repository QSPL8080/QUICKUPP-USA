import { getUserFor } from "@/lib/crm/auth";
import { gstRegister } from "@/lib/crm/accounting";

export const dynamic = "force-dynamic";

/* GET ?from=&to= → the GST register as a CSV file (for the CA / GST return) */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const cell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function GET(request: Request) {
  const user = await getUserFor("accounting");
  if (!user) return new Response("Please sign in again.", { status: 401 });
  const url = new URL(request.url);
  const today = new Date().toISOString().slice(0, 10);
  const from = DATE_RE.test(url.searchParams.get("from") || "") ? (url.searchParams.get("from") as string) : `${today.slice(0, 8)}01`;
  const to = DATE_RE.test(url.searchParams.get("to") || "") ? (url.searchParams.get("to") as string) : today;
  const { items, totals } = await gstRegister(from, to);
  const head = ["Invoice No", "Invoice Date", "Client", "Company", "Client GSTIN", "Place of Supply", "SAC", "Currency", "Taxable Value", "GST Type", "GST Rate %", "CGST", "SGST", "IGST", "Invoice Total", "Order No"];
  const rows = items.map((i) => [
    i.number,
    i.issueDate,
    i.clientName,
    i.companyName || "",
    i.clientGstin || "",
    i.placeOfSupply || "",
    i.sacCode || "",
    i.currency,
    i.subtotal.toFixed(2),
    i.gstType === "none" ? "Zero-rated / none" : i.gstType === "igst" ? "IGST" : "CGST + SGST",
    i.gstRate,
    i.cgst.toFixed(2),
    i.sgst.toFixed(2),
    i.igst.toFixed(2),
    i.total.toFixed(2),
    i.orderNumber || "",
  ]);
  rows.push(["TOTAL", "", "", "", "", "", "", "", totals.taxable.toFixed(2), "", "", totals.cgst.toFixed(2), totals.sgst.toFixed(2), totals.igst.toFixed(2), totals.total.toFixed(2), ""]);
  const csv = "﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  return new Response(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="gst-register-${from}-to-${to}.csv"`, "Cache-Control": "no-store" },
  });
}

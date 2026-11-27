import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { toDateOnly } from "@/lib/crm/data";
import { isEnquirySource } from "@/lib/crm/leadOptions";
import { logActivity, actorOf } from "@/lib/crm/activity";
import { audit } from "@/lib/crm/audit";
import type { CrmUser } from "@/lib/crm/auth";

/*
 * Accounting (the Accountant's tab): invoices with GST, refunds, the GST
 * register and a monthly financial report.
 *
 * IMPORTANT: payments are only READ here. Nothing in this file changes the
 * payments or payment_links tables, the PayPal checkout, payment links,
 * receipts or balance reminders. An invoice points at a payment; a refund
 * records money given back (done in PayPal by the Accountant) against a
 * payment. Both add a line to that payment's history, nothing else.
 */

type Actor = Pick<CrmUser, "id" | "name" | "role">;
export type PayTable = "payments" | "payment_links";
const isPayTable = (v: unknown): v is PayTable => v === "payments" || v === "payment_links";
const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const text = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : typeof v === "number" ? String(v).slice(0, n) : "");
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const money = (n: number, cur = "USD") =>
  (cur === "USD" ? "$" : `${cur} `) + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ---------------------------------------------------------------- settings */

export type AccountSettings = {
  companyName: string;
  companyAddress: string;
  companyEmail: string;
  companyPhone: string;
  companyGstin: string;
  companyState: string;
  invoicePrefix: string;
  sacCode: string;
  defaultGstType: "none" | "igst" | "cgst_sgst";
  defaultGstRate: number;
  invoiceTerms: string;
  zeroRatedNote: string;
};

export const DEFAULT_SETTINGS: AccountSettings = {
  companyName: "Quickupp Softech LLC",
  companyAddress: "167 Princeton Street, Bridgeport, Connecticut 06605, USA",
  companyEmail: "info@quickuppsoftech.us",
  companyPhone: "",
  companyGstin: "",
  companyState: "",
  invoicePrefix: "INV",
  sacCode: "998361",
  defaultGstType: "none",
  defaultGstRate: 18,
  invoiceTerms: "Thank you for your business.",
  zeroRatedNote: "Export of services: zero-rated supply (no GST charged).",
};

const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof AccountSettings)[];

export async function getSettings(): Promise<AccountSettings> {
  const out: AccountSettings = { ...DEFAULT_SETTINGS };
  const [rows] = await getPool()
    .query<RowDataPacket[]>("SELECT skey, svalue FROM crm_settings WHERE skey LIKE 'acc.%'")
    .catch(() => [[] as RowDataPacket[]]);
  for (const r of rows) {
    const k = String(r.skey).slice(4) as keyof AccountSettings;
    if (!KEYS.includes(k) || r.svalue === null) continue;
    if (k === "defaultGstRate") out.defaultGstRate = Number(r.svalue) || 0;
    else if (k === "defaultGstType") out.defaultGstType = ["none", "igst", "cgst_sgst"].includes(String(r.svalue)) ? (r.svalue as AccountSettings["defaultGstType"]) : "none";
    else (out as Record<string, unknown>)[k] = String(r.svalue);
  }
  return out;
}

export async function saveSettings(body: Record<string, unknown>, by: Actor) {
  const before = await getSettings();
  const next: AccountSettings = { ...before };
  for (const k of KEYS) {
    if (body[k] === undefined) continue;
    if (k === "defaultGstRate") next.defaultGstRate = Math.min(100, Math.max(0, r2(Number(body[k]))));
    else if (k === "defaultGstType") next.defaultGstType = ["none", "igst", "cgst_sgst"].includes(String(body[k])) ? (body[k] as AccountSettings["defaultGstType"]) : before.defaultGstType;
    else if (k === "invoicePrefix") next.invoicePrefix = text(body[k], 12).toUpperCase().replace(/[^A-Z0-9-]/g, "") || "INV";
    else if (k === "companyGstin") next.companyGstin = text(body[k], 20).toUpperCase();
    else (next as Record<string, unknown>)[k] = text(body[k], 500);
  }
  const rows = KEYS.map((k) => [`acc.${k}`, String(next[k]), by.id]);
  await getPool().query("INSERT INTO crm_settings (skey, svalue, updated_by) VALUES ? ON DUPLICATE KEY UPDATE svalue = VALUES(svalue), updated_by = VALUES(updated_by)", [rows]);
  const changed = KEYS.filter((k) => String(before[k]) !== String(next[k]));
  if (changed.length) await audit(by, "accounting", "settings", "accounting", `Accounting settings changed: ${changed.join(", ")}`, { before, after: next });
  return next;
}

/* ---------------------------------------------------------------- payments (read only) */

export type PaymentRef = {
  table: PayTable;
  id: number;
  orderNumber: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  companyName: string;
  service: string;
  category: string;
  description: string;
  received: number;
  total: number;
  currency: string;
  status: string;
  paidAt: string | null;
  leadSource: string | null;
  leadId: number | null;
  refunded: number;
  invoiced: string | null;
};

const PAY_COLS = `id, invoice_number, client_name, client_email, client_phone, company_name, service, category, description, amount, total_amount, currency, status,
                  DATE_FORMAT(paid_at, '%Y-%m-%d %H:%i:%s') AS paid_at_s, lead_source, lead_id`;

function toRef(table: PayTable, r: RowDataPacket): PaymentRef {
  return {
    table,
    id: Number(r.id),
    orderNumber: String(r.invoice_number || `#${r.id}`),
    clientName: String(r.client_name || ""),
    clientEmail: String(r.client_email || ""),
    clientPhone: String(r.client_phone || ""),
    companyName: String(r.company_name || ""),
    service: String(r.service || ""),
    category: String(r.category || ""),
    description: String(r.description || ""),
    received: r2(Number(r.amount || 0)),
    total: r2(Number(r.total_amount || r.amount || 0)),
    currency: String(r.currency || "USD"),
    status: String(r.status || ""),
    paidAt: r.paid_at_s ? String(r.paid_at_s) : null,
    leadSource: isEnquirySource(r.lead_source) ? String(r.lead_source) : null,
    leadId: r.lead_id ? Number(r.lead_id) : null,
    refunded: 0,
    invoiced: null,
  };
}

/** One payment, as recorded (read only), with what was refunded and invoiced against it */
export async function getPayment(table: unknown, id: unknown): Promise<PaymentRef | null> {
  if (!isPayTable(table) || !Number.isInteger(Number(id))) return null;
  const [rows] = await getPool()
    .query<RowDataPacket[]>(`SELECT ${PAY_COLS} FROM \`${table}\` WHERE id = ?`, [Number(id)])
    .catch(async () => getPool().query<RowDataPacket[]>(`SELECT ${PAY_COLS.replace("lead_source, lead_id", "NULL AS lead_source, NULL AS lead_id")} FROM \`${table}\` WHERE id = ?`, [Number(id)]));
  if (!rows[0]) return null;
  const p = toRef(table, rows[0]);
  await addUsage([p]);
  return p;
}

/* refunds and invoices already made for these payments */
async function addUsage(list: PaymentRef[]) {
  if (!list.length) return;
  const [ref] = await getPool()
    .query<RowDataPacket[]>("SELECT payment_table, payment_id, SUM(amount) AS s FROM crm_refunds WHERE status <> 'cancelled' GROUP BY payment_table, payment_id")
    .catch(() => [[] as RowDataPacket[]]);
  const [inv] = await getPool()
    .query<RowDataPacket[]>("SELECT payment_table, payment_id, GROUP_CONCAT(invoice_number) AS n FROM crm_invoices WHERE cancelled_at IS NULL AND payment_id IS NOT NULL GROUP BY payment_table, payment_id")
    .catch(() => [[] as RowDataPacket[]]);
  const rmap = new Map(ref.map((r) => [`${r.payment_table}:${r.payment_id}`, Number(r.s || 0)]));
  const imap = new Map(inv.map((r) => [`${r.payment_table}:${r.payment_id}`, String(r.n || "")]));
  for (const p of list) {
    p.refunded = r2(rmap.get(`${p.table}:${p.id}`) || 0);
    p.invoiced = imap.get(`${p.table}:${p.id}`) || null;
  }
}

/** Paid and part-paid payments (website checkout and payment links) to pick from, newest first */
export async function searchPayments(q: string, limit = 15): Promise<PaymentRef[]> {
  const like = `%${q.trim().slice(0, 80)}%`;
  const where = "status IN ('paid', 'partially_paid') AND (? = '%%' OR client_name LIKE ? OR client_email LIKE ? OR invoice_number LIKE ? OR company_name LIKE ? OR service LIKE ?)";
  const args = [like, like, like, like, like, like];
  const out: PaymentRef[] = [];
  for (const table of ["payment_links", "payments"] as PayTable[]) {
    const extra = table === "payments" ? " AND source IN ('website', 'online', 'manual')" : "";
    const [rows] = await getPool()
      .query<RowDataPacket[]>(`SELECT ${PAY_COLS} FROM \`${table}\` WHERE ${where}${extra} ORDER BY COALESCE(paid_at, created_at) DESC LIMIT ${limit}`, args)
      .catch(() => [[] as RowDataPacket[]]);
    out.push(...rows.map((r) => toRef(table, r)));
  }
  out.sort((a, b) => String(b.paidAt || "").localeCompare(String(a.paidAt || "")));
  const top = out.slice(0, limit);
  await addUsage(top);
  return top;
}

/** A line in the payment's own history (the payment record itself is not changed) */
async function paymentNote(p: PaymentRef, by: Actor, action: string, textLine: string) {
  await logActivity({ entity: p.table === "payment_links" ? "payment_link" : "payment", id: p.id, action, text: textLine, actor: actorOf(by) }).catch(() => {});
}

/* ---------------------------------------------------------------- invoices */

export type InvoiceItem = { description: string; qty: number; rate: number };
export type Invoice = {
  id: number;
  number: string;
  paymentTable: PayTable | null;
  paymentId: number | null;
  orderNumber: string | null;
  leadSource: string | null;
  leadId: number | null;
  clientName: string;
  clientEmail: string | null;
  clientPhone: string | null;
  companyName: string | null;
  clientAddress: string | null;
  clientGstin: string | null;
  placeOfSupply: string | null;
  items: InvoiceItem[];
  sacCode: string | null;
  subtotal: number;
  gstType: "none" | "igst" | "cgst_sgst";
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  currency: string;
  amountPaid: number;
  balance: number;
  status: "paid" | "partially_paid" | "unpaid" | "cancelled";
  issueDate: string;
  dueDate: string | null;
  notes: string | null;
  emailedAt: string | null;
  cancelReason: string | null;
  createdByName: string | null;
  createdAt: string;
};

const parseItems = (raw: unknown): InvoiceItem[] => {
  try {
    const a = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(a) ? a.map((i) => ({ description: String(i.description || ""), qty: Number(i.qty) || 0, rate: Number(i.rate) || 0 })) : [];
  } catch {
    return [];
  }
};

/** GST on a taxable value */
export function gstFor(subtotal: number, type: string, rate: number) {
  const r = type === "none" ? 0 : Math.max(0, rate);
  const tax = r2((subtotal * r) / 100);
  if (type === "cgst_sgst") {
    const half = r2(tax / 2);
    return { cgst: half, sgst: r2(tax - half), igst: 0, total: r2(subtotal + tax) };
  }
  if (type === "igst") return { cgst: 0, sgst: 0, igst: tax, total: r2(subtotal + tax) };
  return { cgst: 0, sgst: 0, igst: 0, total: r2(subtotal) };
}

const INV_SELECT = `SELECT i.*, DATE_FORMAT(i.emailed_at, '%Y-%m-%dT%H:%i:%sZ') AS emailed_iso, u.name AS created_by_name,
       CASE WHEN i.payment_table = 'payment_links' THEN pl.amount WHEN i.payment_table = 'payments' THEN pm.amount ELSE NULL END AS pay_received,
       CASE WHEN i.payment_table = 'payment_links' THEN pl.status WHEN i.payment_table = 'payments' THEN pm.status ELSE NULL END AS pay_status
  FROM crm_invoices i
  LEFT JOIN crm_users u ON u.id = i.created_by
  LEFT JOIN payment_links pl ON i.payment_table = 'payment_links' AND pl.id = i.payment_id
  LEFT JOIN payments pm ON i.payment_table = 'payments' AND pm.id = i.payment_id`;

function toInvoice(r: RowDataPacket): Invoice {
  const total = r2(Number(r.total || 0));
  // a linked payment: what the client has paid is read live from the payment
  const linkedPaid = r.pay_received !== null && r.pay_received !== undefined && ["paid", "partially_paid"].includes(String(r.pay_status));
  const paid = r2(linkedPaid ? Math.min(Number(r.pay_received || 0), total || Number(r.pay_received || 0)) : Number(r.amount_paid || 0));
  const status: Invoice["status"] = r.cancelled_at ? "cancelled" : paid >= total - 0.005 && total > 0 ? "paid" : paid > 0 ? "partially_paid" : "unpaid";
  return {
    id: Number(r.id),
    number: String(r.invoice_number || `#${r.id}`),
    paymentTable: isPayTable(r.payment_table) ? r.payment_table : null,
    paymentId: r.payment_id ? Number(r.payment_id) : null,
    orderNumber: (r.order_number as string) || null,
    leadSource: (r.lead_source as string) || null,
    leadId: r.lead_id ? Number(r.lead_id) : null,
    clientName: String(r.client_name || ""),
    clientEmail: (r.client_email as string) || null,
    clientPhone: (r.client_phone as string) || null,
    companyName: (r.company_name as string) || null,
    clientAddress: (r.client_address as string) || null,
    clientGstin: (r.client_gstin as string) || null,
    placeOfSupply: (r.place_of_supply as string) || null,
    items: parseItems(r.items),
    sacCode: (r.sac_code as string) || null,
    subtotal: r2(Number(r.subtotal || 0)),
    gstType: (["none", "igst", "cgst_sgst"].includes(String(r.gst_type)) ? r.gst_type : "none") as Invoice["gstType"],
    gstRate: Number(r.gst_rate || 0),
    cgst: r2(Number(r.cgst || 0)),
    sgst: r2(Number(r.sgst || 0)),
    igst: r2(Number(r.igst || 0)),
    total,
    currency: String(r.currency || "USD"),
    amountPaid: paid,
    balance: status === "cancelled" ? 0 : r2(Math.max(0, total - paid)),
    status,
    issueDate: r.issue_date ? toDateOnly(r.issue_date) : "",
    dueDate: r.due_date ? toDateOnly(r.due_date) : null,
    notes: (r.notes as string) || null,
    emailedAt: r.emailed_iso ? String(r.emailed_iso) : null,
    cancelReason: (r.cancel_reason as string) || null,
    createdByName: (r.created_by_name as string) || null,
    createdAt: new Date(r.created_at as string).toISOString(),
  };
}

export async function getInvoice(id: number): Promise<Invoice | null> {
  const [rows] = await getPool()
    .query<RowDataPacket[]>(`${INV_SELECT} WHERE i.id = ?`, [id])
    .catch(() => [[] as RowDataPacket[]]);
  return rows[0] ? toInvoice(rows[0]) : null;
}

const PAGE = 25;
export async function listInvoices(f: { q?: string; status?: string; from?: string; to?: string; page?: number }) {
  const where: string[] = [];
  const args: string[] = [];
  if (f.from && DATE_RE.test(f.from)) {
    where.push("i.issue_date >= ?");
    args.push(f.from);
  }
  if (f.to && DATE_RE.test(f.to)) {
    where.push("i.issue_date <= ?");
    args.push(f.to);
  }
  if (f.status === "cancelled") where.push("i.cancelled_at IS NOT NULL");
  else if (f.status) where.push("i.cancelled_at IS NULL");
  const q = (f.q || "").trim().slice(0, 100);
  if (q) {
    const like = `%${q}%`;
    where.push("(i.invoice_number LIKE ? OR i.client_name LIKE ? OR i.client_email LIKE ? OR i.company_name LIKE ? OR i.order_number LIKE ? OR i.client_gstin LIKE ?)");
    args.push(like, like, like, like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows] = await getPool()
    .query<RowDataPacket[]>(`${INV_SELECT} ${w} ORDER BY i.issue_date DESC, i.id DESC LIMIT 2000`, args)
    .catch(() => [[] as RowDataPacket[]]);
  // paid / part-paid / unpaid depend on the live payment, so that filter is applied here
  let all = rows.map(toInvoice);
  if (f.status && f.status !== "cancelled") all = all.filter((i) => i.status === f.status);
  const page = Math.max(1, Math.floor(f.page || 1));
  const live = all.filter((i) => i.status !== "cancelled");
  return {
    items: all.slice((page - 1) * PAGE, page * PAGE),
    total: all.length,
    page,
    pages: Math.max(1, Math.ceil(all.length / PAGE)),
    pageSize: PAGE,
    sums: { invoiced: r2(live.reduce((a, i) => a + i.total, 0)), outstanding: r2(live.reduce((a, i) => a + i.balance, 0)), gst: r2(live.reduce((a, i) => a + i.cgst + i.sgst + i.igst, 0)) },
  };
}

export type InvoiceInput = {
  paymentTable: PayTable | null;
  paymentId: number | null;
  clientName: string;
  clientEmail: string | null;
  clientPhone: string | null;
  companyName: string | null;
  clientAddress: string | null;
  clientGstin: string | null;
  placeOfSupply: string | null;
  items: InvoiceItem[];
  sacCode: string | null;
  gstType: "none" | "igst" | "cgst_sgst";
  gstRate: number;
  currency: string;
  amountPaid: number;
  issueDate: string;
  dueDate: string | null;
  notes: string | null;
};

export function readInvoice(body: Record<string, unknown>): { ok: true; data: InvoiceInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const items = (Array.isArray(body.items) ? body.items : [])
    .map((i: Record<string, unknown>) => ({ description: text(i?.description, 500), qty: r2(Number(i?.qty)), rate: r2(Number(i?.rate)) }))
    .filter((i) => i.description || i.rate);
  if (!items.length) errors.items = "Add at least one line (description and amount).";
  if (items.some((i) => !i.description)) errors.items = "Every line needs a description.";
  if (items.some((i) => !(i.qty > 0) || !(i.rate >= 0))) errors.items = "Each line needs a quantity above 0 and an amount.";
  const clientName = text(body.clientName, 190);
  if (!clientName) errors.clientName = "Enter the client's name.";
  const email = text(body.clientEmail, 190).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.clientEmail = "Enter a valid email.";
  const issueDate = text(body.issueDate, 10);
  if (!DATE_RE.test(issueDate)) errors.issueDate = "Pick the invoice date.";
  const dueDate = text(body.dueDate, 10);
  if (dueDate && !DATE_RE.test(dueDate)) errors.dueDate = "Pick a valid due date.";
  const gstType = (["none", "igst", "cgst_sgst"].includes(String(body.gstType)) ? body.gstType : "none") as InvoiceInput["gstType"];
  const gstRate = r2(Number(body.gstRate));
  if (gstType !== "none" && !(gstRate > 0 && gstRate <= 100)) errors.gstRate = "Enter the GST rate (e.g. 18).";
  const gstin = text(body.clientGstin, 20).toUpperCase();
  if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) errors.clientGstin = "A GSTIN has 15 characters (e.g. 27ABCDE1234F1Z5).";
  if (Object.keys(errors).length) return { ok: false, errors };
  const paymentTable = isPayTable(body.paymentTable) ? body.paymentTable : null;
  const paymentId = paymentTable && Number(body.paymentId) > 0 ? Number(body.paymentId) : null;
  return {
    ok: true,
    data: {
      paymentTable: paymentId ? paymentTable : null,
      paymentId,
      clientName,
      clientEmail: email || null,
      clientPhone: text(body.clientPhone, 50) || null,
      companyName: text(body.companyName, 190) || null,
      clientAddress: text(body.clientAddress, 500) || null,
      clientGstin: gstin || null,
      placeOfSupply: text(body.placeOfSupply, 100) || null,
      items,
      sacCode: text(body.sacCode, 20) || null,
      gstType,
      gstRate: gstType === "none" ? 0 : gstRate,
      currency: /^[A-Z]{3}$/.test(text(body.currency, 3)) ? text(body.currency, 3) : "USD",
      amountPaid: Math.max(0, r2(Number(body.amountPaid) || 0)),
      issueDate,
      dueDate: dueDate || null,
      notes: text(body.notes, 2000) || null,
    },
  };
}

export async function createInvoice(d: InvoiceInput, by: Actor): Promise<{ ok: true; invoice: Invoice } | { ok: false; error: string }> {
  const pay = d.paymentId ? await getPayment(d.paymentTable, d.paymentId) : null;
  if (d.paymentId && !pay) return { ok: false, error: "That payment wasn't found." };
  if (pay?.invoiced) return { ok: false, error: `This payment already has invoice ${pay.invoiced}. Cancel it first to make a new one.` };
  const subtotal = r2(d.items.reduce((a, i) => a + i.qty * i.rate, 0));
  const g = gstFor(subtotal, d.gstType, d.gstRate);
  const settings = await getSettings();
  const [res] = await getPool().query(
    `INSERT INTO crm_invoices (payment_table, payment_id, order_number, lead_source, lead_id, client_name, client_email, client_phone, company_name, client_address, client_gstin,
       place_of_supply, items, sac_code, subtotal, gst_type, gst_rate, cgst, sgst, igst, total, currency, amount_paid, issue_date, due_date, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      pay ? pay.table : null,
      pay ? pay.id : null,
      pay ? pay.orderNumber : null,
      pay?.leadSource || null,
      pay?.leadId || null,
      d.clientName,
      d.clientEmail,
      d.clientPhone,
      d.companyName,
      d.clientAddress,
      d.clientGstin,
      d.placeOfSupply,
      JSON.stringify(d.items),
      d.sacCode || settings.sacCode || null,
      subtotal,
      d.gstType,
      d.gstRate,
      g.cgst,
      g.sgst,
      g.igst,
      g.total,
      pay ? pay.currency : d.currency,
      pay ? 0 : Math.min(d.amountPaid, g.total),
      d.issueDate,
      d.dueDate,
      d.notes,
      by.id,
    ]
  );
  const id = (res as { insertId: number }).insertId;
  const number = `${settings.invoicePrefix || "INV"}-${d.issueDate.slice(0, 4)}-${String(id).padStart(4, "0")}`;
  await getPool().query("UPDATE crm_invoices SET invoice_number = ? WHERE id = ?", [number, id]);
  const inv = await getInvoice(id);
  if (!inv) return { ok: false, error: "The invoice wasn't saved." };
  if (pay) await paymentNote(pay, by, "invoice", `Invoice ${number} generated (${money(inv.total, inv.currency)}${inv.gstType !== "none" ? `, GST ${money(inv.cgst + inv.sgst + inv.igst, inv.currency)}` : ""})`);
  await audit(by, "accounting", "invoice", id, `Invoice ${number} for ${inv.clientName}: ${money(inv.total, inv.currency)}`, { after: d });
  return { ok: true, invoice: inv };
}

export async function updateInvoice(before: Invoice, d: InvoiceInput, by: Actor) {
  const subtotal = r2(d.items.reduce((a, i) => a + i.qty * i.rate, 0));
  const g = gstFor(subtotal, d.gstType, d.gstRate);
  await getPool().query(
    `UPDATE crm_invoices SET client_name = ?, client_email = ?, client_phone = ?, company_name = ?, client_address = ?, client_gstin = ?, place_of_supply = ?, items = ?,
            sac_code = ?, subtotal = ?, gst_type = ?, gst_rate = ?, cgst = ?, sgst = ?, igst = ?, total = ?, currency = ?, amount_paid = ?, issue_date = ?, due_date = ?, notes = ?
      WHERE id = ? AND cancelled_at IS NULL`,
    [
      d.clientName,
      d.clientEmail,
      d.clientPhone,
      d.companyName,
      d.clientAddress,
      d.clientGstin,
      d.placeOfSupply,
      JSON.stringify(d.items),
      d.sacCode,
      subtotal,
      d.gstType,
      d.gstRate,
      g.cgst,
      g.sgst,
      g.igst,
      g.total,
      before.paymentId ? before.currency : d.currency,
      before.paymentId ? 0 : Math.min(d.amountPaid, g.total),
      d.issueDate,
      d.dueDate,
      d.notes,
      before.id,
    ]
  );
  const inv = await getInvoice(before.id);
  await audit(by, "accounting", "invoice", before.id, `Invoice ${before.number} changed: ${money(before.total, before.currency)} → ${money(inv?.total || 0, inv?.currency)}`, { before, after: d });
  return inv;
}

/** Cancelled invoices keep their number (GST needs every number accounted for) */
export async function cancelInvoice(inv: Invoice, reason: string, by: Actor) {
  await getPool().query("UPDATE crm_invoices SET cancelled_at = UTC_TIMESTAMP(), cancelled_by = ?, cancel_reason = ? WHERE id = ? AND cancelled_at IS NULL", [by.id, reason || null, inv.id]);
  if (inv.paymentTable && inv.paymentId) {
    const pay = await getPayment(inv.paymentTable, inv.paymentId);
    if (pay) await paymentNote(pay, by, "invoice", `Invoice ${inv.number} cancelled${reason ? ` (${reason})` : ""}`);
  }
  await audit(by, "accounting", "invoice", inv.id, `Invoice ${inv.number} cancelled${reason ? `: ${reason}` : ""}`);
}

export async function markEmailed(id: number) {
  await getPool().query("UPDATE crm_invoices SET emailed_at = UTC_TIMESTAMP() WHERE id = ?", [id]).catch(() => {});
}

/* ---------------------------------------------------------------- refunds */

export type Refund = {
  id: number;
  number: string;
  paymentTable: PayTable;
  paymentId: number;
  orderNumber: string | null;
  invoiceNumber: string | null;
  clientName: string;
  clientEmail: string | null;
  amount: number;
  currency: string;
  refundDate: string;
  method: string;
  reference: string | null;
  reason: string | null;
  status: "pending" | "processed" | "cancelled";
  createdByName: string | null;
  createdAt: string;
};
export const REFUND_METHODS = ["PayPal", "Bank transfer", "Card reversal", "Other"];

function toRefund(r: RowDataPacket): Refund {
  return {
    id: Number(r.id),
    number: String(r.refund_number || `RF-${r.id}`),
    paymentTable: r.payment_table as PayTable,
    paymentId: Number(r.payment_id),
    orderNumber: (r.order_number as string) || null,
    invoiceNumber: (r.inv_number as string) || null,
    clientName: String(r.client_name || ""),
    clientEmail: (r.client_email as string) || null,
    amount: r2(Number(r.amount || 0)),
    currency: String(r.currency || "USD"),
    refundDate: r.refund_date ? toDateOnly(r.refund_date) : "",
    method: String(r.method || "PayPal"),
    reference: (r.reference as string) || null,
    reason: (r.reason as string) || null,
    status: (["pending", "processed", "cancelled"].includes(String(r.status)) ? r.status : "processed") as Refund["status"],
    createdByName: (r.created_by_name as string) || null,
    createdAt: new Date(r.created_at as string).toISOString(),
  };
}

const REF_SELECT = `SELECT f.*, u.name AS created_by_name, i.invoice_number AS inv_number FROM crm_refunds f
  LEFT JOIN crm_users u ON u.id = f.created_by LEFT JOIN crm_invoices i ON i.id = f.invoice_id`;

export async function getRefund(id: number) {
  const [rows] = await getPool()
    .query<RowDataPacket[]>(`${REF_SELECT} WHERE f.id = ?`, [id])
    .catch(() => [[] as RowDataPacket[]]);
  return rows[0] ? toRefund(rows[0]) : null;
}

export async function listRefunds(f: { q?: string; status?: string; from?: string; to?: string; page?: number }) {
  const where: string[] = [];
  const args: string[] = [];
  if (["pending", "processed", "cancelled"].includes(f.status || "")) {
    where.push("f.status = ?");
    args.push(f.status as string);
  }
  if (f.from && DATE_RE.test(f.from)) {
    where.push("f.refund_date >= ?");
    args.push(f.from);
  }
  if (f.to && DATE_RE.test(f.to)) {
    where.push("f.refund_date <= ?");
    args.push(f.to);
  }
  const q = (f.q || "").trim().slice(0, 100);
  if (q) {
    const like = `%${q}%`;
    where.push("(f.refund_number LIKE ? OR f.client_name LIKE ? OR f.client_email LIKE ? OR f.order_number LIKE ? OR f.reference LIKE ?)");
    args.push(like, like, like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const page = Math.max(1, Math.floor(f.page || 1));
  const [c] = await getPool()
    .query<RowDataPacket[]>(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN f.status = 'processed' THEN f.amount END), 0) AS done, COALESCE(SUM(CASE WHEN f.status = 'pending' THEN f.amount END), 0) AS waiting FROM crm_refunds f ${w}`, args)
    .catch(() => [[] as RowDataPacket[]]);
  const [rows] = await getPool()
    .query<RowDataPacket[]>(`${REF_SELECT} ${w} ORDER BY f.refund_date DESC, f.id DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, args)
    .catch(() => [[] as RowDataPacket[]]);
  const total = Number(c[0]?.n || 0);
  return { items: rows.map(toRefund), total, page, pages: Math.max(1, Math.ceil(total / PAGE)), pageSize: PAGE, sums: { processed: r2(Number(c[0]?.done || 0)), pending: r2(Number(c[0]?.waiting || 0)) } };
}

export async function createRefund(body: Record<string, unknown>, by: Actor): Promise<{ ok: true; refund: Refund } | { ok: false; error: string; errors?: Record<string, string> }> {
  const pay = await getPayment(body.paymentTable, body.paymentId);
  if (!pay) return { ok: false, error: "Pick the payment being refunded." };
  if (!["paid", "partially_paid"].includes(pay.status)) return { ok: false, error: "Only a paid (or part-paid) payment can be refunded." };
  const errors: Record<string, string> = {};
  const amount = r2(Number(body.amount));
  const left = r2(pay.received - pay.refunded);
  if (!(amount > 0)) errors.amount = "Enter the amount refunded.";
  else if (amount > left + 0.005) errors.amount = `At most ${money(left, pay.currency)} is left to refund on this payment.`;
  const refundDate = text(body.refundDate, 10);
  if (!DATE_RE.test(refundDate)) errors.refundDate = "Pick the refund date.";
  const status = ["pending", "processed"].includes(String(body.status)) ? String(body.status) : "processed";
  if (Object.keys(errors).length) return { ok: false, error: Object.values(errors)[0], errors };
  const [inv] = await getPool()
    .query<RowDataPacket[]>("SELECT id FROM crm_invoices WHERE payment_table = ? AND payment_id = ? AND cancelled_at IS NULL ORDER BY id DESC LIMIT 1", [pay.table, pay.id])
    .catch(() => [[] as RowDataPacket[]]);
  const method = REFUND_METHODS.includes(String(body.method)) ? String(body.method) : "PayPal";
  const [res] = await getPool().query(
    `INSERT INTO crm_refunds (payment_table, payment_id, order_number, invoice_id, client_name, client_email, amount, currency, refund_date, method, reference, reason, status, created_by, processed_by, processed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      pay.table,
      pay.id,
      pay.orderNumber,
      inv[0]?.id || null,
      pay.clientName,
      pay.clientEmail || null,
      amount,
      pay.currency,
      refundDate,
      method,
      text(body.reference, 190) || null,
      text(body.reason, 500) || null,
      status,
      by.id,
      status === "processed" ? by.id : null,
      status === "processed" ? new Date() : null,
    ]
  );
  const id = (res as { insertId: number }).insertId;
  const number = `RF-${refundDate.slice(0, 4)}-${String(id).padStart(4, "0")}`;
  await getPool().query("UPDATE crm_refunds SET refund_number = ? WHERE id = ?", [number, id]);
  await paymentNote(pay, by, "refund", `Refund ${number} of ${money(amount, pay.currency)} recorded (${status === "processed" ? "processed" : "pending"}, ${method})`);
  await audit(by, "accounting", "refund", id, `Refund ${number}: ${money(amount, pay.currency)} to ${pay.clientName} (${pay.orderNumber})`, { after: body });
  const refund = await getRefund(id);
  return refund ? { ok: true, refund } : { ok: false, error: "The refund wasn't saved." };
}

/** Pending → Processed, or cancelled (a refund recorded by mistake) */
export async function setRefundStatus(rf: Refund, status: "processed" | "cancelled", reference: string, by: Actor) {
  if (rf.status === status) return;
  await getPool().query(
    `UPDATE crm_refunds SET status = ?, reference = COALESCE(NULLIF(?, ''), reference)${status === "processed" ? ", processed_by = ?, processed_at = UTC_TIMESTAMP()" : ""} WHERE id = ?`,
    status === "processed" ? [status, reference, by.id, rf.id] : [status, reference, rf.id]
  );
  const pay = await getPayment(rf.paymentTable, rf.paymentId);
  if (pay) await paymentNote(pay, by, "refund", `Refund ${rf.number} ${status === "processed" ? "processed" : "cancelled"}`);
  await audit(by, "accounting", "refund", rf.id, `Refund ${rf.number} ${status}`);
}

/* ---------------------------------------------------------------- GST register and financial report */

export async function gstRegister(from: string, to: string) {
  const [rows] = await getPool()
    .query<RowDataPacket[]>(`${INV_SELECT} WHERE i.cancelled_at IS NULL AND i.issue_date >= ? AND i.issue_date <= ? ORDER BY i.issue_date, i.id`, [from, to])
    .catch(() => [[] as RowDataPacket[]]);
  const items = rows.map(toInvoice);
  const sum = (k: "subtotal" | "cgst" | "sgst" | "igst" | "total") => r2(items.reduce((a, i) => a + i[k], 0));
  return { items, totals: { taxable: sum("subtotal"), cgst: sum("cgst"), sgst: sum("sgst"), igst: sum("igst"), total: sum("total") } };
}

export type MonthRow = { key: string; label: string; collected: number; refunded: number; net: number; invoices: number; invoiced: number; gst: number };

/** The last `months` months: money in (payments), money back (processed refunds), invoices and GST (main currency) */
export async function financialReport(months = 12): Promise<MonthRow[]> {
  const now = new Date();
  const list: MonthRow[] = [];
  for (let k = months - 1; k >= 0; k--) {
    const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    list.push({ key, label: d.toLocaleDateString("en-US", { month: "short", year: "numeric" }), collected: 0, refunded: 0, net: 0, invoices: 0, invoiced: 0, gst: 0 });
  }
  const start = `${list[0].key}-01`;
  const set = `SELECT amount, status, paid_at, created_at FROM payments WHERE source IN ('website', 'online', 'manual')
               UNION ALL SELECT amount, status, paid_at, created_at FROM payment_links`;
  const run = async (sql: string, args: unknown[]) => {
    const [r] = await getPool().query<RowDataPacket[]>(sql, args).catch(() => [[] as RowDataPacket[]]);
    return r;
  };
  const coll = await run(
    `SELECT DATE_FORMAT(COALESCE(paid_at, created_at), '%Y-%m') AS m, SUM(amount) AS v FROM (${set}) p WHERE status IN ('paid', 'partially_paid') AND COALESCE(paid_at, created_at) >= ? GROUP BY m`,
    [start]
  );
  const refs = await run("SELECT DATE_FORMAT(refund_date, '%Y-%m') AS m, SUM(amount) AS v FROM crm_refunds WHERE status = 'processed' AND refund_date >= ? GROUP BY m", [start]);
  const invs = await run(
    "SELECT DATE_FORMAT(issue_date, '%Y-%m') AS m, COUNT(*) AS n, SUM(total) AS v, SUM(cgst + sgst + igst) AS g FROM crm_invoices WHERE cancelled_at IS NULL AND issue_date >= ? GROUP BY m",
    [start]
  );
  const by = (rows: RowDataPacket[]) => new Map(rows.map((r) => [String(r.m), r]));
  const c = by(coll);
  const f = by(refs);
  const i = by(invs);
  for (const m of list) {
    m.collected = r2(Number(c.get(m.key)?.v || 0));
    m.refunded = r2(Number(f.get(m.key)?.v || 0));
    m.net = r2(m.collected - m.refunded);
    m.invoices = Number(i.get(m.key)?.n || 0);
    m.invoiced = r2(Number(i.get(m.key)?.v || 0));
    m.gst = r2(Number(i.get(m.key)?.g || 0));
  }
  return list;
}

/** For the Accountant's dashboard */
export async function accountingTotals() {
  const [r] = await getPool()
    .query<RowDataPacket[]>(
      `SELECT (SELECT COUNT(*) FROM crm_invoices WHERE cancelled_at IS NULL) AS invoices,
              (SELECT COALESCE(SUM(amount), 0) FROM crm_refunds WHERE status = 'processed') AS refunded,
              (SELECT COUNT(*) FROM crm_refunds WHERE status = 'pending') AS refunds_pending,
              (SELECT COALESCE(SUM(cgst + sgst + igst), 0) FROM crm_invoices WHERE cancelled_at IS NULL AND DATE_FORMAT(issue_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')) AS gst_month`
    )
    .catch(() => [[] as RowDataPacket[]]);
  return { invoices: Number(r[0]?.invoices || 0), refunded: r2(Number(r[0]?.refunded || 0)), refundsPending: Number(r[0]?.refunds_pending || 0), gstMonth: r2(Number(r[0]?.gst_month || 0)) };
}

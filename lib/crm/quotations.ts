import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { SOURCES, toDateOnly } from "@/lib/crm/data";
import { SOURCE_LABEL, enquiryCode, isEnquirySource, type EnquirySource } from "@/lib/crm/leadOptions";
import { isSalesManager, isSalesRole, roleName, type CrmUser } from "@/lib/crm/auth";
import { actorOf, logActivity } from "@/lib/crm/activity";
import { audit } from "@/lib/crm/audit";
import { autoStepLead } from "@/lib/crm/leadStatus";
import { addAlerts, adminMembers, emailTeam, membersById, type TeamMember } from "@/lib/crm/alerts";

/*
 * Quotations (crm_quotations). The BDM shares a quotation with the client by
 * email (by hand, outside the CRM) and records it here: service, amount, date,
 * the email it went out in, remarks, and its status:
 *   Sent → Approved / Rejected / Revision Required
 * Side effects:
 *  - recorded (Sent): the lead moves to Proposal Sent (if it isn't further on)
 *  - Revision Required: the lead moves to Negotiation
 *  - Approved: the Sales Head, the Admins and the Super Admin (and the lead's
 *    BDE/BDM) get a CRM notification and an email, so a payment link can be made
 * Every change is in the lead's history and the audit log. A BDM sees the
 * quotations they made and those of the leads they work on; the Sales Head,
 * Admins and Viewers see all.
 */

export const QUOTE_STATUSES = ["sent", "approved", "rejected", "revision_required"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = {
  sent: "Sent",
  approved: "Approved",
  rejected: "Rejected",
  revision_required: "Revision Required",
};
export const isQuoteStatus = (v: unknown): v is QuoteStatus => typeof v === "string" && (QUOTE_STATUSES as readonly string[]).includes(v);

export type Quotation = {
  id: number;
  number: string;
  leadSource: string | null;
  leadId: number | null;
  leadCode: string | null;
  leadLabel: string | null;
  clientName: string;
  clientEmail: string | null;
  companyName: string | null;
  service: string;
  amount: number;
  currency: string;
  quotationDate: string;
  status: QuoteStatus;
  emailReference: string | null;
  remarks: string | null;
  statusAt: string | null;
  statusByName: string | null;
  createdByName: string | null;
  createdById: number | null;
  createdAt: string;
};

const PAGE_SIZE = 25;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

const toQuote = (r: Record<string, unknown>): Quotation => {
  const src = isEnquirySource(r.lead_source) ? (r.lead_source as EnquirySource) : null;
  const leadId = r.lead_id ? Number(r.lead_id) : null;
  return {
    id: Number(r.id),
    number: String(r.quote_number || `QT-${Number(r.id)}`),
    leadSource: src,
    leadId,
    leadCode: src && leadId ? enquiryCode(src, leadId) : null,
    leadLabel: src ? SOURCE_LABEL[src] : null,
    clientName: String(r.client_name ?? ""),
    clientEmail: (r.client_email as string) || null,
    companyName: (r.company_name as string) || null,
    service: String(r.service ?? ""),
    amount: Number(r.amount || 0),
    currency: String(r.currency || "USD"),
    quotationDate: r.quotation_date ? toDateOnly(r.quotation_date) : "",
    status: (isQuoteStatus(r.status) ? r.status : "sent") as QuoteStatus,
    emailReference: (r.email_reference as string) || null,
    remarks: (r.remarks as string) || null,
    statusAt: r.status_at_iso ? String(r.status_at_iso) : null,
    statusByName: (r.status_by_name as string) || null,
    createdByName: (r.created_by_name as string) || null,
    createdById: r.created_by ? Number(r.created_by) : null,
    createdAt: iso(r.created_at) || new Date().toISOString(),
  };
};

/* a BDM/BDE: the quotations they made, or of a lead they work on (as its assignee or its BDM) */
function ownScope(userId: number) {
  const parts = (Object.keys(SOURCES) as EnquirySource[]).map(
    (k) => `(q.lead_source = '${k}' AND EXISTS (SELECT 1 FROM \`${SOURCES[k].table}\` l WHERE l.id = q.lead_id AND (l.assigned_user_id = ? OR l.assigned_bdm_id = ?)))`
  );
  return {
    sql: `(q.created_by = ? OR ${parts.join(" OR ")})`,
    args: [userId, ...(Object.keys(SOURCES) as EnquirySource[]).flatMap(() => [userId, userId])],
  };
}

export type QuoteFilters = { q?: string; status?: string; from?: string; to?: string; leadSource?: string; leadId?: number; ownerId?: number; createdBy?: number; page?: number };

export async function listQuotations(f: QuoteFilters) {
  const where: string[] = ["q.deleted_at IS NULL"];
  const args: (string | number)[] = [];
  if (f.ownerId) {
    const o = ownScope(f.ownerId);
    where.push(o.sql);
    args.push(...o.args);
  }
  if (f.createdBy) {
    where.push("q.created_by = ?");
    args.push(f.createdBy);
  }
  if (f.leadSource && f.leadId) {
    where.push("q.lead_source = ? AND q.lead_id = ?");
    args.push(f.leadSource, f.leadId);
  }
  if (isQuoteStatus(f.status)) {
    where.push("q.status = ?");
    args.push(f.status);
  }
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) {
    where.push("q.quotation_date >= ?");
    args.push(f.from);
  }
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) {
    where.push("q.quotation_date <= ?");
    args.push(f.to);
  }
  const q = (f.q || "").trim().slice(0, 100);
  if (q) {
    const like = `%${q}%`;
    where.push("(q.client_name LIKE ? OR q.client_email LIKE ? OR q.company_name LIKE ? OR q.service LIKE ? OR q.quote_number LIKE ? OR q.email_reference LIKE ?)");
    args.push(like, like, like, like, like, like);
  }
  const page = Math.max(1, Math.floor(f.page || 1));
  const w = `WHERE ${where.join(" AND ")}`;
  try {
    const [countRows] = await getPool().query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n, COALESCE(SUM(q.amount), 0) AS total, COALESCE(SUM(CASE WHEN q.status = 'approved' THEN q.amount ELSE 0 END), 0) AS approved FROM crm_quotations q ${w}`,
      args
    );
    const total = Number(countRows[0]?.n || 0);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT q.*, DATE_FORMAT(q.status_at, '%Y-%m-%dT%H:%i:%sZ') AS status_at_iso, cu.name AS created_by_name, su.name AS status_by_name
         FROM crm_quotations q
         LEFT JOIN crm_users cu ON cu.id = q.created_by
         LEFT JOIN crm_users su ON su.id = q.status_by
         ${w}
        ORDER BY q.quotation_date DESC, q.id DESC
        LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`,
      args
    );
    return {
      items: rows.map(toQuote),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      pageSize: PAGE_SIZE,
      sums: { quoted: Number(countRows[0]?.total || 0), approved: Number(countRows[0]?.approved || 0) },
    };
  } catch (err) {
    console.error("[quotations] list failed:", err);
    return { items: [] as Quotation[], total: 0, page, pages: 1, pageSize: PAGE_SIZE, sums: { quoted: 0, approved: 0 } };
  }
}

export async function getQuotation(id: number): Promise<Quotation | null> {
  const [rows] = await getPool()
    .query<RowDataPacket[]>(
      `SELECT q.*, DATE_FORMAT(q.status_at, '%Y-%m-%dT%H:%i:%sZ') AS status_at_iso, cu.name AS created_by_name, su.name AS status_by_name FROM crm_quotations q
         LEFT JOIN crm_users cu ON cu.id = q.created_by LEFT JOIN crm_users su ON su.id = q.status_by
        WHERE q.id = ? AND q.deleted_at IS NULL`,
      [id]
    )
    .catch(() => [[] as RowDataPacket[]]);
  return rows[0] ? toQuote(rows[0]) : null;
}

/** Whether this user may see (and, with edit rights, change) this quotation */
export async function canSeeQuotation(user: Pick<CrmUser, "id" | "role">, q: Quotation) {
  if (!isSalesRole(user)) return true;
  if (q.createdById === user.id) return true;
  if (!q.leadSource || !q.leadId || !isEnquirySource(q.leadSource)) return false;
  const [rows] = await getPool()
    .query<RowDataPacket[]>(`SELECT assigned_user_id, assigned_bdm_id FROM \`${SOURCES[q.leadSource].table}\` WHERE id = ?`, [q.leadId])
    .catch(() => [[] as RowDataPacket[]]);
  const r = rows[0];
  return Boolean(r && (Number(r.assigned_user_id) === user.id || Number(r.assigned_bdm_id) === user.id));
}

export type QuoteInput = {
  leadSource: EnquirySource | null;
  leadId: number | null;
  clientName: string;
  clientEmail: string | null;
  companyName: string | null;
  service: string;
  amount: number;
  currency: string;
  quotationDate: string;
  status: QuoteStatus;
  emailReference: string | null;
  remarks: string | null;
};

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Reads and checks the form; returns the fields or the field errors */
export function readQuote(body: Record<string, unknown>): { ok: true; data: QuoteInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const leadSource = isEnquirySource(body.leadSource) ? (body.leadSource as EnquirySource) : null;
  const leadId = leadSource && Number.isInteger(Number(body.leadId)) && Number(body.leadId) > 0 ? Number(body.leadId) : null;
  const clientName = text(body.clientName, 190);
  const service = text(body.service, 255);
  const amount = Math.round(Number(body.amount) * 100) / 100;
  const quotationDate = text(body.quotationDate, 10);
  const currency = /^[A-Z]{3}$/.test(text(body.currency, 3)) ? text(body.currency, 3) : "USD";
  if (!clientName) errors.clientName = "Enter the client's name.";
  if (!service) errors.service = "Enter the service being offered.";
  if (!Number.isFinite(amount) || amount <= 0) errors.amount = "Enter the quotation amount.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(quotationDate)) errors.quotationDate = "Pick the date it was shared.";
  const email = text(body.clientEmail, 190).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.clientEmail = "Enter a valid email.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      leadSource: leadId ? leadSource : null,
      leadId,
      clientName,
      clientEmail: email || null,
      companyName: text(body.companyName, 190) || null,
      service,
      amount,
      currency,
      quotationDate,
      status: isQuoteStatus(body.status) ? body.status : "sent",
      emailReference: text(body.emailReference, 500) || null,
      remarks: text(body.remarks, 5000) || null,
    },
  };
}

const money = (n: number, cur = "USD") => (cur === "USD" ? "$" : `${cur} `) + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The lead's own history: one line about the quotation */
async function leadLine(q: Pick<Quotation, "leadSource" | "leadId">, user: Pick<CrmUser, "id" | "name" | "role">, text: string, field: string | null = null, oldValue: string | null = null, newValue: string | null = null) {
  if (!q.leadSource || !q.leadId) return;
  await logActivity({ entity: "lead", source: q.leadSource, id: q.leadId, action: "quotation", field, oldValue, newValue, text, actor: actorOf(user) });
}

/** The people told about an approved quotation: Sales Head(s), Admins, Super Admin, and the lead's BDE/BDM */
async function approvalTeam(q: Quotation): Promise<TeamMember[]> {
  const list = await adminMembers();
  if (q.leadSource && q.leadId && isEnquirySource(q.leadSource)) {
    const [rows] = await getPool()
      .query<RowDataPacket[]>(`SELECT assigned_user_id, assigned_bdm_id FROM \`${SOURCES[q.leadSource].table}\` WHERE id = ?`, [q.leadId])
      .catch(() => [[] as RowDataPacket[]]);
    const r = rows[0];
    if (r) list.push(...(await membersById([Number(r.assigned_user_id || 0), Number(r.assigned_bdm_id || 0)])));
  }
  const seen = new Set<number>();
  return list.filter((m) => !seen.has(m.id) && seen.add(m.id));
}

async function announceStatus(q: Quotation, by: Pick<CrmUser, "id" | "name" | "role">) {
  if (q.status !== "approved" && q.status !== "rejected" && q.status !== "revision_required") return;
  const team = (await approvalTeam(q)).filter((m) => m.id !== by.id);
  if (!team.length) return;
  const href = q.leadSource && q.leadId ? `/crm/quotations?q=${encodeURIComponent(q.number)}` : "/crm/quotations";
  const label = QUOTE_STATUS_LABEL[q.status];
  await addAlerts(
    team.map((t) => t.id),
    {
      kind: q.status === "approved" ? "quotation_approved" : "quotation_status",
      title: `Quotation ${label.toLowerCase()}: ${q.clientName}`,
      sub: `${q.number} · ${money(q.amount, q.currency)} · ${q.service} · by ${by.name}`,
      href,
    }
  );
  // the email goes out for approvals (time to make the payment link); the other outcomes are a CRM notification
  if (q.status !== "approved") return;
  await emailTeam(team, {
    subject: `Quotation Approved: ${q.clientName} (${q.number}) | Quickupp CRM`,
    tag: "QUOTATION APPROVED",
    color: "#16a34a",
    heading: `${q.clientName} approved the quotation`,
    intro: `${by.name} (${roleName(by.role)}) marked this quotation Approved. The next step is the payment link (Payments → Generate Payment Link).`,
    rows: [
      ["Quotation", q.number],
      ["Client", q.clientName],
      ["Company", q.companyName || ""],
      ["Email", q.clientEmail || ""],
      ["Service", q.service],
      ["Amount", money(q.amount, q.currency)],
      ["Quotation date", q.quotationDate],
      ["Lead", q.leadCode || ""],
      ["Email reference", q.emailReference || ""],
      ["Remarks", q.remarks || ""],
    ],
    cta: { label: "Open the quotation", href },
  });
}

export async function createQuotation(d: QuoteInput, user: Pick<CrmUser, "id" | "name" | "role">): Promise<Quotation | null> {
  const [res] = await getPool().query(
    `INSERT INTO crm_quotations (lead_source, lead_id, client_name, client_email, company_name, service, amount, currency, quotation_date, status, email_reference, remarks, status_at, status_by, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), ?, ?)`,
    [d.leadSource, d.leadId, d.clientName, d.clientEmail, d.companyName, d.service, d.amount, d.currency, d.quotationDate, d.status, d.emailReference, d.remarks, user.id, user.id]
  );
  const id = (res as { insertId: number }).insertId;
  const number = `QT-${d.quotationDate.slice(0, 4)}-${String(id).padStart(6, "0")}`;
  await getPool().query("UPDATE crm_quotations SET quote_number = ? WHERE id = ?", [number, id]);
  const q = await getQuotation(id);
  if (!q) return null;
  await leadLine(q, user, `Quotation ${number} recorded: ${q.service}, ${money(q.amount, q.currency)} (${QUOTE_STATUS_LABEL[q.status]})`, "quotation", null, QUOTE_STATUS_LABEL[q.status]);
  await audit(user, "quotation", "quotation", id, `${number} ${q.clientName}: ${q.service}, ${money(q.amount, q.currency)}, ${QUOTE_STATUS_LABEL[q.status]}`, { after: d });
  await afterStatus(q, user, null);
  return q;
}

/* the lead's status, and the notices, after a quotation's status is set */
async function afterStatus(q: Quotation, user: Pick<CrmUser, "id" | "name" | "role">, was: QuoteStatus | null) {
  if (was === q.status) return;
  const actor = actorOf(user);
  if (q.status === "sent" || q.status === "approved") await autoStepLead(q.leadSource, q.leadId, "proposal_sent", actor, `quotation ${q.number} ${q.status === "sent" ? "sent" : "approved"}`);
  if (q.status === "revision_required") await autoStepLead(q.leadSource, q.leadId, "negotiation", actor, `quotation ${q.number} needs a revision`);
  if (was !== null || q.status !== "sent") await announceStatus(q, user);
}

const FIELDS: [keyof QuoteInput, string][] = [
  ["clientName", "Client"],
  ["clientEmail", "Client email"],
  ["companyName", "Company"],
  ["service", "Service"],
  ["amount", "Amount"],
  ["currency", "Currency"],
  ["quotationDate", "Quotation date"],
  ["emailReference", "Email reference"],
  ["remarks", "Remarks"],
];

export async function updateQuotation(before: Quotation, d: QuoteInput, user: Pick<CrmUser, "id" | "name" | "role">): Promise<Quotation | null> {
  const statusChanged = before.status !== d.status;
  await getPool().query(
    `UPDATE crm_quotations SET client_name = ?, client_email = ?, company_name = ?, service = ?, amount = ?, currency = ?, quotation_date = ?, status = ?,
            email_reference = ?, remarks = ?${statusChanged ? ", status_at = UTC_TIMESTAMP(), status_by = ?" : ""}
      WHERE id = ?`,
    [d.clientName, d.clientEmail, d.companyName, d.service, d.amount, d.currency, d.quotationDate, d.status, d.emailReference, d.remarks, ...(statusChanged ? [user.id] : []), before.id]
  );
  const after = await getQuotation(before.id);
  if (!after) return null;
  const was: Record<string, unknown> = { ...before };
  const changes = FIELDS.filter(([k]) => String(was[k] ?? "") !== String((d as Record<string, unknown>)[k] ?? "")).map(([, label]) => label);
  if (statusChanged) {
    await leadLine(after, user, `Quotation ${after.number} status changed from ${QUOTE_STATUS_LABEL[before.status]} to ${QUOTE_STATUS_LABEL[after.status]}`, "quotationStatus", QUOTE_STATUS_LABEL[before.status], QUOTE_STATUS_LABEL[after.status]);
  }
  if (changes.length) await leadLine(after, user, `Quotation ${after.number} updated: ${changes.join(", ")}`);
  if (statusChanged || changes.length) {
    await audit(user, "quotation", "quotation", before.id, `${after.number}: ${[statusChanged ? `status ${QUOTE_STATUS_LABEL[before.status]} → ${QUOTE_STATUS_LABEL[after.status]}` : "", changes.join(", ")].filter(Boolean).join("; ")}`, {
      before,
      after: d,
    });
  }
  await afterStatus(after, user, before.status);
  return after;
}

/** An Admin's delete (kept in the table, hidden); recorded in the lead's history and the audit log */
export async function deleteQuotation(q: Quotation, user: Pick<CrmUser, "id" | "name" | "role">, reason = "") {
  await getPool().query("UPDATE crm_quotations SET deleted_at = UTC_TIMESTAMP(), deleted_by = ? WHERE id = ? AND deleted_at IS NULL", [user.id, q.id]);
  await leadLine(q, user, `Quotation ${q.number} deleted${reason ? ` (${reason})` : ""}`);
  await audit(user, "soft_delete", "quotation", q.id, `${q.number} ${q.clientName}${reason ? `: ${reason}` : ""}`, { before: q });
}

/** Who may change quotations: the Sales Head and Admins (any), a BDM (their own) */
export const canWorkQuotes = (u: { role: string }) => isSalesManager(u) || u.role === "bdm";

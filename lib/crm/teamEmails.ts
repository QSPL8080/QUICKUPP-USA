import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { payLinkUrl } from "@/lib/siteUrl";
import { SOURCE_LABEL, enquiryCode, isEnquirySource } from "@/lib/crm/leadOptions";
import { leadAssigneeId } from "@/lib/crm/leadAccess";
import { addAlerts, emailTeam, membersById, type AlertKind, type TeamMember } from "@/lib/crm/alerts";
import { roleName } from "@/lib/crm/roles";

/*
 * Team emails for payments, sent the same way as the "enquiry assigned" emails
 * (emailTeam: one email per person, the CRM's email style, a retry, never throws).
 * Everyone who gets an email also gets the CRM notification in the bell.
 *
 * Who hears about it is read from the database each time (nothing is hardcoded):
 *  - the Super Admin, every active Admin and every active Accountant
 *  - the BDM/BDE the lead is assigned to, when the payment belongs to a lead
 * The person who did the action is never emailed about their own action.
 * Viewers, SEO and HR never get these emails.
 */

type Actor = { id: number; name: string; role: string };
type PayTable = "payment_links" | "payments";

/** The Super Admin, the Admins and the Accountants (active accounts only) */
export async function financeMembers(): Promise<TeamMember[]> {
  const [rows] = await getPool()
    .query<RowDataPacket[]>(
      "SELECT id, name, email, role FROM crm_users WHERE role IN ('super_admin', 'admin', 'accountant') AND is_active = 1 AND deleted_at IS NULL"
    )
    .catch(() => [[] as RowDataPacket[]]);
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name), email: String(r.email || ""), role: String(r.role) }));
}

/** The BDM/BDE a lead is assigned to (null when nobody, or the lead is unknown) */
async function leadOwner(source: unknown, id: unknown): Promise<TeamMember | null> {
  const leadId = Number(id);
  if (!isEnquirySource(source) || !Number.isInteger(leadId) || leadId < 1) return null;
  const ownerId = await leadAssigneeId(source, leadId).catch(() => null);
  if (!ownerId) return null;
  const [m] = await membersById([ownerId]);
  return m || null;
}

/** One list without repeats, leaving out the given account */
const uniqueExcept = (list: (TeamMember | null | undefined)[], skipId?: number | null) => {
  const seen = new Set<number>();
  const out: TeamMember[] = [];
  for (const m of list) {
    if (!m || m.id === skipId || seen.has(m.id)) continue;
    seen.add(m.id);
    out.push(m);
  }
  return out;
};

const money = (v: unknown, cur = "USD") => {
  const n = Number(v || 0);
  const formatted = n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return cur === "USD" ? `$${formatted}` : `${cur} ${formatted}`;
};
const istNow = () => new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";

/** Reads a payment record; the older "payments" table may not have lead_id, so it is read in a second step */
async function readPayment(table: PayTable, id: number) {
  const [rows] = await getPool()
    .query<RowDataPacket[]>(
      `SELECT client_name, client_email, client_phone, company_name, service, category, amount, total_amount, remaining_amount,
              payment_type, currency, invoice_number, token, lead_source FROM \`${table}\` WHERE id = ?`,
      [id]
    )
    .catch(() => [[] as RowDataPacket[]]);
  const r = rows[0];
  if (!r) return null;
  const [lead] = await getPool()
    .query<RowDataPacket[]>(`SELECT lead_id FROM \`${table}\` WHERE id = ?`, [id])
    .catch(() => [[] as RowDataPacket[]]);
  return { ...r, lead_id: lead[0]?.lead_id ? Number(lead[0].lead_id) : null } as RowDataPacket & { lead_id: number | null };
}

/**
 * A payment link was made in the CRM: the finance team and the lead's BDM/BDE
 * get the link by email (so any of them can send it on to the client). Never throws.
 */
export async function notifyPaymentLinkCreated(table: PayTable, id: number, by: Actor) {
  try {
    const r = await readPayment(table, id);
    if (!r) return;
    const cur = String(r.currency || "USD");
    const order = String(r.invoice_number || `#${id}`);
    const owner = await leadOwner(r.lead_source, r.lead_id);
    const to = uniqueExcept([...(await financeMembers()), owner], by.id);
    if (!to.length) return;
    const client = String(r.client_name || "Client");
    const code = r.lead_id && isEnquirySource(r.lead_source) ? enquiryCode(r.lead_source, r.lead_id) : "";
    const href = `/crm/payments?q=${encodeURIComponent(order)}`;
    const partial = String(r.payment_type) === "partial";

    await addAlerts(
      to.map((m) => m.id),
      { kind: "payment_link_created", title: `Payment link created: ${client}`, sub: `${order} · ${money(r.total_amount, cur)} · by ${by.name}`, href }
    );
    await emailTeam(to, {
      subject: `Payment Link Created: ${client} (${order}) | Quickupp CRM`,
      tag: "PAYMENT LINK CREATED",
      color: "#0ea5e9",
      heading: `A payment link was created for ${client}`,
      intro: `${by.name} (${roleName(by.role)}) created this payment link in the CRM. Share the link below with the client by email or WhatsApp.`,
      rows: [
        ["Order", order],
        ["Client", client],
        ["Company", String(r.company_name || "")],
        ["Email", String(r.client_email || "")],
        ["Phone", String(r.client_phone || "")],
        ["Service", String(r.service || "")],
        ["Category / Scope", String(r.category || "")],
        ["Total amount", money(r.total_amount, cur)],
        ["Payment", partial ? "Partial payment (deposit first, balance later)" : "Full payment"],
        ["Lead", code ? `${code}${isEnquirySource(r.lead_source) ? ` · ${SOURCE_LABEL[r.lead_source]}` : ""}` : ""],
        ["Payment link", r.token ? payLinkUrl(String(r.token)) : ""],
        ["Link valid for", "24 hours"],
        ["Created by", `${by.name} (${roleName(by.role)})`],
        ["Created on", istNow()],
      ],
      cta: { label: "Open in Payments", href },
    });
  } catch (err) {
    console.error("[team emails] payment link email failed:", err);
  }
}

/**
 * A verified payment came in: the finance team and the lead's BDM/BDE get an
 * email (the finance team's CRM notification is added by notifyPaymentReceived;
 * the BDM/BDE gets theirs here). Never throws.
 */
export async function emailPaymentReceived(
  table: PayTable,
  id: number,
  kind: "deposit" | "full" | "balance",
  alert: { kind: AlertKind; title: string; sub: string; href: string }
) {
  try {
    const r = await readPayment(table, id);
    if (!r) return;
    const cur = String(r.currency || "USD");
    const order = String(r.invoice_number || `#${id}`);
    const owner = await leadOwner(r.lead_source, r.lead_id);
    const finance = await financeMembers();
    if (owner && !finance.some((f) => f.id === owner.id)) await addAlerts([owner.id], alert);
    const to = uniqueExcept([...finance, owner]);
    if (!to.length) return;
    const client = String(r.client_name || "Client");
    const code = r.lead_id && isEnquirySource(r.lead_source) ? enquiryCode(r.lead_source, r.lead_id) : "";
    const label = kind === "balance" ? "Balance paid" : kind === "deposit" ? "Deposit received" : "Payment received";

    await emailTeam(to, {
      subject: `${label}: ${client} (${order}) | Quickupp CRM`,
      tag: label.toUpperCase(),
      color: "#16a34a",
      heading: `${label} from ${client}`,
      intro:
        kind === "deposit"
          ? "The client paid the deposit through PayPal. The balance is still due."
          : "The client paid through PayPal. The payment is recorded in the CRM automatically.",
      rows: [
        ["Order", order],
        ["Client", client],
        ["Company", String(r.company_name || "")],
        ["Email", String(r.client_email || "")],
        ["Service", String(r.service || "")],
        ["Received", kind === "deposit" ? money(r.amount, cur) : money(r.total_amount || r.amount, cur)],
        ["Total amount", money(r.total_amount || r.amount, cur)],
        ["Still due", kind === "deposit" ? money(r.remaining_amount, cur) : "Nothing, fully paid"],
        ["Lead", code],
        ["Paid on", istNow()],
      ],
      cta: { label: "Open in Payments", href: alert.href },
    });
  } catch (err) {
    console.error("[team emails] payment received email failed:", err);
  }
}

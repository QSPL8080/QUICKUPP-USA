import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { enquiryCode, isEnquirySource } from "@/lib/crm/leadOptions";
import { dayEnd, dayStart } from "@/lib/crm/crmTime";

/*
 * The Super Admin's Audit Log page reads two records the CRM only ever adds to:
 *  - "actions": crm_audit_log (deletes, restores, assignments, quotations,
 *    permission changes, BDM availability, documents, what Viewers open)
 *  - "activity": crm_activity (every change to every lead, payment and payment
 *    link, with who made it and when)
 * Filters: team member, what, dates, text.
 */

export type LogRow = { id: string; at: string; who: string; role: string; action: string; what: string; detail: string; href: string | null };
export type LogFilters = { kind: "actions" | "activity"; userId?: number; action?: string; from?: string; to?: string; q?: string; tz: string; page?: number };

const PAGE_SIZE = 50;

export const AUDIT_ACTIONS: [string, string][] = [
  ["soft_delete", "Deleted (to the Bin)"],
  ["hard_delete", "Removed for good"],
  ["restore", "Restored"],
  ["assign_lead", "Lead assigned"],
  ["assign_meeting", "Meeting assigned"],
  ["meeting_outcome", "Meeting outcome"],
  ["client_converted", "Became a client"],
  ["quotation", "Quotation"],
  ["permission_change", "Permissions changed"],
  ["bdm_availability", "BDM availability"],
  ["document_upload", "Document uploaded"],
  ["document_download", "Document downloaded"],
  ["document_delete", "Document deleted"],
  ["view", "Viewer opened"],
];
export const ACTIVITY_ACTIONS: [string, string][] = [
  ["created", "Created"],
  ["status", "Status changed"],
  ["assigned", "Assigned"],
  ["reassigned", "Reassigned"],
  ["bdm", "BDM changed"],
  ["updated", "Details changed"],
  ["quotation", "Quotation"],
  ["meeting_note", "Meeting notes"],
  ["payment", "Payment"],
  ["payment_link", "Payment link"],
];
const LABEL = new Map([...AUDIT_ACTIONS, ...ACTIVITY_ACTIONS]);

export async function listLog(f: LogFilters) {
  const where: string[] = [];
  const args: (string | number | Date)[] = [];
  const page = Math.max(1, Math.floor(f.page || 1));
  const activity = f.kind === "activity";
  const userCol = activity ? "actor_id" : "actor_user_id";
  if (f.userId) {
    where.push(`${userCol} = ?`);
    args.push(f.userId);
  }
  if (f.action) {
    where.push("action = ?");
    args.push(f.action);
  }
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) {
    where.push("created_at >= ?");
    args.push(dayStart(f.from, f.tz));
  }
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) {
    where.push("created_at < ?");
    args.push(dayEnd(f.to, f.tz));
  }
  const q = (f.q || "").trim().slice(0, 100);
  if (q) {
    const like = `%${q}%`;
    if (activity) {
      where.push("(message LIKE ? OR actor_name LIKE ?)");
      args.push(like, like);
    } else {
      where.push("(detail LIKE ? OR actor_name LIKE ? OR entity_id LIKE ?)");
      args.push(like, like, like);
    }
  }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const table = activity ? "crm_activity" : "crm_audit_log";
  try {
    const [c] = await getPool().query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM ${table} ${w}`, args);
    const total = Number(c[0]?.n || 0);
    const [rows] = await getPool().query<RowDataPacket[]>(`SELECT * FROM ${table} ${w} ORDER BY id DESC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`, args);
    const items: LogRow[] = rows.map((r) =>
      activity
        ? {
            id: `a${r.id}`,
            at: new Date(r.created_at as string).toISOString(),
            who: String(r.actor_name || (r.actor_type === "website" ? "Website" : r.actor_type === "gateway" ? "PayPal" : "System")),
            role: String(r.actor_role || (r.actor_type !== "user" ? r.actor_type : "")),
            action: LABEL.get(String(r.action)) || String(r.action),
            what:
              r.entity_type === "lead" && isEnquirySource(r.entity_source)
                ? enquiryCode(r.entity_source, Number(r.entity_id))
                : `${String(r.entity_type).replace("_", " ")} #${r.entity_id}`,
            detail: String(r.message || ""),
            href:
              r.entity_type === "lead" && isEnquirySource(r.entity_source)
                ? `/crm/enquiries?open=${encodeURIComponent(`${r.entity_source}:${r.entity_id}`)}`
                : r.entity_type === "payment" || r.entity_type === "payment_link"
                  ? "/crm/payments"
                  : null,
          }
        : {
            id: `l${r.id}`,
            at: new Date(r.created_at as string).toISOString(),
            who: String(r.actor_name || "System"),
            role: String(r.actor_role || ""),
            action: LABEL.get(String(r.action)) || String(r.action),
            what: `${String(r.entity_type).replace("_", " ")}${r.entity_id ? ` ${r.entity_id}` : ""}`,
            detail: String(r.detail || ""),
            href: null,
          }
    );
    return { items, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), pageSize: PAGE_SIZE };
  } catch (err) {
    console.error("[audit] log list failed:", err);
    return { items: [] as LogRow[], total: 0, page, pages: 1, pageSize: PAGE_SIZE };
  }
}

import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { SOURCES } from "@/lib/crm/data";
import { SOURCE_LABEL, enquiryCode, type EnquirySource } from "@/lib/crm/leadOptions";
import { adminMembers, emailTeam } from "@/lib/crm/alerts";
import { findDuplicates } from "@/lib/crm/duplicates";
import { LEADS_NOTIFICATION_EMAIL } from "@/lib/mailer";

/*
 * A new lead from a website form: info@ already gets the full lead email from
 * the form itself, so here the Sales Head and the Admins get a short email
 * saying a lead is waiting to be assigned (with a duplicate warning when the
 * same email or phone is already a lead). The bell already lists new leads for
 * them, so there is no extra CRM notification. Never throws.
 */
export async function emailNewWebsiteLead(source: EnquirySource, id: number, formName: string, sourcePage?: string | null) {
  try {
    const skip = LEADS_NOTIFICATION_EMAIL.trim().toLowerCase();
    const team = (await adminMembers()).filter((m) => m.email.trim().toLowerCase() !== skip);
    if (!team.length) return;
    const [rows] = await getPool().query<RowDataPacket[]>(`SELECT * FROM \`${SOURCES[source].table}\` WHERE id = ?`, [id]);
    const r = rows[0];
    if (!r) return;
    const code = enquiryCode(source, id);
    const name = String(r.full_name || r.email || "a visitor");
    const dups = await findDuplicates(r.email, r.phone, { source, id }, 3).catch(() => []);
    const service = [r.service, r.category, r.project_type].map((v) => String(v || "").trim()).filter(Boolean).join(" · ");
    const href = `/crm/enquiries?open=${encodeURIComponent(`${source}:${id}`)}`;
    await emailTeam(team, {
      subject: `New website lead: ${name} (${code}) | Quickupp CRM`,
      tag: "NEW LEAD",
      color: "#4f46e5",
      heading: `New lead from the ${formName}`,
      intro: dups.length
        ? `Possible duplicate of ${dups.map((d) => d.code).join(", ")} (same email or phone). Check it, then assign the lead to a BDE.`
        : "Assign it to a BDE in the CRM so it is contacted quickly.",
      rows: [
        ["Lead", `${code} · ${SOURCE_LABEL[source]}`],
        ["Name", String(r.full_name || "")],
        ["Company", String(r.company_name || "")],
        ["Email", String(r.email || "")],
        ["Phone", String(r.phone || "")],
        ["Country", String(r.country || "")],
        ["Service", service],
        ["Page", String(sourcePage || r.source_page || "")],
      ],
      cta: { label: "Open the lead", href },
    });
  } catch (err) {
    console.error("[leads] new-lead team email failed:", err);
  }
}

import "server-only";
import { getPool } from "@/lib/db";
import { SOURCES } from "@/lib/crm/data";
import { AUTO_STEP, ENQUIRY_STATUS_LABEL, isEnquirySource, type EnquiryStatus } from "@/lib/crm/leadOptions";
import { logActivity, type Actor } from "@/lib/crm/activity";

/*
 * The steps a lead's status takes by itself (lib/crm/leadOptions AUTO_STEP):
 * assigned → Assigned, a meeting booked → Meeting Scheduled, the meeting
 * marked Completed → Meeting Completed, a quotation sent → Proposal Sent.
 * A lead only moves forward this way, and never out of Won, Lost, Not
 * Interested or On Hold. The change is written to the lead's history with who
 * (or what) caused it. Never throws.
 */
export async function autoStepLead(source: unknown, id: unknown, target: EnquiryStatus, actor: Actor, why: string): Promise<boolean> {
  const leadId = Number(id);
  if (!isEnquirySource(source) || !Number.isInteger(leadId) || leadId < 1) return false;
  const table = SOURCES[source].table;
  try {
    const [rows] = await getPool().query(`SELECT status FROM \`${table}\` WHERE id = ?`, [leadId]);
    const current = String((rows as { status: string }[])[0]?.status || "");
    if (!current) return false;
    const next = AUTO_STEP(current, target);
    if (!next) return false;
    // only if nobody changed it in the meantime
    const [res] = await getPool().query(`UPDATE \`${table}\` SET status = ? WHERE id = ? AND status = ?`, [next, leadId, current]);
    if (!Number((res as { affectedRows?: number }).affectedRows || 0)) return false;
    const from = ENQUIRY_STATUS_LABEL[current as EnquiryStatus] || current;
    const to = ENQUIRY_STATUS_LABEL[next];
    await logActivity({
      entity: "lead",
      source,
      id: leadId,
      action: "status",
      field: "status",
      oldValue: from,
      newValue: to,
      text: `Lead status changed from ${from} to ${to} (${why})`,
      actor,
    });
    return true;
  } catch (err) {
    console.error("[leads] automatic status step failed:", err);
    return false;
  }
}

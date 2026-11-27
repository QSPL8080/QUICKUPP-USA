import { getPool } from "@/lib/db";
import { getUserFor, leadPermsFor } from "@/lib/crm/auth";
import { canOpenLead, setLeadBdm } from "@/lib/crm/leadAccess";
import { SOURCES, isEnquirySource } from "@/lib/crm/data";
import { readJson } from "@/lib/enquiry";
import { actorOf } from "@/lib/crm/activity";
import { leadSnapshot, logLeadChanges } from "@/lib/crm/leadActivity";
import { membersById } from "@/lib/crm/alerts";

/*
 * PATCH { source, id, campaignName?, adName?, remarks?, nextFollowUp?, assignedBdmId? }
 * → the sales details of a lead (Sales details card in the lead):
 *  - campaign name, ad name, remarks, next follow-up date: whoever may edit the
 *    lead (Admins, the Sales Head, its BDM/BDE)
 *  - the BDM handling it: whoever assigns leads (Admins, the Sales Head)
 * Only the fields sent change; every change is in the lead's history.
 */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) || null : null);

export async function PATCH(request: Request) {
  const user = await getUserFor("leads");
  if (!user) return Response.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  const perms = leadPermsFor(user);
  if (!perms.edit) return Response.json({ ok: false, error: "Your role can't change leads." }, { status: 403 });
  const body = await readJson(request);
  const id = Number(body?.id);
  if (!body || !isEnquirySource(body.source) || !Number.isInteger(id) || id < 1) return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
  const source = body.source;
  if (!(await canOpenLead(user, source, id))) return Response.json({ ok: false, error: "This lead isn't assigned to you." }, { status: 404 });

  const sets: string[] = [];
  const args: (string | null)[] = [];
  const errors: Record<string, string> = {};
  if (body.campaignName !== undefined) {
    sets.push("campaign_name = ?");
    args.push(text(body.campaignName, 190));
  }
  if (body.adName !== undefined) {
    sets.push("ad_name = ?");
    args.push(text(body.adName, 190));
  }
  if (body.remarks !== undefined) {
    sets.push("remarks = ?");
    args.push(text(body.remarks, 5000));
  }
  if (body.nextFollowUp !== undefined) {
    const v = typeof body.nextFollowUp === "string" ? body.nextFollowUp.trim() : "";
    if (v && !DATE_RE.test(v)) errors.nextFollowUp = "Pick a valid date.";
    sets.push("next_follow_up = ?");
    args.push(v || null);
  }
  let bdm: number | null | undefined;
  if (body.assignedBdmId !== undefined) {
    if (!perms.assign) return Response.json({ ok: false, error: "Only an Admin or the Sales Head chooses the BDM." }, { status: 403 });
    if (body.assignedBdmId) {
      const [m] = await membersById([Number(body.assignedBdmId)]);
      if (!m || m.role !== "bdm") errors.assignedBdmId = "Choose an active BDM.";
      else bdm = m.id;
    } else bdm = null;
  }
  if (Object.keys(errors).length) return Response.json({ ok: false, errors, error: Object.values(errors)[0] }, { status: 400 });
  if (!sets.length && bdm === undefined) return Response.json({ ok: false, error: "Nothing to change." }, { status: 400 });

  const before = await leadSnapshot(source, id);
  if (!before) return Response.json({ ok: false, error: "This lead was deleted." }, { status: 404 });
  if (sets.length) {
    try {
      await getPool().query(`UPDATE \`${SOURCES[source].table}\` SET ${sets.join(", ")} WHERE id = ?`, [...args, id]);
    } catch (err) {
      console.error("[enquiries] sales details not saved:", err);
      return Response.json({ ok: false, error: "Couldn't save. The database may still be updating: please try again in a minute." }, { status: 500 });
    }
    const after = await leadSnapshot(source, id);
    if (after) await logLeadChanges(source, id, before, after, actorOf(user));
  }
  if (bdm !== undefined) await setLeadBdm(source, id, bdm, user, "chosen on the lead");
  return Response.json({ ok: true });
}

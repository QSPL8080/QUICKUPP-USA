import { getUserFor, meetingPermsFor } from "@/lib/crm/auth";
import { readJson } from "@/lib/enquiry";
import { bdmAvailability, setBdmAvailable } from "@/lib/crm/bdmAvailability";
import { audit } from "@/lib/crm/audit";

export const dynamic = "force-dynamic";

/*
 * GET                         → every BDM: Available / Busy / Away, upcoming meetings
 * POST { bdmId, available }   → mark a BDM away or available again (the Sales Head and Admins)
 */
export async function GET() {
  const user = await getUserFor("meetings");
  if (!user) return Response.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  if (!meetingPermsFor(user).assign && user.role !== "viewer") return Response.json({ ok: false, error: "Not available for your role." }, { status: 403 });
  return Response.json({ ok: true, bdms: await bdmAvailability() });
}

export async function POST(request: Request) {
  const user = await getUserFor("meetings");
  if (!user) return Response.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  if (!meetingPermsFor(user).assign) return Response.json({ ok: false, error: "Only the Sales Head or an Admin sets BDM availability." }, { status: 403 });
  const body = await readJson(request);
  const bdmId = Number(body?.bdmId);
  if (!body || !Number.isInteger(bdmId) || bdmId < 1 || typeof body.available !== "boolean") return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
  try {
    if (!(await setBdmAvailable(bdmId, body.available))) return Response.json({ ok: false, error: "That BDM wasn't found." }, { status: 404 });
  } catch {
    return Response.json({ ok: false, error: "Couldn't save. The database may still be updating: please try again in a minute." }, { status: 500 });
  }
  await audit(user, "bdm_availability", "user", bdmId, body.available ? "BDM marked available" : "BDM marked away");
  return Response.json({ ok: true, bdms: await bdmAvailability() });
}

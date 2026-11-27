import { actionAllowed, getUserFor } from "@/lib/crm/auth";
import { readJson } from "@/lib/enquiry";
import { saveSettings } from "@/lib/crm/accounting";

export const dynamic = "force-dynamic";

/* POST { companyName, companyGstin, defaultGstType, defaultGstRate, … } → the invoice and GST settings */
export async function POST(request: Request) {
  const user = await getUserFor("accounting");
  if (!user) return Response.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  if (!actionAllowed(user, "accounting", "edit")) return Response.json({ ok: false, error: "Your role can't change the accounting settings." }, { status: 403 });
  const body = await readJson(request);
  if (!body) return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
  try {
    return Response.json({ ok: true, settings: await saveSettings(body, user) });
  } catch (err) {
    console.error("[accounting] settings not saved:", err);
    return Response.json({ ok: false, error: "Couldn't save. The database may still be updating: please try again in a minute." }, { status: 500 });
  }
}

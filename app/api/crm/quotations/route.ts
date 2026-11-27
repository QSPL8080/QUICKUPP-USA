import { getUserFor, isAdminLike, isSalesRole, actionAllowed } from "@/lib/crm/auth";
import { readJson } from "@/lib/enquiry";
import { canOpenLead } from "@/lib/crm/leadAccess";
import { isEnquirySource } from "@/lib/crm/leadOptions";
import { canSeeQuotation, canWorkQuotes, createQuotation, deleteQuotation, getQuotation, listQuotations, readQuote, updateQuotation } from "@/lib/crm/quotations";

/*
 * Quotations
 *   GET    ?leadSource=&leadId=          → the quotations of one lead
 *   POST   { ...fields }                 → record a quotation (Sales Head, Admins, a BDM on their leads)
 *   PATCH  { id, ...fields, status }     → change it, or its status (Sent / Approved / Rejected / Revision Required)
 *   DELETE { id, reason? }               → delete (Admins and the Super Admin)
 */

const unauthorized = () => Response.json({ ok: false, error: "Please sign in again." }, { status: 401 });
const refused = (error: string) => Response.json({ ok: false, error }, { status: 403 });
const invalid = () => Response.json({ ok: false, error: "Invalid request." }, { status: 400 });

export async function GET(request: Request) {
  const user = await getUserFor("quotations");
  if (!user) return unauthorized();
  const url = new URL(request.url);
  const leadSource = url.searchParams.get("leadSource");
  const leadId = Number(url.searchParams.get("leadId"));
  if (!isEnquirySource(leadSource) || !Number.isInteger(leadId) || leadId < 1) return invalid();
  if (!(await canOpenLead(user, leadSource, leadId))) return Response.json({ ok: false, error: "This lead isn't assigned to you." }, { status: 404 });
  const data = await listQuotations({ leadSource, leadId });
  return Response.json({ ok: true, items: data.items, canEdit: canWorkQuotes(user) && actionAllowed(user, "quotations", "edit") });
}

export async function POST(request: Request) {
  const user = await getUserFor("quotations");
  if (!user) return unauthorized();
  if (!canWorkQuotes(user) || !actionAllowed(user, "quotations", "add")) return refused("Your role can't record quotations.");
  const body = await readJson(request);
  if (!body) return invalid();
  const r = readQuote(body);
  if (!r.ok) return Response.json({ ok: false, errors: r.errors, error: Object.values(r.errors)[0] }, { status: 400 });
  if (r.data.leadSource && r.data.leadId && isSalesRole(user) && !(await canOpenLead(user, r.data.leadSource, r.data.leadId))) {
    return Response.json({ ok: false, error: "This lead isn't assigned to you." }, { status: 404 });
  }
  try {
    const q = await createQuotation(r.data, user);
    return Response.json({ ok: true, quotation: q });
  } catch (err) {
    console.error("[quotations] create failed:", err);
    return Response.json({ ok: false, error: "Couldn't save the quotation. The database may still be updating: please try again in a minute." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await getUserFor("quotations");
  if (!user) return unauthorized();
  if (!canWorkQuotes(user) || !actionAllowed(user, "quotations", "edit")) return refused("Your role can't change quotations.");
  const body = await readJson(request);
  const id = Number(body?.id);
  if (!body || !Number.isInteger(id) || id < 1) return invalid();
  const before = await getQuotation(id);
  if (!before) return Response.json({ ok: false, error: "This quotation was deleted." }, { status: 404 });
  if (!(await canSeeQuotation(user, before))) return Response.json({ ok: false, error: "This quotation isn't yours." }, { status: 404 });
  // a status-only change keeps every other field as it is; the lead link never changes
  const merged = { ...before, ...body, leadSource: before.leadSource, leadId: before.leadId };
  const r = readQuote(merged);
  if (!r.ok) return Response.json({ ok: false, errors: r.errors, error: Object.values(r.errors)[0] }, { status: 400 });
  try {
    const q = await updateQuotation(before, r.data, user);
    return Response.json({ ok: true, quotation: q });
  } catch (err) {
    console.error("[quotations] update failed:", err);
    return Response.json({ ok: false, error: "Couldn't save the quotation. Please try again." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await getUserFor("quotations");
  if (!user) return unauthorized();
  if (!isAdminLike(user) || !actionAllowed(user, "quotations", "delete")) return refused("Only an Admin can delete quotations.");
  const body = await readJson(request);
  const id = Number(body?.id);
  if (!body || !Number.isInteger(id) || id < 1) return invalid();
  const q = await getQuotation(id);
  if (!q) return Response.json({ ok: false, error: "Already deleted." }, { status: 404 });
  await deleteQuotation(q, user, typeof body.reason === "string" ? body.reason.trim().slice(0, 200) : "");
  return Response.json({ ok: true });
}

import { actionAllowed, getUserFor } from "@/lib/crm/auth";
import { readJson } from "@/lib/enquiry";
import { cancelInvoice, createInvoice, getInvoice, readInvoice, updateInvoice } from "@/lib/crm/accounting";

export const dynamic = "force-dynamic";

/*
 * Invoices (the Accountant, Admins and the Super Admin)
 *   POST  { ...fields, paymentTable?, paymentId? }   → generate an invoice (for a payment, or on its own)
 *   PATCH { id, ...fields }                           → change it
 *   PATCH { id, cancel: true, reason? }               → cancel it (it keeps its number)
 * The payment an invoice is for is only read, never changed.
 */
const unauthorized = () => Response.json({ ok: false, error: "Please sign in again." }, { status: 401 });

export async function POST(request: Request) {
  const user = await getUserFor("accounting");
  if (!user) return unauthorized();
  if (!actionAllowed(user, "accounting", "add")) return Response.json({ ok: false, error: "Your role can't make invoices." }, { status: 403 });
  const body = await readJson(request);
  if (!body) return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
  const r = readInvoice(body);
  if (!r.ok) return Response.json({ ok: false, errors: r.errors, error: Object.values(r.errors)[0] }, { status: 400 });
  try {
    const res = await createInvoice(r.data, user);
    if (!res.ok) return Response.json(res, { status: 409 });
    return Response.json({ ok: true, invoice: res.invoice });
  } catch (err) {
    console.error("[accounting] invoice not saved:", err);
    return Response.json({ ok: false, error: "Couldn't save the invoice. The database may still be updating: please try again in a minute." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await getUserFor("accounting");
  if (!user) return unauthorized();
  if (!actionAllowed(user, "accounting", "edit")) return Response.json({ ok: false, error: "Your role can't change invoices." }, { status: 403 });
  const body = await readJson(request);
  const id = Number(body?.id);
  if (!body || !Number.isInteger(id) || id < 1) return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
  const inv = await getInvoice(id);
  if (!inv) return Response.json({ ok: false, error: "Invoice not found." }, { status: 404 });
  if (inv.status === "cancelled") return Response.json({ ok: false, error: "This invoice is cancelled." }, { status: 409 });
  if (body.cancel === true) {
    await cancelInvoice(inv, typeof body.reason === "string" ? body.reason.trim().slice(0, 250) : "", user);
    return Response.json({ ok: true });
  }
  const r = readInvoice({ ...body, paymentTable: inv.paymentTable, paymentId: inv.paymentId });
  if (!r.ok) return Response.json({ ok: false, errors: r.errors, error: Object.values(r.errors)[0] }, { status: 400 });
  const next = await updateInvoice(inv, r.data, user);
  return Response.json({ ok: true, invoice: next });
}

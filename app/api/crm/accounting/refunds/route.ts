import { actionAllowed, getUserFor } from "@/lib/crm/auth";
import { readJson } from "@/lib/enquiry";
import { createRefund, getRefund, setRefundStatus } from "@/lib/crm/accounting";

export const dynamic = "force-dynamic";

/*
 * Refunds (the Accountant, Admins and the Super Admin). The money itself is
 * given back in PayPal (or by bank); this records it. The payment record and
 * the PayPal flow are not changed.
 *   POST  { paymentTable, paymentId, amount, refundDate, method, reference, reason, status }
 *   PATCH { id, status: "processed" | "cancelled", reference? }
 */
export async function POST(request: Request) {
  const user = await getUserFor("accounting");
  if (!user) return Response.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  if (!actionAllowed(user, "accounting", "add")) return Response.json({ ok: false, error: "Your role can't record refunds." }, { status: 403 });
  const body = await readJson(request);
  if (!body) return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
  try {
    const res = await createRefund(body, user);
    return Response.json(res, { status: res.ok ? 200 : 400 });
  } catch (err) {
    console.error("[accounting] refund not saved:", err);
    return Response.json({ ok: false, error: "Couldn't save the refund. The database may still be updating: please try again in a minute." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await getUserFor("accounting");
  if (!user) return Response.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  if (!actionAllowed(user, "accounting", "edit")) return Response.json({ ok: false, error: "Your role can't change refunds." }, { status: 403 });
  const body = await readJson(request);
  const id = Number(body?.id);
  if (!body || !Number.isInteger(id) || id < 1 || (body.status !== "processed" && body.status !== "cancelled")) return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
  const rf = await getRefund(id);
  if (!rf) return Response.json({ ok: false, error: "Refund not found." }, { status: 404 });
  if (rf.status === "cancelled") return Response.json({ ok: false, error: "This refund is cancelled." }, { status: 409 });
  await setRefundStatus(rf, body.status, typeof body.reference === "string" ? body.reference.trim().slice(0, 190) : "", user);
  return Response.json({ ok: true });
}

import { getUserFor } from "@/lib/crm/auth";
import { getPayment, searchPayments } from "@/lib/crm/accounting";

export const dynamic = "force-dynamic";

/*
 * GET ?q=            → paid / part-paid payments to invoice or refund (read only)
 * GET ?table=&id=    → one payment, with what was already refunded and invoiced
 */
export async function GET(request: Request) {
  const user = await getUserFor("accounting");
  if (!user) return Response.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  const url = new URL(request.url);
  if (url.searchParams.get("id")) {
    const p = await getPayment(url.searchParams.get("table"), Number(url.searchParams.get("id")));
    return p ? Response.json({ ok: true, payment: p }) : Response.json({ ok: false, error: "Payment not found." }, { status: 404 });
  }
  return Response.json({ ok: true, payments: await searchPayments(url.searchParams.get("q") || "") });
}

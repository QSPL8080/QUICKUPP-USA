import { actionAllowed, getUserFor } from "@/lib/crm/auth";
import { readJson } from "@/lib/enquiry";
import { getInvoice, getSettings, markEmailed, money } from "@/lib/crm/accounting";
import { generateInvoicePdf } from "@/lib/invoicePdf";
import { EMAIL_LOGO_SRC, escapeHtml, sendMailDetailed } from "@/lib/mailer";
import { audit } from "@/lib/crm/audit";

export const dynamic = "force-dynamic";

/* POST { to? } → email the invoice PDF to the client (or to the address given) */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getUserFor("accounting");
  if (!user) return Response.json({ ok: false, error: "Please sign in again." }, { status: 401 });
  if (!actionAllowed(user, "accounting", "edit")) return Response.json({ ok: false, error: "Your role can't send invoices." }, { status: 403 });
  const id = Number((await context.params).id);
  const inv = Number.isInteger(id) && id > 0 ? await getInvoice(id) : null;
  if (!inv) return Response.json({ ok: false, error: "Invoice not found." }, { status: 404 });
  if (inv.status === "cancelled") return Response.json({ ok: false, error: "A cancelled invoice can't be sent." }, { status: 409 });
  const body = (await readJson(request)) || {};
  const to = String(body.to || inv.clientEmail || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) return Response.json({ ok: false, error: "Add the client's email to the invoice first." }, { status: 400 });
  const s = await getSettings();
  const pdf = await generateInvoicePdf(inv, s);
  const first = (inv.clientName || "").split(" ")[0] || "there";
  const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px 12px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a">
  <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden">
    <div style="background:#0b0f17;padding:20px 26px;text-align:center"><img src="${EMAIL_LOGO_SRC}" alt="Quickupp Softech" width="160" style="display:block;margin:0 auto;max-width:160px;height:auto"/></div>
    <div style="padding:24px 26px">
      <p style="margin:0 0 12px;font-size:15px">Hi ${escapeHtml(first)},</p>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155">Please find attached invoice <strong>${escapeHtml(inv.number)}</strong> from ${escapeHtml(s.companyName)}.</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px">
        <tr><td style="padding:8px 0;color:#64748b">Invoice</td><td style="padding:8px 0;font-weight:600;text-align:right">${escapeHtml(inv.number)}</td></tr>
        <tr><td style="padding:8px 0;color:#64748b">Total</td><td style="padding:8px 0;font-weight:600;text-align:right">${escapeHtml(money(inv.total, inv.currency))}</td></tr>
        <tr><td style="padding:8px 0;color:#64748b">Paid</td><td style="padding:8px 0;font-weight:600;text-align:right">${escapeHtml(money(inv.amountPaid, inv.currency))}</td></tr>
        <tr><td style="padding:8px 0;color:#64748b">Balance due</td><td style="padding:8px 0;font-weight:700;text-align:right">${escapeHtml(money(inv.balance, inv.currency))}</td></tr>
      </table>
      <p style="margin:18px 0 0;font-size:13px;color:#64748b">Questions? Just reply to this email.</p>
    </div>
  </div></body></html>`;
  const sent = await sendMailDetailed({
    channel: "info",
    to,
    subject: `Invoice ${inv.number} from ${s.companyName}`,
    html,
    text: `Hi ${first},\n\nPlease find attached invoice ${inv.number} from ${s.companyName}.\nTotal: ${money(inv.total, inv.currency)}\nPaid: ${money(inv.amountPaid, inv.currency)}\nBalance due: ${money(inv.balance, inv.currency)}\n\nQuestions? Just reply to this email.`,
    replyTo: s.companyEmail || undefined,
    attachments: [{ filename: `${inv.number}.pdf`, content: pdf, contentType: "application/pdf" }],
  });
  if (!sent.ok) return Response.json({ ok: false, error: `The email wasn't sent: ${sent.error}` }, { status: 502 });
  await markEmailed(inv.id);
  await audit(user, "accounting", "invoice", inv.id, `Invoice ${inv.number} emailed to ${to}`);
  return Response.json({ ok: true });
}

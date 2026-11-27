import { getUserFor } from "@/lib/crm/auth";
import { getInvoice, getSettings } from "@/lib/crm/accounting";
import { generateInvoicePdf } from "@/lib/invoicePdf";

export const dynamic = "force-dynamic";

/* GET → the invoice as a PDF (Viewers can't download: see proxy.ts) */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getUserFor("accounting");
  if (!user) return new Response("Please sign in again.", { status: 401 });
  const id = Number((await context.params).id);
  const inv = Number.isInteger(id) && id > 0 ? await getInvoice(id) : null;
  if (!inv) return new Response("Invoice not found.", { status: 404 });
  const pdf = await generateInvoicePdf(inv, await getSettings());
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${inv.number.replace(/[^\w.-]+/g, "_")}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}

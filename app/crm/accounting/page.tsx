import Link from "next/link";
import { actionAllowed, requireArea } from "@/lib/crm/auth";
import { auditViewerView } from "@/lib/crm/audit";
import { financialReport, getSettings, gstRegister, listInvoices, listRefunds, money } from "@/lib/crm/accounting";
import InvoicesView from "@/components/crm/InvoicesView";
import RefundsView from "@/components/crm/RefundsView";
import AccountingSettingsForm from "@/components/crm/AccountingSettingsForm";
import { Kpi } from "@/components/crm/PerfTables";
import { PageHead, Pager } from "@/components/crm/ListTools";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tab?: string; q?: string; status?: string; from?: string; to?: string; page?: string }> };
const TABS = [
  ["invoices", "Invoices"],
  ["refunds", "Refunds"],
  ["gst", "GST Register"],
  ["report", "Financial Report"],
  ["settings", "Settings"],
] as const;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/*
 * Accounting (the Accountant, Admins and the Super Admin; Viewers look):
 * invoices with GST, refunds, the GST register and a monthly financial
 * report. Payments are only read here: nothing changes the payments, the
 * payment links or the PayPal checkout.
 */
export default async function AccountingPage({ searchParams }: Props) {
  const user = await requireArea("accounting");
  await auditViewerView(user, "accounting");
  const sp = await searchParams;
  const tab = TABS.some(([k]) => k === sp.tab) ? (sp.tab as string) : "invoices";
  const today = new Date().toISOString().slice(0, 10);
  const from = DATE_RE.test(sp.from || "") ? (sp.from as string) : "";
  const to = DATE_RE.test(sp.to || "") ? (sp.to as string) : "";
  const canAdd = actionAllowed(user, "accounting", "add");
  const canEdit = actionAllowed(user, "accounting", "edit");
  const settings = await getSettings();
  const href = (t: string) => `?tab=${t}`;

  const filters = (statusOptions: [string, string][], placeholder: string) => (
    <form className="crm-filters crm-filters-wrap" method="get">
      <input type="hidden" name="tab" value={tab} />
      <label className="crm-search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M21 21l-4.3-4.3" />
        </svg>
        <input className="crm-input" type="search" name="q" defaultValue={sp.q || ""} placeholder={placeholder} aria-label="Search" />
      </label>
      {statusOptions.length > 0 && (
        <select className="crm-input crm-select" name="status" defaultValue={sp.status || ""} aria-label="Status">
          <option value="">All statuses</option>
          {statusOptions.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      )}
      <span className="crm-date-range">
        <input className="crm-input" type="date" name="from" defaultValue={from} aria-label="From" />
        <span className="crm-muted">to</span>
        <input className="crm-input" type="date" name="to" defaultValue={to} aria-label="To" />
      </span>
      <button type="submit" className="crm-act crm-act-dark">
        Apply
      </button>
      {(sp.q || sp.status || from || to) && (
        <Link href={href(tab)} className="crm-act crm-act-ghost">
          Clear
        </Link>
      )}
    </form>
  );

  let body: React.ReactNode = null;
  if (tab === "invoices") {
    const data = await listInvoices({ q: sp.q, status: sp.status, from, to, page: Number(sp.page) || 1 });
    body = (
      <>
        <section className="crm-kpis crm-kpis-wrap">
          <Kpi label="Invoices" value={data.total} note={sp.q || sp.status || from || to ? "match the filters" : "in total"} />
          <Kpi label="Invoiced" value={money(data.sums.invoiced)} accent />
          <Kpi label="Outstanding" value={money(data.sums.outstanding)} note="still to be paid" />
          <Kpi label="GST charged" value={money(data.sums.gst)} />
        </section>
        {filters(
          [
            ["paid", "Paid"],
            ["partially_paid", "Part-paid"],
            ["unpaid", "Unpaid"],
            ["cancelled", "Cancelled"],
          ],
          "Search invoice no., client, company, order no. or GSTIN"
        )}
        <div className="crm-card crm-card-flush">
          <InvoicesView
            rows={data.items}
            canAdd={canAdd}
            canEdit={canEdit}
            defaults={{ gstType: settings.defaultGstType, gstRate: settings.defaultGstRate, sacCode: settings.sacCode }}
          />
          <Pager {...data} q={sp.q || ""} status={sp.status || ""} extra={{ tab, from, to }} />
        </div>
      </>
    );
  } else if (tab === "refunds") {
    const data = await listRefunds({ q: sp.q, status: sp.status, from, to, page: Number(sp.page) || 1 });
    body = (
      <>
        <section className="crm-kpis crm-kpis-wrap">
          <Kpi label="Refunds" value={data.total} />
          <Kpi label="Refunded (processed)" value={money(data.sums.processed)} accent />
          <Kpi label="Pending refunds" value={money(data.sums.pending)} note="to be sent back" />
        </section>
        {filters(
          [
            ["processed", "Processed"],
            ["pending", "Pending"],
            ["cancelled", "Cancelled"],
          ],
          "Search refund no., client, order no. or PayPal refund ID"
        )}
        <div className="crm-card crm-card-flush">
          <RefundsView rows={data.items} offset={(data.page - 1) * data.pageSize} canAdd={canAdd} canEdit={canEdit} />
          <Pager {...data} q={sp.q || ""} status={sp.status || ""} extra={{ tab, from, to }} />
        </div>
      </>
    );
  } else if (tab === "gst") {
    const a = from || `${today.slice(0, 8)}01`;
    const b = to || today;
    const g = await gstRegister(a, b);
    body = (
      <>
        <form className="crm-filters crm-filters-wrap" method="get">
          <input type="hidden" name="tab" value="gst" />
          <span className="crm-date-range">
            <input className="crm-input" type="date" name="from" defaultValue={a} aria-label="From" />
            <span className="crm-muted">to</span>
            <input className="crm-input" type="date" name="to" defaultValue={b} aria-label="To" />
          </span>
          <button type="submit" className="crm-act crm-act-dark">
            Apply
          </button>
          <a className="crm-act crm-act-ghost" href={`/api/crm/accounting/gst/export?from=${a}&to=${b}`}>
            Export CSV
          </a>
        </form>
        <section className="crm-kpis crm-kpis-wrap">
          <Kpi label="Taxable value" value={money(g.totals.taxable)} />
          <Kpi label="CGST" value={money(g.totals.cgst)} />
          <Kpi label="SGST" value={money(g.totals.sgst)} />
          <Kpi label="IGST" value={money(g.totals.igst)} />
          <Kpi label="Invoice total" value={money(g.totals.total)} accent />
        </section>
        <div className="crm-card crm-card-flush">
          {!g.items.length ? (
            <p className="crm-empty">No invoices in this period.</p>
          ) : (
            <div className="crm-table-scroll">
              <table className="crm-table crm-perf-table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Date</th>
                    <th>Client</th>
                    <th>GSTIN</th>
                    <th>Place of supply</th>
                    <th>Taxable</th>
                    <th>CGST</th>
                    <th>SGST</th>
                    <th>IGST</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {g.items.map((i) => (
                    <tr key={i.id}>
                      <td data-label="Invoice" className="crm-strong">
                        {i.number}
                      </td>
                      <td data-label="Date">{i.issueDate}</td>
                      <td data-label="Client">{i.companyName || i.clientName}</td>
                      <td data-label="GSTIN">{i.clientGstin || "—"}</td>
                      <td data-label="Place of supply">{i.placeOfSupply || (i.gstType === "none" ? "Outside India" : "—")}</td>
                      <td data-label="Taxable">{money(i.subtotal, i.currency)}</td>
                      <td data-label="CGST">{money(i.cgst, i.currency)}</td>
                      <td data-label="SGST">{money(i.sgst, i.currency)}</td>
                      <td data-label="IGST">{money(i.igst, i.currency)}</td>
                      <td data-label="Total">{money(i.total, i.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <p className="crm-muted" style={{ fontSize: 12.5, marginTop: 10 }}>
          Every invoice not cancelled, by invoice date. Export the CSV for your CA or the GST return. Amounts are in each invoice&apos;s own currency.
        </p>
      </>
    );
  } else if (tab === "report") {
    const rows = await financialReport(12);
    const sum = (k: "collected" | "refunded" | "net" | "invoiced" | "gst") => rows.reduce((a, r) => a + r[k], 0);
    body = (
      <>
        <section className="crm-kpis crm-kpis-wrap">
          <Kpi label="Collected (12 months)" value={money(sum("collected"))} accent />
          <Kpi label="Refunded" value={money(sum("refunded"))} />
          <Kpi label="Net collections" value={money(sum("net"))} />
          <Kpi label="Invoiced" value={money(sum("invoiced"))} />
          <Kpi label="GST charged" value={money(sum("gst"))} />
        </section>
        <div className="crm-card crm-card-flush">
          <div className="crm-table-scroll">
            <table className="crm-table crm-perf-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Collected</th>
                  <th>Refunded</th>
                  <th>Net</th>
                  <th>Invoices</th>
                  <th>Invoiced</th>
                  <th>GST</th>
                </tr>
              </thead>
              <tbody>
                {[...rows].reverse().map((r) => (
                  <tr key={r.key}>
                    <td data-label="Month" className="crm-strong">
                      {r.label}
                    </td>
                    <td data-label="Collected">{money(r.collected)}</td>
                    <td data-label="Refunded">{money(r.refunded)}</td>
                    <td data-label="Net" className="crm-strong">
                      {money(r.net)}
                    </td>
                    <td data-label="Invoices">{r.invoices}</td>
                    <td data-label="Invoiced">{money(r.invoiced)}</td>
                    <td data-label="GST">{money(r.gst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <p className="crm-muted" style={{ fontSize: 12.5, marginTop: 10 }}>
          Collected = money received through the website checkout, payment links and payments recorded by hand (by payment date). Refunded = processed refunds. Figures are in the main currency (USD).
        </p>
      </>
    );
  } else {
    body = <AccountingSettingsForm initial={settings} canEdit={canEdit} />;
  }

  return (
    <>
      <PageHead
        title="Accounting"
        sub="Invoices with GST, refunds, the GST register and the monthly financial report. Payments are only read here: the payments, payment links and PayPal checkout are not changed."
      />
      <div className="crm-payments-tabs" style={{ marginBottom: "1rem" }}>
        {TABS.map(([k, l]) => (
          <Link key={k} href={href(k)} className={`crm-payments-tab ${tab === k ? "is-active" : ""}`}>
            <span>{l}</span>
          </Link>
        ))}
      </div>
      {body}
    </>
  );
}

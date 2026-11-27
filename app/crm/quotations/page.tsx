import Link from "next/link";
import { actionAllowed, isAdminLike, isSalesRole, requireArea } from "@/lib/crm/auth";
import { QUOTE_STATUSES, QUOTE_STATUS_LABEL, canWorkQuotes, listQuotations } from "@/lib/crm/quotations";
import QuotationsView from "@/components/crm/QuotationsView";
import { PageHead, Pager } from "@/components/crm/ListTools";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ q?: string; status?: string; from?: string; to?: string; page?: string }> };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const fmtMoney = (n: number) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/*
 * Quotations: every quotation shared with a client, its amount, date, status
 * (Sent / Approved / Rejected / Revision Required) and the email it went out
 * in. A BDM sees theirs and their leads'; the Sales Head, Admins and Viewers
 * see all. New quotations are recorded from the lead (All Enquiries → lead →
 * Quotations), so each one is tied to its lead.
 */
export default async function QuotationsPage({ searchParams }: Props) {
  const user = await requireArea("quotations");
  const sp = await searchParams;
  const f = {
    q: sp.q || "",
    status: (QUOTE_STATUSES as readonly string[]).includes(sp.status || "") ? (sp.status as string) : "",
    from: DATE_RE.test(sp.from || "") ? (sp.from as string) : "",
    to: DATE_RE.test(sp.to || "") ? (sp.to as string) : "",
  };
  const data = await listQuotations({ ...f, ownerId: isSalesRole(user) ? user.id : undefined, page: Number(sp.page) || 1 });
  const filtered = Boolean(f.q || f.status || f.from || f.to);
  return (
    <>
      <PageHead
        title="Quotations"
        sub="Every quotation shared with a client by email, with its status. Record a new one from the lead (All Enquiries → open the lead → Quotations). Approved tells the Sales Head and the Admins, ready for the payment link."
      />
      <section className="crm-kpis" style={{ marginBottom: 14 }}>
        <div className="crm-kpi">
          <p className="crm-kpi-label">Quotations</p>
          <p className="crm-kpi-value">{data.total}</p>
          <p className="crm-kpi-note">{filtered ? "match the filters" : "in total"}</p>
        </div>
        <div className="crm-kpi">
          <p className="crm-kpi-label">Total quoted</p>
          <p className="crm-kpi-value">{fmtMoney(data.sums.quoted)}</p>
        </div>
        <div className="crm-kpi crm-kpi-accent">
          <p className="crm-kpi-label">Approved value</p>
          <p className="crm-kpi-value">{fmtMoney(data.sums.approved)}</p>
        </div>
      </section>
      <form className="crm-filters crm-filters-wrap" method="get">
        <label className="crm-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
          <input className="crm-input" type="search" name="q" defaultValue={f.q} placeholder="Search client, company, service, quotation no. or email" aria-label="Search" />
        </label>
        <select className="crm-input crm-select" name="status" defaultValue={f.status} aria-label="Status">
          <option value="">All statuses</option>
          {QUOTE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {QUOTE_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <span className="crm-date-range">
          <input className="crm-input" type="date" name="from" defaultValue={f.from} aria-label="Quotation date from" />
          <span className="crm-muted">to</span>
          <input className="crm-input" type="date" name="to" defaultValue={f.to} aria-label="Quotation date to" />
        </span>
        <button type="submit" className="crm-act crm-act-dark">
          Apply
        </button>
        {filtered && (
          <Link href="?" className="crm-act crm-act-ghost">
            Clear
          </Link>
        )}
      </form>
      <div className="crm-card crm-card-flush">
        <QuotationsView
          rows={data.items}
          offset={(data.page - 1) * data.pageSize}
          canEdit={canWorkQuotes(user) && actionAllowed(user, "quotations", "edit")}
          canDelete={isAdminLike(user) && actionAllowed(user, "quotations", "delete")}
        />
        <Pager {...data} q={f.q} status={f.status} extra={{ from: f.from, to: f.to }} />
      </div>
    </>
  );
}

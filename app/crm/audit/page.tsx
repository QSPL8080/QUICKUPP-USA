import Link from "next/link";
import type { RowDataPacket } from "mysql2/promise";
import { requireArea, roleName } from "@/lib/crm/auth";
import { ACTIVITY_ACTIONS, AUDIT_ACTIONS, listLog } from "@/lib/crm/auditLog";
import { viewerTimeZone } from "@/lib/crm/crmTime";
import { getPool } from "@/lib/db";
import { PageHead, Pager } from "@/components/crm/ListTools";
import LocalDateTime from "@/components/crm/LocalDateTime";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ kind?: string; user?: string; action?: string; from?: string; to?: string; q?: string; page?: string }> };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/*
 * Audit Log (Super Admin only): who did what, and when, across the CRM.
 * "Important actions" are deletes, restores, assignments, quotations,
 * permission changes and documents; "All activity" is every change to every
 * lead, payment and payment link. Nothing here can be changed or removed.
 */
export default async function AuditPage({ searchParams }: Props) {
  await requireArea("audit");
  const sp = await searchParams;
  const kind = sp.kind === "activity" ? "activity" : "actions";
  const actions = kind === "activity" ? ACTIVITY_ACTIONS : AUDIT_ACTIONS;
  const f = {
    user: /^\d+$/.test(sp.user || "") ? (sp.user as string) : "",
    action: actions.some(([k]) => k === sp.action) ? (sp.action as string) : "",
    from: DATE_RE.test(sp.from || "") ? (sp.from as string) : "",
    to: DATE_RE.test(sp.to || "") ? (sp.to as string) : "",
    q: sp.q || "",
  };
  const tz = await viewerTimeZone();
  const [data, [people]] = await Promise.all([
    listLog({ kind, userId: f.user ? Number(f.user) : undefined, action: f.action, from: f.from, to: f.to, q: f.q, tz, page: Number(sp.page) || 1 }),
    getPool()
      .query<RowDataPacket[]>("SELECT id, name, role FROM crm_users ORDER BY name")
      .catch(() => [[] as RowDataPacket[]]),
  ]);
  const filtered = Boolean(f.user || f.action || f.from || f.to || f.q);
  return (
    <>
      <PageHead
        title="Audit Log"
        sub="Who did what, and when. Important actions (deletes, restores, assignments, quotations, permission changes, documents) and every change to every lead and payment. Nothing here can be edited or removed."
      />
      <div className="crm-payments-tabs" style={{ marginBottom: "1rem" }}>
        <Link href="?kind=actions" className={`crm-payments-tab ${kind === "actions" ? "is-active" : ""}`}>
          <span>Important actions</span>
        </Link>
        <Link href="?kind=activity" className={`crm-payments-tab ${kind === "activity" ? "is-active" : ""}`}>
          <span>All activity (leads &amp; payments)</span>
        </Link>
      </div>
      <form className="crm-filters crm-filters-wrap" method="get">
        <input type="hidden" name="kind" value={kind} />
        <label className="crm-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
          <input className="crm-input" type="search" name="q" defaultValue={f.q} placeholder="Search what happened or who" aria-label="Search" />
        </label>
        <select className="crm-input crm-select" name="user" defaultValue={f.user} aria-label="Team member">
          <option value="">Everyone</option>
          {people.map((p) => (
            <option key={p.id} value={String(p.id)}>
              {p.name} ({roleName(String(p.role))})
            </option>
          ))}
        </select>
        <select className="crm-input crm-select" name="action" defaultValue={f.action} aria-label="Action">
          <option value="">Every action</option>
          {actions.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <span className="crm-date-range">
          <input className="crm-input" type="date" name="from" defaultValue={f.from} aria-label="From" />
          <span className="crm-muted">to</span>
          <input className="crm-input" type="date" name="to" defaultValue={f.to} aria-label="To" />
        </span>
        <button type="submit" className="crm-act crm-act-dark">
          Apply
        </button>
        {filtered && (
          <Link href={`?kind=${kind}`} className="crm-act crm-act-ghost">
            Clear
          </Link>
        )}
      </form>
      <p className="crm-muted crm-period-count" style={{ margin: "0 0 10px" }}>
        {data.total} {data.total === 1 ? "entry" : "entries"}
        {filtered ? " match the filters" : ""}
      </p>
      <div className="crm-card crm-card-flush">
        {data.items.length ? (
          <table className="crm-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>Action</th>
                <th>Record</th>
                <th>What happened</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id}>
                  <td data-label="When" className="crm-nowrap">
                    <LocalDateTime iso={r.at} />
                  </td>
                  <td data-label="Who">
                    <span className="crm-strong">{r.who}</span>
                    {r.role && <span className="crm-cell-sub">{roleName(r.role) === "Admin" && r.role !== "admin" ? r.role : roleName(r.role)}</span>}
                  </td>
                  <td data-label="Action">{r.action}</td>
                  <td data-label="Record" className="crm-nowrap">
                    {r.href ? (
                      <a className="crm-link" href={r.href}>
                        {r.what}
                      </a>
                    ) : (
                      r.what
                    )}
                  </td>
                  <td data-label="What happened">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="crm-empty">Nothing recorded{filtered ? " for these filters" : " yet"}.</p>
        )}
        <Pager {...data} q={f.q} status="" extra={{ kind, user: f.user, action: f.action, from: f.from, to: f.to }} />
      </div>
    </>
  );
}

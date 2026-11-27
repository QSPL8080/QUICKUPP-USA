import type { BdeRow, BdmRow } from "@/lib/crm/performance";

/* The BDE and BDM performance tables (Reports tab and the Sales Head dashboard). Server components. */

const money = (n: number) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const pct = (n: number) => `${n}%`;

function totals<T extends Record<string, unknown>>(rows: T[], keys: (keyof T)[]) {
  const out: Record<string, number> = {};
  for (const k of keys) out[k as string] = rows.reduce((a, r) => a + Number(r[k] || 0), 0);
  return out;
}

export function BdeTable({ rows, compact }: { rows: BdeRow[]; compact?: boolean }) {
  if (!rows.length) return <p className="crm-empty">No BDEs to show.</p>;
  const t = totals(rows, ["leadsAssigned", "contacted", "interested", "qualified", "notInterested", "meetingsScheduled", "meetingsCompleted", "pendingMeetings"]);
  return (
    <div className="crm-table-scroll">
      <table className="crm-table crm-perf-table">
        <thead>
          <tr>
            <th>BDE</th>
            <th>Leads assigned</th>
            <th>Contacted</th>
            <th>Interested</th>
            <th>Qualified</th>
            {!compact && <th>Not interested</th>}
            <th>Meetings scheduled</th>
            <th>Meetings completed</th>
            {!compact && <th>Pending meetings</th>}
            <th>Meeting conversion</th>
            <th>Lead-to-meeting</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td data-label="BDE" className="crm-strong">
                {r.name}
              </td>
              <td data-label="Leads assigned">{r.leadsAssigned}</td>
              <td data-label="Contacted">{r.contacted}</td>
              <td data-label="Interested">{r.interested}</td>
              <td data-label="Qualified">{r.qualified}</td>
              {!compact && <td data-label="Not interested">{r.notInterested}</td>}
              <td data-label="Meetings scheduled">{r.meetingsScheduled}</td>
              <td data-label="Meetings completed">{r.meetingsCompleted}</td>
              {!compact && <td data-label="Pending meetings">{r.pendingMeetings}</td>}
              <td data-label="Meeting conversion">{pct(r.meetingConversion)}</td>
              <td data-label="Lead-to-meeting">{pct(r.leadToMeeting)}</td>
            </tr>
          ))}
        </tbody>
        {rows.length > 1 && (
          <tfoot>
            <tr className="crm-perf-total">
              <td data-label="BDE">Team total</td>
              <td data-label="Leads assigned">{t.leadsAssigned}</td>
              <td data-label="Contacted">{t.contacted}</td>
              <td data-label="Interested">{t.interested}</td>
              <td data-label="Qualified">{t.qualified}</td>
              {!compact && <td data-label="Not interested">{t.notInterested}</td>}
              <td data-label="Meetings scheduled">{t.meetingsScheduled}</td>
              <td data-label="Meetings completed">{t.meetingsCompleted}</td>
              {!compact && <td data-label="Pending meetings">{t.pendingMeetings}</td>}
              <td data-label="Meeting conversion">{t.meetingsScheduled ? pct(Math.round((t.meetingsCompleted / t.meetingsScheduled) * 1000) / 10) : "0%"}</td>
              <td data-label="Lead-to-meeting">—</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

export function BdmTable({ rows, compact }: { rows: BdmRow[]; compact?: boolean }) {
  if (!rows.length) return <p className="crm-empty">No BDMs to show.</p>;
  const t = totals(rows, ["meetingsAssigned", "meetingsCompleted", "meetingsRescheduled", "quotationsSent", "quotationsApproved", "dealsWon", "dealsLost", "businessGenerated", "revenueCollected"]);
  return (
    <div className="crm-table-scroll">
      <table className="crm-table crm-perf-table">
        <thead>
          <tr>
            <th>BDM</th>
            <th>Meetings assigned</th>
            <th>Completed</th>
            {!compact && <th>Rescheduled</th>}
            <th>Quotations sent</th>
            <th>Approved</th>
            <th>Deals won</th>
            {!compact && <th>Deals lost</th>}
            <th>Business generated</th>
            <th>Revenue collected</th>
            <th>Meeting-to-deal</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td data-label="BDM" className="crm-strong">
                {r.name}
              </td>
              <td data-label="Meetings assigned">{r.meetingsAssigned}</td>
              <td data-label="Completed">{r.meetingsCompleted}</td>
              {!compact && <td data-label="Rescheduled">{r.meetingsRescheduled}</td>}
              <td data-label="Quotations sent">{r.quotationsSent}</td>
              <td data-label="Approved">{r.quotationsApproved}</td>
              <td data-label="Deals won">{r.dealsWon}</td>
              {!compact && <td data-label="Deals lost">{r.dealsLost}</td>}
              <td data-label="Business generated">{money(r.businessGenerated)}</td>
              <td data-label="Revenue collected">{money(r.revenueCollected)}</td>
              <td data-label="Meeting-to-deal">{pct(r.meetingToDeal)}</td>
            </tr>
          ))}
        </tbody>
        {rows.length > 1 && (
          <tfoot>
            <tr className="crm-perf-total">
              <td data-label="BDM">Team total</td>
              <td data-label="Meetings assigned">{t.meetingsAssigned}</td>
              <td data-label="Completed">{t.meetingsCompleted}</td>
              {!compact && <td data-label="Rescheduled">{t.meetingsRescheduled}</td>}
              <td data-label="Quotations sent">{t.quotationsSent}</td>
              <td data-label="Approved">{t.quotationsApproved}</td>
              <td data-label="Deals won">{t.dealsWon}</td>
              {!compact && <td data-label="Deals lost">{t.dealsLost}</td>}
              <td data-label="Business generated">{money(t.businessGenerated)}</td>
              <td data-label="Revenue collected">{money(t.revenueCollected)}</td>
              <td data-label="Meeting-to-deal">{t.meetingsCompleted ? pct(Math.round((t.dealsWon / t.meetingsCompleted) * 1000) / 10) : "0%"}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** A KPI tile */
export function Kpi({ label, value, note, accent, href }: { label: string; value: string | number; note?: string; accent?: boolean; href?: string }) {
  const inner = (
    <>
      <p className="crm-kpi-label">{label}</p>
      <p className="crm-kpi-value">{value}</p>
      {note && <p className="crm-kpi-note">{note}</p>}
    </>
  );
  const cls = `crm-kpi${accent ? " crm-kpi-accent" : ""}${href ? " crm-dash-kpi" : ""}`;
  return href ? (
    <a href={href} className={cls}>
      {inner}
    </a>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

/** A small bar list: name and count */
export function BarList({ items, empty }: { items: { name: string; count: number }[]; empty: string }) {
  if (!items.length) return <p className="crm-muted" style={{ fontSize: 13 }}>{empty}</p>;
  const max = Math.max(...items.map((i) => i.count), 1);
  return (
    <ul className="crm-bar-list">
      {items.map((i) => (
        <li key={i.name}>
          <span className="crm-bar-name">{i.name}</span>
          <span className="crm-bar-track">
            <span className="crm-bar-fill" style={{ width: `${Math.max(4, (i.count / max) * 100)}%` }} />
          </span>
          <span className="crm-bar-n">{i.count}</span>
        </li>
      ))}
    </ul>
  );
}

import Link from "next/link";
import { requireArea } from "@/lib/crm/auth";
import { viewerTimeZone } from "@/lib/crm/crmTime";
import { PERIODS, bdeReport, bdmReport, periodRange } from "@/lib/crm/performance";
import { BdeTable, BdmTable } from "@/components/crm/PerfTables";
import { PageHead } from "@/components/crm/ListTools";
import { getPool } from "@/lib/db";
import type { RowDataPacket } from "mysql2/promise";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ period?: string; from?: string; to?: string; employee?: string; team?: string; source?: string }> };

const SOURCE_OPTIONS: [string, string][] = [
  ["", "All lead sources"],
  ["contact", "Contact Form"],
  ["services", "Service Forms (4)"],
  ["digital-marketing", "Digital Marketing form"],
  ["ai-automation", "AI & Automation form"],
  ["it-services", "IT Services form"],
  ["staff-augmentation", "Staff Augmentation form"],
  ["youtube", "YouTube Video Promotion"],
  ["industries", "Industry Pages"],
  ["manual", "Added Manually (incl. Meta / Google)"],
];

/*
 * Reports: BDE and BDM performance, worked out from the leads, meetings,
 * quotations and payments themselves. Filters: Today / This week / This
 * month / This quarter / custom dates, one team member, one team (BDE or BDM),
 * one lead source. The Sales Head, Admins, the Super Admin and Viewers.
 */
export default async function ReportsPage({ searchParams }: Props) {
  await requireArea("reports");
  const sp = await searchParams;
  const tz = await viewerTimeZone();
  const period = PERIODS.some(([k]) => k === sp.period) ? (sp.period as string) : "monthly";
  const range = periodRange(period, tz, sp.from, sp.to);
  const team = sp.team === "bde" || sp.team === "bdm" ? sp.team : "";
  const source = SOURCE_OPTIONS.some(([k]) => k === sp.source) ? (sp.source as string) : "";
  const [people] = await getPool()
    .query<RowDataPacket[]>("SELECT id, name, role FROM crm_users WHERE role IN ('bde', 'bdm') AND deleted_at IS NULL ORDER BY role, name")
    .catch(() => [[] as RowDataPacket[]]);
  const employeeId = /^\d+$/.test(sp.employee || "") ? Number(sp.employee) : undefined;
  const employee = people.find((p) => Number(p.id) === employeeId);
  const f = { range, employeeId, team: team as "" | "bde" | "bdm", source };
  // one person picked: only their team's table
  const showBde = (!team || team === "bde") && (!employee || employee.role === "bde");
  const showBdm = (!team || team === "bdm") && (!employee || employee.role === "bdm");
  const [bde, bdm] = await Promise.all([showBde ? bdeReport(f) : Promise.resolve([]), showBdm ? bdmReport(f) : Promise.resolve([])]);
  const filtered = Boolean(sp.period || sp.employee || sp.team || sp.source);

  return (
    <>
      <PageHead
        title="Reports"
        sub="How each BDE and BDM is doing, from the records themselves: leads, meetings, quotations, deals and payments. Pick the period, a team member, a team or a lead source."
      />
      <form className="crm-filters crm-filters-wrap" method="get">
        <select className="crm-input crm-select" name="period" defaultValue={period} aria-label="Period">
          {PERIODS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <span className="crm-date-range">
          <input className="crm-input" type="date" name="from" defaultValue={period === "custom" ? range.from : ""} aria-label="From (custom range)" />
          <span className="crm-muted">to</span>
          <input className="crm-input" type="date" name="to" defaultValue={period === "custom" ? range.to : ""} aria-label="To (custom range)" />
        </span>
        <select className="crm-input crm-select" name="team" defaultValue={team} aria-label="Team">
          <option value="">Both teams</option>
          <option value="bde">BDE team (pre-sales)</option>
          <option value="bdm">BDM team (closing)</option>
        </select>
        <select className="crm-input crm-select" name="employee" defaultValue={employeeId ? String(employeeId) : ""} aria-label="Team member">
          <option value="">Every team member</option>
          {people.map((p) => (
            <option key={p.id} value={String(p.id)}>
              {p.name} ({p.role === "bdm" ? "BDM" : "BDE"})
            </option>
          ))}
        </select>
        <select className="crm-input crm-select" name="source" defaultValue={source} aria-label="Lead source">
          {SOURCE_OPTIONS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <button type="submit" className="crm-act crm-act-dark">
          Apply
        </button>
        {filtered && (
          <Link href="?" className="crm-act crm-act-ghost">
            Clear
          </Link>
        )}
      </form>
      <p className="crm-muted crm-period-count" style={{ margin: "0 0 12px" }}>
        Period: <strong>{range.label}</strong> ({range.from} to {range.to})
        {period === "custom" ? "" : " · choose Custom range to use your own dates"}
      </p>

      {showBde && (
        <div className="crm-card" style={{ marginBottom: 16 }}>
          <div className="crm-card-head">
            <h2 className="crm-card-title">BDE performance report</h2>
            <span className="crm-muted" style={{ fontSize: 12.5 }}>
              Leads assigned in the period · meetings the BDE scheduled in the period
            </span>
          </div>
          <BdeTable rows={bde} />
        </div>
      )}
      {showBdm && (
        <div className="crm-card">
          <div className="crm-card-head">
            <h2 className="crm-card-title">BDM performance report</h2>
            <span className="crm-muted" style={{ fontSize: 12.5 }}>
              Meetings held in the period · quotations dated in the period · deals that became clients in the period
            </span>
          </div>
          <BdmTable rows={bdm} />
        </div>
      )}
      <p className="crm-muted" style={{ fontSize: 12.5, marginTop: 12 }}>
        Meeting conversion = meetings completed ÷ meetings scheduled. Lead-to-meeting = leads that got a meeting ÷ leads assigned. Meeting-to-deal = deals won ÷ meetings
        completed. Business generated = approved quotations; revenue collected = payments received on the BDM&apos;s leads.
      </p>
    </>
  );
}

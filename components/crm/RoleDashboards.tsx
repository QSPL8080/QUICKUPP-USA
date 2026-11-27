import Link from "next/link";
import type { CrmUser } from "@/lib/crm/auth";
import { viewerTimeZone } from "@/lib/crm/crmTime";
import { PERIODS, accountSummary, bdeReport, bdmReport, periodRange, salesOverview, type Range } from "@/lib/crm/performance";
import { followUpCounts } from "@/lib/crm/data";
import { accountingTotals } from "@/lib/crm/accounting";
import { BarList, BdeTable, BdmTable, Kpi } from "@/components/crm/PerfTables";
import { PageHead } from "@/components/crm/ListTools";

/*
 * The dashboard each role sees (sales spec section 8):
 *  - BDE: their own pre-sales numbers
 *  - BDM: their own meetings, quotations, deals and revenue
 *  - Sales Head: the whole sales team
 *  - Accountant: payments and collections
 *  - Super Admin / Admin / Viewer: the full dashboard, with the sales team
 *    section (SalesSection) on top
 * A period picker (Today / This week / This month / This quarter) sits on top.
 */

const usd = (n: number) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

function PeriodPicker({ period }: { period: string }) {
  return (
    <nav className="crm-meet-chips" aria-label="Period">
      {PERIODS.filter(([k]) => k !== "custom").map(([k, l]) => (
        <Link key={k} href={`?period=${k}`} className={`crm-meet-chip${period === k ? " is-on" : ""}`} aria-current={period === k ? "page" : undefined}>
          {l}
        </Link>
      ))}
    </nav>
  );
}

export async function pickRange(period?: string): Promise<{ period: string; range: Range; tz: string }> {
  const tz = await viewerTimeZone();
  const p = PERIODS.some(([k]) => k === period && k !== "custom") ? (period as string) : "monthly";
  return { period: p, range: periodRange(p, tz), tz };
}

/** BDE: their own pre-sales dashboard */
export async function BdeDashboard({ user, period }: { user: CrmUser; period?: string }) {
  const { period: p, range, tz } = await pickRange(period);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: tz });
  const [[r], fu] = await Promise.all([bdeReport({ range, employeeId: user.id }), followUpCounts(today, user.id)]);
  const m = r || { leadsAssigned: 0, contacted: 0, interested: 0, qualified: 0, meetingsScheduled: 0, meetingsCompleted: 0, pendingMeetings: 0, notInterested: 0, meetingConversion: 0, leadToMeeting: 0 };
  return (
    <>
      <PageHead title={`Welcome back, ${user.name.split(" ")[0]}`} sub={`Your pre-sales numbers for ${range.label.toLowerCase() === "today" ? "today" : range.label}.`} />
      <PeriodPicker period={p} />
      <section className="crm-kpis crm-dash-kpis crm-kpis-wrap">
        <Kpi label="Total assigned leads" value={m.leadsAssigned} note="assigned to you" accent href="/crm/enquiries" />
        <Kpi label="Contacted leads" value={m.contacted} note="successfully contacted" />
        <Kpi label="Interested leads" value={m.interested} note="showing interest" />
        <Kpi label="Qualified leads" value={m.qualified} note="meet the criteria" />
        <Kpi label="Meetings scheduled" value={m.meetingsScheduled} href="/crm/meetings" />
        <Kpi label="Meetings completed" value={m.meetingsCompleted} />
        <Kpi label="Pending meetings" value={m.pendingMeetings} note="still to come" />
        <Kpi label="Not interested" value={m.notInterested} note="leads rejected" />
        <Kpi label="Conversion to meetings" value={`${m.leadToMeeting}%`} note="of your leads got a meeting" />
        <Kpi label="Follow-ups overdue" value={fu.overdue} note={`${fu.today} today · ${fu.upcoming} coming`} href="/crm/follow-ups?tab=overdue" />
      </section>
    </>
  );
}

/** BDM: their own sales dashboard */
export async function BdmDashboard({ user, period }: { user: CrmUser; period?: string }) {
  const { period: p, range, tz } = await pickRange(period);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: tz });
  const [[r], fu] = await Promise.all([bdmReport({ range, employeeId: user.id }), followUpCounts(today, user.id)]);
  const m = r || { meetingsAssigned: 0, meetingsCompleted: 0, meetingsRescheduled: 0, quotationsSent: 0, quotationsApproved: 0, dealsWon: 0, dealsLost: 0, businessGenerated: 0, revenueCollected: 0, meetingToDeal: 0 };
  return (
    <>
      <PageHead title={`Welcome back, ${user.name.split(" ")[0]}`} sub={`Your meetings, quotations and deals for ${range.label.toLowerCase() === "today" ? "today" : range.label}.`} />
      <PeriodPicker period={p} />
      <section className="crm-kpis crm-dash-kpis crm-kpis-wrap">
        <Kpi label="Meetings assigned" value={m.meetingsAssigned} accent href="/crm/meetings" />
        <Kpi label="Meetings completed" value={m.meetingsCompleted} />
        <Kpi label="Meetings rescheduled" value={m.meetingsRescheduled} />
        <Kpi label="Quotations sent" value={m.quotationsSent} href="/crm/quotations" />
        <Kpi label="Quotations approved" value={m.quotationsApproved} />
        <Kpi label="Deals won" value={m.dealsWon} />
        <Kpi label="Deals lost" value={m.dealsLost} />
        <Kpi label="Business generated" value={usd(m.businessGenerated)} note="approved quotations" />
        <Kpi label="Revenue collected" value={usd(m.revenueCollected)} note="paid on your leads" />
        <Kpi label="Meeting-to-deal" value={`${m.meetingToDeal}%`} />
        <Kpi label="Follow-ups overdue" value={fu.overdue} note={`${fu.today} today · ${fu.upcoming} coming`} href="/crm/follow-ups?tab=overdue" />
      </section>
    </>
  );
}

/** The sales team block: on the Sales Head's dashboard and on top of the Admins' */
export async function SalesSection({ period, heading = true }: { period?: string; heading?: boolean }) {
  const { period: p, range } = await pickRange(period);
  const [o, bde, bdm] = await Promise.all([salesOverview(range), bdeReport({ range }), bdmReport({ range })]);
  return (
    <>
      {heading && (
        <div className="crm-dash-section-head">
          <h2 className="crm-card-title">Sales team · {range.label}</h2>
          <PeriodPicker period={p} />
        </div>
      )}
      <section className="crm-kpis crm-dash-kpis crm-kpis-wrap">
        <Kpi label="Incoming leads" value={o.incomingLeads} accent href="/crm/enquiries" />
        <Kpi label="Unassigned leads" value={o.unassignedLeads} note="open, nobody on them" href="/crm/enquiries?assignee=none" />
        <Kpi label="Leads assigned" value={o.leadsAssigned} note={`${o.bdeCount} BDEs · ${o.bdmCount} BDMs`} />
        <Kpi label="Meetings scheduled" value={o.meetingsScheduled} href="/crm/meetings" />
        <Kpi label="Pending BDM allocation" value={o.meetingsPendingAllocation} href="/crm/meetings?allocation=pending" />
        <Kpi label="Upcoming meetings" value={o.meetingsUpcoming} href="/crm/meetings?when=upcoming" />
        <Kpi label="Meetings completed" value={o.meetingsCompleted} />
        <Kpi label="Quotations" value={o.quotationsTotal} note={`${o.quotationsApproved} approved`} href="/crm/quotations" />
        <Kpi label="Deals won" value={o.dealsWon} note={`${o.dealsLost} lost`} />
        <Kpi label="Total sales value" value={usd(o.totalSalesValue)} note="paid payment links" />
      </section>
      <div className="crm-dash-grid-2">
        <div className="crm-card">
          <div className="crm-card-head">
            <h2 className="crm-card-title">BDE-wise lead distribution</h2>
          </div>
          <BarList items={o.bdeDistribution} empty="No leads assigned to BDEs in this period." />
        </div>
        <div className="crm-card">
          <div className="crm-card-head">
            <h2 className="crm-card-title">BDM-wise meeting distribution</h2>
          </div>
          <BarList items={o.bdmDistribution} empty="No meetings with a BDM in this period." />
        </div>
      </div>
      <div className="crm-card" style={{ marginBottom: 16 }}>
        <div className="crm-card-head">
          <h2 className="crm-card-title">Sales team performance</h2>
          <Link href={`/crm/reports?period=${p}`} className="crm-link" style={{ fontSize: 13 }}>
            Full reports →
          </Link>
        </div>
        <h3 className="crm-dash-sub">BDEs (pre-sales)</h3>
        <BdeTable rows={bde} compact />
        <h3 className="crm-dash-sub">BDMs (closing)</h3>
        <BdmTable rows={bdm} compact />
      </div>
    </>
  );
}

/** Sales Head: the whole sales team */
export async function SalesHeadDashboard({ user, period }: { user: CrmUser; period?: string }) {
  return (
    <>
      <PageHead title={`Welcome back, ${user.name.split(" ")[0]}`} sub="Your sales team: incoming leads, who has them, meetings waiting for a BDM, quotations and deals." />
      <SalesSection period={period} />
    </>
  );
}

/** Accountant: payments and collections */
export async function AccountantDashboard({ user }: { user: CrmUser }) {
  const tz = await viewerTimeZone();
  const [a, acc] = await Promise.all([accountSummary(tz), accountingTotals()]);
  return (
    <>
      <PageHead title={`Welcome back, ${user.name.split(" ")[0]}`} sub="Payments, collections and refunds. Open Payments for every record and Clients for their documents." />
      <section className="crm-kpis crm-dash-kpis crm-kpis-wrap">
        <Kpi label="Total payments received" value={usd(a.received)} accent href="/crm/payments?status=paid" />
        <Kpi label="Today's collections" value={usd(a.today)} />
        <Kpi label="Monthly collections" value={usd(a.month)} note="this month" />
        <Kpi label="Pending payments" value={a.pendingCount} note={usd(a.pendingAmount)} href="/crm/payments?status=pending" />
        <Kpi label="Partial payments" value={a.partialCount} note={`${usd(a.partialDue)} still due`} href="/crm/payments?status=partially_paid" />
        <Kpi label="Failed payments" value={a.failedCount} href="/crm/payments?status=failed" />
        <Kpi label="Refunds recorded" value={usd(acc.refunded)} note={acc.refundsPending ? `${acc.refundsPending} pending` : "processed"} href="/crm/accounting?tab=refunds" />
        <Kpi label="Invoices" value={acc.invoices} note="generated" href="/crm/accounting?tab=invoices" />
        <Kpi label="GST this month" value={usd(acc.gstMonth)} href="/crm/accounting?tab=gst" />
      </section>
      <p className="crm-muted" style={{ fontSize: 13 }}>
        <Link href="/crm/payments/dashboard" className="crm-link">
          Open the Payments Dashboard
        </Link>{" "}
        for trends, months and payment links.
      </p>
    </>
  );
}

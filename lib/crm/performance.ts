import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { SOURCES } from "@/lib/crm/data";
import { CONTACTED_PLUS, INTERESTED_PLUS, QUALIFIED_PLUS, isEnquirySource, type EnquirySource } from "@/lib/crm/leadOptions";
import { dayEnd, dayStart } from "@/lib/crm/crmTime";

/*
 * Sales performance (dashboards and the Reports tab), worked out from the
 * records themselves every time:
 *
 * BDE (pre-sales), for the leads assigned to them in the period:
 *   leads assigned, contacted, interested, qualified, not interested; the
 *   meetings they scheduled in the period (completed, still to come); meeting
 *   conversion (completed ÷ scheduled) and lead-to-meeting (leads with a
 *   meeting ÷ leads assigned).
 * BDM (closing), for the period:
 *   meetings assigned to them (by meeting date), completed, rescheduled;
 *   quotations they recorded and how many were approved; deals won (leads they
 *   handle that became clients) and lost; business generated (approved
 *   quotation value); revenue collected (payments received on their leads);
 *   meeting-to-deal (won ÷ completed meetings).
 *
 * A lead keeps both people: the BDE stays its assignee and the BDM is its BDM,
 * so the BDE is credited with the meeting and the BDM with the deal.
 */

export type Period = "daily" | "weekly" | "monthly" | "quarterly" | "custom";
export const PERIODS: [Period, string][] = [
  ["daily", "Today"],
  ["weekly", "This week"],
  ["monthly", "This month"],
  ["quarterly", "This quarter"],
  ["custom", "Custom range"],
];

export type Range = { from: string; to: string; start: Date; end: Date; label: string };

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const utcSql = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

/** The days of a period, where the viewer is (tz) */
export function periodRange(period: string, tz: string, from?: string, to?: string): Range {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: tz });
  const [y, m, d] = today.split("-").map(Number);
  let a = today;
  let b = today;
  let label = "Today";
  if (period === "weekly") {
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sunday
    const monday = new Date(Date.UTC(y, m - 1, d - ((wd + 6) % 7)));
    a = ymd(monday);
    b = ymd(new Date(monday.getTime() + 6 * 86_400_000));
    label = "This week";
  } else if (period === "monthly") {
    a = ymd(new Date(Date.UTC(y, m - 1, 1)));
    b = ymd(new Date(Date.UTC(y, m, 0)));
    label = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  } else if (period === "quarterly") {
    const q0 = Math.floor((m - 1) / 3) * 3;
    a = ymd(new Date(Date.UTC(y, q0, 1)));
    b = ymd(new Date(Date.UTC(y, q0 + 3, 0)));
    label = `Q${q0 / 3 + 1} ${y}`;
  } else if (period === "custom") {
    const ok = (v?: string) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
    a = ok(from) ? (from as string) : ymd(new Date(Date.UTC(y, m - 1, 1)));
    b = ok(to) ? (to as string) : today;
    if (a > b) [a, b] = [b, a];
    label = `${a} to ${b}`;
  }
  return { from: a, to: b, start: dayStart(a, tz), end: dayEnd(b, tz), label };
}

export type BdeRow = {
  id: number;
  name: string;
  leadsAssigned: number;
  contacted: number;
  interested: number;
  qualified: number;
  notInterested: number;
  meetingsScheduled: number;
  meetingsCompleted: number;
  pendingMeetings: number;
  /** completed ÷ scheduled, % */
  meetingConversion: number;
  /** leads with a meeting ÷ leads assigned, % */
  leadToMeeting: number;
};

export type BdmRow = {
  id: number;
  name: string;
  meetingsAssigned: number;
  meetingsCompleted: number;
  meetingsRescheduled: number;
  quotationsSent: number;
  quotationsApproved: number;
  dealsWon: number;
  dealsLost: number;
  businessGenerated: number;
  revenueCollected: number;
  /** deals won ÷ meetings completed, % */
  meetingToDeal: number;
};

export type ReportFilters = { range: Range; employeeId?: number; team?: "bde" | "bdm" | ""; source?: string };

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

/* which lead sources the filter keeps */
function sourcesFor(source?: string): EnquirySource[] {
  if (source === "services") return ["digital-marketing", "ai-automation", "it-services", "staff-augmentation"];
  if (isEnquirySource(source)) return [source];
  return Object.keys(SOURCES) as EnquirySource[];
}
const srcSql = (col: string, list: EnquirySource[]) => (list.length === Object.keys(SOURCES).length ? { sql: "", args: [] as string[] } : { sql: ` AND ${col} IN (?)`, args: [list] as unknown as string[] });

async function people(role: "bde" | "bdm", employeeId?: number) {
  const [rows] = await getPool()
    .query<RowDataPacket[]>(
      `SELECT id, name FROM crm_users WHERE role = ? AND deleted_at IS NULL AND (is_active = 1 OR id = ?) ${employeeId ? "AND id = ?" : ""} ORDER BY name`,
      employeeId ? [role, employeeId, employeeId] : [role, 0]
    )
    .catch(() => [[] as RowDataPacket[]]);
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name) }));
}

/* leads of these people (as assignee or BDM), from the kept sources, with their status and when they were given out */
async function leadsOf(ids: number[], list: EnquirySource[], col: "assigned_user_id" | "both") {
  if (!ids.length) return [] as { src: EnquirySource; id: number; status: string; uid: number | null; bdm: number | null; at: Date; clientSince: string | null }[];
  const parts = list.map(
    (k) =>
      `SELECT '${k}' AS src, id, status, assigned_user_id AS uid, assigned_bdm_id AS bdm, COALESCE(assigned_at, created_at) AS at_time,
              DATE_FORMAT(client_since, '%Y-%m-%d %H:%i:%s') AS client_since
         FROM \`${SOURCES[k].table}\`
        WHERE ${col === "both" ? "(assigned_user_id IN (?) OR assigned_bdm_id IN (?))" : "assigned_user_id IN (?)"}`
  );
  const args = list.flatMap(() => (col === "both" ? [ids, ids] : [ids]));
  const [rows] = await getPool()
    .query<RowDataPacket[]>(parts.join(" UNION ALL "), args)
    .catch(() => [[] as RowDataPacket[]]);
  return rows.map((r) => ({
    src: r.src as EnquirySource,
    id: Number(r.id),
    status: String(r.status || ""),
    uid: r.uid ? Number(r.uid) : null,
    bdm: r.bdm ? Number(r.bdm) : null,
    at: new Date(r.at_time as string),
    clientSince: r.client_since ? String(r.client_since) : null,
  }));
}

/** The BDE performance report, one row per BDE */
export async function bdeReport(f: ReportFilters): Promise<BdeRow[]> {
  const list = sourcesFor(f.source);
  const bdes = await people("bde", f.employeeId);
  if (!bdes.length) return [];
  const ids = bdes.map((b) => b.id);
  const { start, end } = f.range;
  const leads = (await leadsOf(ids, list, "assigned_user_id")).filter((l) => l.at >= start && l.at < end);
  const src = srcSql("lead_source", list);
  const [meetings] = await getPool()
    .query<RowDataPacket[]>(
      `SELECT created_by, status, outcome, lead_source, lead_id, start_time > UTC_TIMESTAMP() AS ahead
         FROM crm_meetings
        WHERE deleted_at IS NULL AND created_by IN (?) AND COALESCE(booked_at, created_at) >= ? AND COALESCE(booked_at, created_at) < ?${src.sql}`,
      [ids, utcSql(start), utcSql(end), ...src.args]
    )
    .catch(() => [[] as RowDataPacket[]]);
  // which of the leads have had a meeting at all (for lead-to-meeting)
  const [withMeeting] = await getPool()
    .query<RowDataPacket[]>("SELECT DISTINCT lead_source, lead_id FROM crm_meetings WHERE deleted_at IS NULL AND lead_id IS NOT NULL AND status <> 'canceled'")
    .catch(() => [[] as RowDataPacket[]]);
  const met = new Set(withMeeting.map((r) => `${r.lead_source}:${r.lead_id}`));
  return bdes.map((b) => {
    const mine = leads.filter((l) => l.uid === b.id);
    const ms = meetings.filter((m) => Number(m.created_by) === b.id);
    const scheduled = ms.filter((m) => m.status !== "canceled").length;
    const completed = ms.filter((m) => m.outcome === "completed").length;
    const assigned = mine.length;
    return {
      id: b.id,
      name: b.name,
      leadsAssigned: assigned,
      contacted: mine.filter((l) => (CONTACTED_PLUS as readonly string[]).includes(l.status)).length,
      interested: mine.filter((l) => (INTERESTED_PLUS as readonly string[]).includes(l.status)).length,
      qualified: mine.filter((l) => (QUALIFIED_PLUS as readonly string[]).includes(l.status)).length,
      notInterested: mine.filter((l) => l.status === "not_interested").length,
      meetingsScheduled: scheduled,
      meetingsCompleted: completed,
      pendingMeetings: ms.filter((m) => m.status !== "canceled" && !m.outcome && Number(m.ahead) === 1).length,
      meetingConversion: pct(completed, scheduled),
      leadToMeeting: pct(mine.filter((l) => met.has(`${l.src}:${l.id}`)).length, assigned),
    };
  });
}

/** The BDM performance report, one row per BDM */
export async function bdmReport(f: ReportFilters): Promise<BdmRow[]> {
  const list = sourcesFor(f.source);
  const bdms = await people("bdm", f.employeeId);
  if (!bdms.length) return [];
  const ids = bdms.map((b) => b.id);
  const { start, end } = f.range;
  const s = utcSql(start);
  const e = utcSql(end);
  const src = srcSql("lead_source", list);
  const [meetings] = await getPool()
    .query<RowDataPacket[]>(
      `SELECT assigned_bdm_id, status, outcome, reschedule_count FROM crm_meetings
        WHERE deleted_at IS NULL AND assigned_bdm_id IN (?) AND start_time >= ? AND start_time < ?${src.sql}`,
      [ids, s, e, ...src.args]
    )
    .catch(() => [[] as RowDataPacket[]]);
  const qsrc = srcSql("lead_source", list);
  const [quotes] = await getPool()
    .query<RowDataPacket[]>(
      `SELECT created_by, status, amount, currency FROM crm_quotations
        WHERE deleted_at IS NULL AND created_by IN (?) AND quotation_date >= ? AND quotation_date <= ?${qsrc.sql}`,
      [ids, f.range.from, f.range.to, ...qsrc.args]
    )
    .catch(() => [[] as RowDataPacket[]]);
  // the leads each BDM handles: as their BDM, or assigned straight to them
  const leads = await leadsOf(ids, list, "both");
  const ownerOf = (l: { uid: number | null; bdm: number | null }) => (l.bdm && ids.includes(l.bdm) ? l.bdm : l.uid && ids.includes(l.uid) ? l.uid : null);
  // payments received on those leads in the period
  const keyOwner = new Map(leads.map((l) => [`${l.src}:${l.id}`, ownerOf(l)]));
  const [paid] = leads.length
    ? await getPool()
        .query<RowDataPacket[]>(
          `SELECT lead_source, lead_id, amount, currency FROM payment_links
            WHERE status IN ('paid', 'partially_paid') AND lead_id IS NOT NULL AND COALESCE(paid_at, created_at) >= ? AND COALESCE(paid_at, created_at) < ?`,
          [s, e]
        )
        .catch(() => [[] as RowDataPacket[]])
    : [[] as RowDataPacket[]];
  const inRange = (v: string | null) => Boolean(v && v >= s && v < e);
  return bdms.map((b) => {
    const ms = meetings.filter((m) => Number(m.assigned_bdm_id) === b.id);
    const qs = quotes.filter((q) => Number(q.created_by) === b.id);
    const mine = leads.filter((l) => ownerOf(l) === b.id);
    const won = mine.filter((l) => inRange(l.clientSince)).length;
    const completed = ms.filter((m) => m.outcome === "completed").length;
    const revenue = paid.filter((p) => keyOwner.get(`${p.lead_source}:${p.lead_id}`) === b.id).reduce((a, p) => a + Number(p.amount || 0), 0);
    return {
      id: b.id,
      name: b.name,
      meetingsAssigned: ms.length,
      meetingsCompleted: completed,
      meetingsRescheduled: ms.filter((m) => Number(m.reschedule_count || 0) > 0).length,
      quotationsSent: qs.length,
      quotationsApproved: qs.filter((q) => q.status === "approved").length,
      dealsWon: won,
      dealsLost: mine.filter((l) => l.status === "lost" && l.at >= start && l.at < end).length,
      businessGenerated: qs.filter((q) => q.status === "approved").reduce((a, q) => a + Number(q.amount || 0), 0),
      revenueCollected: Math.round(revenue * 100) / 100,
      meetingToDeal: pct(won, completed),
    };
  });
}

/* ---------------------------------------------------------------- sales overview (dashboards) */

export type SalesOverview = {
  incomingLeads: number;
  unassignedLeads: number;
  leadsAssigned: number;
  bdeCount: number;
  bdmCount: number;
  meetingsScheduled: number;
  meetingsCompleted: number;
  meetingsUpcoming: number;
  meetingsPendingAllocation: number;
  quotationsTotal: number;
  quotationsApproved: number;
  dealsWon: number;
  dealsLost: number;
  totalSalesValue: number;
  /** leads per BDE (assigned in the period) and meetings per BDM (in the period) */
  bdeDistribution: { name: string; count: number }[];
  bdmDistribution: { name: string; count: number }[];
};

/** The whole sales team in a period (Super Admin / Admin / Sales Head / Viewer dashboards) */
export async function salesOverview(range: Range): Promise<SalesOverview> {
  const pool = getPool();
  const s = utcSql(range.start);
  const e = utcSql(range.end);
  const keys = Object.keys(SOURCES) as EnquirySource[];
  const union = keys
    .map(
      (k) =>
        `SELECT status, assigned_user_id, assigned_bdm_id, assigned_to, created_at, COALESCE(assigned_at, created_at) AS at_time, DATE_FORMAT(client_since, '%Y-%m-%d %H:%i:%s') AS cs FROM \`${SOURCES[k].table}\``
    )
    .join(" UNION ALL ");
  const one = async (sql: string, args: unknown[] = []) => {
    const [r] = await pool.query<RowDataPacket[]>(sql, args).catch(() => [[] as RowDataPacket[]]);
    return r;
  };
  const [lead] = await one(
    `SELECT SUM(created_at >= ? AND created_at < ?) AS incoming,
            SUM(assigned_user_id IS NULL AND assigned_bdm_id IS NULL AND (assigned_to IS NULL OR assigned_to = '') AND status NOT IN ('won', 'lost', 'not_interested')) AS unassigned,
            SUM(assigned_user_id IS NOT NULL AND at_time >= ? AND at_time < ?) AS assigned,
            SUM(cs >= ? AND cs < ?) AS won,
            SUM(status = 'lost' AND at_time >= ? AND at_time < ?) AS lost
       FROM (${union}) t`,
    [range.start, range.end, range.start, range.end, s, e, range.start, range.end]
  );
  const [team] = await one("SELECT SUM(role = 'bde') AS bde, SUM(role = 'bdm') AS bdm FROM crm_users WHERE is_active = 1 AND deleted_at IS NULL");
  const [meet] = await one(
    `SELECT SUM(COALESCE(booked_at, created_at) >= ? AND COALESCE(booked_at, created_at) < ? AND status <> 'canceled') AS scheduled,
            SUM(outcome = 'completed' AND COALESCE(outcome_at, start_time) >= ? AND COALESCE(outcome_at, start_time) < ?) AS completed,
            SUM(status <> 'canceled' AND start_time > UTC_TIMESTAMP()) AS upcoming,
            SUM(assigned_bdm_id IS NULL AND status <> 'canceled' AND end_time >= UTC_TIMESTAMP()) AS pending
       FROM crm_meetings WHERE deleted_at IS NULL`,
    [s, e, s, e]
  );
  const [quote] = await one(
    "SELECT COUNT(*) AS n, SUM(status = 'approved') AS approved FROM crm_quotations WHERE deleted_at IS NULL AND quotation_date >= ? AND quotation_date <= ?",
    [range.from, range.to]
  );
  const [sales] = await one(
    "SELECT COALESCE(SUM(total_amount), 0) AS v FROM payment_links WHERE status IN ('paid', 'partially_paid') AND COALESCE(paid_at, created_at) >= ? AND COALESCE(paid_at, created_at) < ?",
    [s, e]
  );
  const bdeDist = await one(
    `SELECT u.name, COUNT(*) AS n FROM (${union}) t JOIN crm_users u ON u.id = t.assigned_user_id AND u.role = 'bde'
      WHERE t.at_time >= ? AND t.at_time < ? GROUP BY u.id, u.name ORDER BY n DESC`,
    [range.start, range.end]
  );
  const bdmDist = await one(
    `SELECT u.name, COUNT(*) AS n FROM crm_meetings m JOIN crm_users u ON u.id = m.assigned_bdm_id
      WHERE m.deleted_at IS NULL AND m.status <> 'canceled' AND m.start_time >= ? AND m.start_time < ? GROUP BY u.id, u.name ORDER BY n DESC`,
    [s, e]
  );
  const n = (v: unknown) => Number(v || 0);
  return {
    incomingLeads: n(lead?.incoming),
    unassignedLeads: n(lead?.unassigned),
    leadsAssigned: n(lead?.assigned),
    bdeCount: n(team?.bde),
    bdmCount: n(team?.bdm),
    meetingsScheduled: n(meet?.scheduled),
    meetingsCompleted: n(meet?.completed),
    meetingsUpcoming: n(meet?.upcoming),
    meetingsPendingAllocation: n(meet?.pending),
    quotationsTotal: n(quote?.n),
    quotationsApproved: n(quote?.approved),
    dealsWon: n(lead?.won),
    dealsLost: n(lead?.lost),
    totalSalesValue: n(sales?.v),
    bdeDistribution: bdeDist.map((r) => ({ name: String(r.name), count: n(r.n) })),
    bdmDistribution: bdmDist.map((r) => ({ name: String(r.name), count: n(r.n) })),
  };
}

/* ---------------------------------------------------------------- accountant dashboard */

export type AccountSummary = {
  received: number;
  pendingCount: number;
  pendingAmount: number;
  failedCount: number;
  partialCount: number;
  partialDue: number;
  refundedCount: number;
  refundedAmount: number;
  today: number;
  month: number;
};

/** Website payments and payment links together (USD figures as recorded) */
export async function accountSummary(tz: string): Promise<AccountSummary> {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: tz });
  const monthStart = `${today.slice(0, 8)}01`;
  const t0 = utcSql(dayStart(today, tz));
  const m0 = utcSql(dayStart(monthStart, tz));
  const set = `SELECT amount, total_amount, remaining_amount, status, paid_at, created_at FROM payments WHERE source IN ('website', 'online')
               UNION ALL SELECT amount, total_amount, remaining_amount, status, paid_at, created_at FROM payment_links`;
  const run = async (sql: string) => {
    const [r] = await getPool()
      .query<RowDataPacket[]>(
        `SELECT SUM(CASE WHEN status IN ('paid','partially_paid') THEN amount ELSE 0 END) AS received,
                SUM(status = 'pending') AS pending_n,
                SUM(CASE WHEN status = 'pending' THEN COALESCE(NULLIF(total_amount, 0), amount) ELSE 0 END) AS pending_v,
                SUM(status = 'failed') AS failed_n,
                SUM(status = 'partially_paid') AS partial_n,
                SUM(CASE WHEN status = 'partially_paid' THEN remaining_amount ELSE 0 END) AS partial_due,
                SUM(status = 'refunded') AS refunded_n,
                SUM(CASE WHEN status = 'refunded' THEN amount ELSE 0 END) AS refunded_v,
                SUM(CASE WHEN status IN ('paid','partially_paid') AND COALESCE(paid_at, created_at) >= ? THEN amount ELSE 0 END) AS today_v,
                SUM(CASE WHEN status IN ('paid','partially_paid') AND COALESCE(paid_at, created_at) >= ? THEN amount ELSE 0 END) AS month_v
           FROM (${sql}) p`,
        [t0, m0]
      )
      .catch(() => [[] as RowDataPacket[]]);
    return r[0];
  };
  const r = (await run(set)) || (await run("SELECT amount, total_amount, remaining_amount, status, paid_at, created_at FROM payments WHERE source IN ('website', 'online')"));
  const n = (v: unknown) => Number(v || 0);
  return {
    received: n(r?.received),
    pendingCount: n(r?.pending_n),
    pendingAmount: n(r?.pending_v),
    failedCount: n(r?.failed_n),
    partialCount: n(r?.partial_n),
    partialDue: n(r?.partial_due),
    refundedCount: n(r?.refunded_n),
    refundedAmount: n(r?.refunded_v),
    today: n(r?.today_v),
    month: n(r?.month_v),
  };
}

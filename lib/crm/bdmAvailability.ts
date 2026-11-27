import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";

/*
 * BDM availability, for the Sales Head when giving out meetings:
 *  - Away: switched off by the Sales Head or an Admin (leave, training…)
 *  - Busy: in a meeting right now, the next one starts within the hour, or 4+
 *    meetings still to come today (India time)
 *  - Available: otherwise
 * With each BDM's upcoming meetings, meetings left today and meetings this week.
 */

export type BdmLoad = {
  id: number;
  name: string;
  away: boolean;
  status: "available" | "busy" | "away";
  /** why Busy, in words */
  reason: string;
  inMeeting: boolean;
  nextStart: string | null;
  upcoming: number;
  leftToday: number;
  next7Days: number;
};

const BUSY_LEFT_TODAY = 4;

export async function bdmAvailability(): Promise<BdmLoad[]> {
  let rows: RowDataPacket[] = [];
  try {
    [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT u.id, u.name, COALESCE(u.is_available, 1) AS is_available,
              SUM(m.start_time <= UTC_TIMESTAMP() AND m.end_time > UTC_TIMESTAMP()) AS in_meeting,
              SUM(m.start_time > UTC_TIMESTAMP()) AS upcoming,
              SUM(m.start_time > UTC_TIMESTAMP() AND DATE(CONVERT_TZ(m.start_time, '+00:00', '+05:30')) = DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30'))) AS left_today,
              SUM(m.start_time > UTC_TIMESTAMP() AND m.start_time <= UTC_TIMESTAMP() + INTERVAL 7 DAY) AS next7,
              DATE_FORMAT(MIN(IF(m.start_time > UTC_TIMESTAMP(), m.start_time, NULL)), '%Y-%m-%dT%H:%i:%sZ') AS next_start
         FROM crm_users u
         LEFT JOIN crm_meetings m ON m.assigned_bdm_id = u.id AND m.deleted_at IS NULL AND m.status <> 'canceled' AND m.end_time > UTC_TIMESTAMP()
        WHERE u.role = 'bdm' AND u.is_active = 1 AND u.deleted_at IS NULL
        GROUP BY u.id, u.name, u.is_available
        ORDER BY u.name`
    );
  } catch {
    // before the database update (no is_available yet)
    [rows] = await getPool()
      .query<RowDataPacket[]>("SELECT id, name, 1 AS is_available, 0 AS in_meeting, 0 AS upcoming, 0 AS left_today, 0 AS next7, NULL AS next_start FROM crm_users WHERE role = 'bdm' AND is_active = 1 AND deleted_at IS NULL ORDER BY name")
      .catch(() => [[] as RowDataPacket[]]);
  }
  const now = Date.now();
  return rows.map((r) => {
    const away = Number(r.is_available) === 0;
    const inMeeting = Number(r.in_meeting || 0) > 0;
    const nextStart = r.next_start ? String(r.next_start) : null;
    const soon = nextStart ? new Date(nextStart).getTime() - now <= 60 * 60 * 1000 : false;
    const leftToday = Number(r.left_today || 0);
    const reason = inMeeting ? "In a meeting now" : soon ? "Next meeting within the hour" : leftToday >= BUSY_LEFT_TODAY ? `${leftToday} meetings left today` : "";
    return {
      id: Number(r.id),
      name: String(r.name),
      away,
      status: away ? "away" : reason ? "busy" : "available",
      reason: away ? "Marked away" : reason,
      inMeeting,
      nextStart,
      upcoming: Number(r.upcoming || 0),
      leftToday,
      next7Days: Number(r.next7 || 0),
    };
  });
}

/** Marks a BDM away (false) or available again (true). Returns false when it isn't an active BDM. */
export async function setBdmAvailable(bdmId: number, available: boolean) {
  const [res] = await getPool().query("UPDATE crm_users SET is_available = ? WHERE id = ? AND role = 'bdm' AND deleted_at IS NULL", [available ? 1 : 0, bdmId]);
  return Number((res as { affectedRows?: number }).affectedRows || 0) > 0;
}

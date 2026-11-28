import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { addAlerts, adminMembers, emailTeam, membersById, type TeamMember } from "@/lib/crm/alerts";
import { ENQUIRY_STATUS_LABEL, SOURCE_LABEL, enquiryCode, isEnquirySource, type EnquirySource, type EnquiryStatus } from "@/lib/crm/leadOptions";
import { SOURCES } from "@/lib/crm/data";
import { MEETING_NOTIFY_TO } from "@/lib/crm/meetingNotify";

/*
 * Timed team emails, checked every 5 minutes while the server runs:
 *  - Meeting reminder: about an hour before a meeting starts, the BDM taking it
 *    and the team member who scheduled it (nobody yet: the Admins and the Super Admin)
 *  - Follow-up overdue: the day after a lead's next follow-up date has passed
 *    (set on the lead, or copied from the meeting notes), its BDE/assignee and
 *    its BDM; for a meeting not tied to a lead, the note's writer and the BDM
 *    taking the meeting (nobody: the Sales Head, the Admins and the Super Admin)
 *  - Follow-ups today: from 9 AM India time, each BDE/BDM gets one email listing
 *    their leads whose next follow-up date is today
 *  - Meeting needs a BDM: a meeting the client booked themselves (website or
 *    Calendly) that still has no BDM 5 minutes later → the Sales Head and the
 *    Admins (info@ and the meetings inbox already got the booking email)
 * Each email and CRM notification goes out once: crm_sent_reminders keeps a key
 * for each one sent (a rescheduled meeting or a new follow-up date gets a new key,
 * so it is reminded again). Set TEAM_REMINDERS=off to switch these off.
 */

const PLACEHOLDER_EMAIL = "client@booking";
const REMIND_MINUTES = 60;
/** follow-ups that passed more than this many days ago are not sent (no flood of old ones) */
const FOLLOW_UP_WINDOW_DAYS = 7;

let tableReady = false;
async function ensureTable() {
  if (tableReady) return;
  await getPool().query(`CREATE TABLE IF NOT EXISTS crm_sent_reminders (
    id       INT UNSIGNED NOT NULL AUTO_INCREMENT,
    ref_key  VARCHAR(190) NOT NULL,
    kind     VARCHAR(40)  NOT NULL DEFAULT '',
    sent_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_ref_key (ref_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  tableReady = true;
}

/** Takes the key for this reminder; false when it was already sent (also by another server) */
async function claim(key: string, kind: string) {
  const [res] = await getPool().query("INSERT IGNORE INTO crm_sent_reminders (ref_key, kind) VALUES (?, ?)", [key.slice(0, 190), kind]);
  return Number((res as { affectedRows?: number }).affectedRows || 0) > 0;
}

const fmt = (iso: string, tz: string) => {
  try {
    return new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  } catch {
    return new Date(iso).toUTCString();
  }
};
const istTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) + " IST";
/** Today's date in India, YYYY-MM-DD (the team works from Pune) */
const todayIst = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const prettyDate = (ymd: string) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });
};
const locationOf = (type: unknown, text: unknown) => {
  const t = String(type || "").toLowerCase();
  const kind = t.includes("google") ? "Google Meet" : t.includes("zoom") ? "Zoom" : t.includes("teams") ? "Microsoft Teams" : t.includes("phone") || t.includes("call") ? "Phone call" : t === "physical" ? "In person" : "";
  return [kind, String(text || "")].filter(Boolean).join(" · ");
};
const clientEmail = (v: unknown) => (v && String(v) !== PLACEHOLDER_EMAIL ? String(v) : "");
const meetingHref = (id: number) => `/crm/meetings?open=${id}`;

/** The given accounts that are still active; nobody → the Admins and the Super Admin */
async function peopleOr(ids: (number | null | undefined)[]): Promise<TeamMember[]> {
  const list = await membersById(ids.map((n) => Number(n || 0)));
  return list.length ? list : adminMembers();
}

/* ---------------------------------------------------------------- meeting reminders */

async function meetingReminders() {
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT id, event_name, DATE_FORMAT(start_time, '%Y-%m-%dT%H:%i:%sZ') AS start_iso, invitee_name, invitee_email, invitee_phone,
            invitee_timezone, location_type, location_text, join_url, created_by, assigned_bdm_id, lead_source, lead_id
       FROM crm_meetings
      WHERE deleted_at IS NULL AND status <> 'canceled' AND outcome IS NULL
        AND start_time > UTC_TIMESTAMP() AND start_time <= UTC_TIMESTAMP() + INTERVAL ${REMIND_MINUTES} MINUTE
      ORDER BY start_time`
  );
  for (const m of rows) {
    const id = Number(m.id);
    const start = String(m.start_iso);
    if (!(await claim(`meeting:${id}:${start}`, "meeting_reminder"))) continue;
    const to = await peopleOr([m.assigned_bdm_id, m.created_by]);
    if (!to.length) continue;
    const client = String(m.invitee_name || clientEmail(m.invitee_email) || "a client");
    const minutes = Math.max(1, Math.round((new Date(start).getTime() - Date.now()) / 60_000));
    const tz = m.invitee_timezone && !/^(UTC|Etc\/|GMT)/i.test(String(m.invitee_timezone)) ? String(m.invitee_timezone) : "";
    const leadId = Number(m.lead_id || 0);
    await addAlerts(
      to.map((t) => t.id),
      { kind: "meeting_reminder", title: `Meeting in ${minutes} min: ${client}`, sub: `${String(m.event_name || "Strategy Call")} · ${istTime(start)}`, href: meetingHref(id) }
    );
    await emailTeam(to, {
      subject: `Reminder: meeting with ${client} in ${minutes} minutes | Quickupp CRM`,
      tag: "MEETING REMINDER",
      color: "#f59e0b",
      heading: `Your meeting with ${client} starts in ${minutes} minutes`,
      intro: "Open the meeting in the CRM to read the client's details, the BDE's remarks and the earlier history before you join.",
      rows: [
        ["Client", String(m.invitee_name || "")],
        ["Email", clientEmail(m.invitee_email)],
        ["Phone", String(m.invitee_phone || "")],
        ["Meeting", String(m.event_name || "Strategy Call")],
        ["Time (India)", istTime(start)],
        ["Time (US Eastern)", fmt(start, "America/New_York")],
        ["Client's time", tz && tz !== "America/New_York" && tz !== "Asia/Kolkata" ? fmt(start, tz) : ""],
        ["Location", locationOf(m.location_type, m.location_text)],
        ["Join link", String(m.join_url || "")],
        ["Lead", leadId && isEnquirySource(m.lead_source) ? enquiryCode(m.lead_source, leadId) : ""],
      ],
      cta: { label: "Open the meeting", href: meetingHref(id) },
    });
  }
}

/* ---------------------------------------------------------------- follow-ups overdue */

async function followUpReminders() {
  const today = todayIst();
  const oldest = todayIst(-FOLLOW_UP_WINDOW_DAYS);
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT n.id, n.meeting_id, n.user_id, n.user_name, n.details, m.event_name, m.invitee_name, m.invitee_email, m.invitee_phone,
            m.assigned_bdm_id, m.lead_source, m.lead_id
       FROM crm_meeting_notes n JOIN crm_meetings m ON m.id = n.meeting_id
      WHERE m.deleted_at IS NULL AND m.lead_id IS NULL AND n.details LIKE '%followUpDate%'
      ORDER BY n.id DESC`
  );
  const seenMeetings = new Set<number>();
  for (const n of rows) {
    const meetingId = Number(n.meeting_id);
    let details: Record<string, unknown> = {};
    try {
      details = JSON.parse(String(n.details || "{}"));
    } catch {}
    const due = typeof details.followUpDate === "string" ? details.followUpDate.trim() : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) continue;
    // only the latest note with a follow-up date counts for each meeting
    if (seenMeetings.has(meetingId)) continue;
    seenMeetings.add(meetingId);
    if (!(due < today && due >= oldest)) continue;
    if (!(await claim(`followup:${Number(n.id)}:${due}`, "follow_up_overdue"))) continue;

    const to = await peopleOr([n.user_id, n.assigned_bdm_id]);
    if (!to.length) continue;
    const client = String(n.invitee_name || clientEmail(n.invitee_email) || "a client");
    const leadId = Number(n.lead_id || 0);
    const nextSteps = typeof details.nextSteps === "string" ? details.nextSteps.slice(0, 600) : "";
    await addAlerts(
      to.map((t) => t.id),
      { kind: "follow_up_overdue", title: `Follow-up overdue: ${client}`, sub: `Was due ${prettyDate(due)} · note by ${String(n.user_name || "team")}`, href: meetingHref(meetingId) }
    );
    await emailTeam(to, {
      subject: `Follow-up overdue: ${client} | Quickupp CRM`,
      tag: "FOLLOW-UP OVERDUE",
      color: "#dc2626",
      heading: `The follow-up with ${client} is overdue`,
      intro: "The follow-up date in the meeting notes has passed. Contact the client, then add a new note with the next follow-up date.",
      rows: [
        ["Client", String(n.invitee_name || "")],
        ["Email", clientEmail(n.invitee_email)],
        ["Phone", String(n.invitee_phone || "")],
        ["Meeting", String(n.event_name || "Strategy Call")],
        ["Follow-up date", prettyDate(due)],
        ["Next steps", nextSteps],
        ["Note by", String(n.user_name || "")],
        ["Lead", leadId && isEnquirySource(n.lead_source) ? enquiryCode(n.lead_source, leadId) : ""],
      ],
      cta: { label: "Open the meeting", href: meetingHref(meetingId) },
    });
  }
}

/* the leads whose next follow-up date has passed (not Won, Lost or Not Interested) */
async function leadFollowUpReminders() {
  const today = todayIst();
  const oldest = todayIst(-FOLLOW_UP_WINDOW_DAYS);
  for (const source of Object.keys(SOURCES) as EnquirySource[]) {
    const [rows] = await getPool()
      .query<RowDataPacket[]>(
        `SELECT id, full_name, email, phone, company_name, status, remarks, assigned_user_id, assigned_bdm_id, DATE_FORMAT(next_follow_up, '%Y-%m-%d') AS due
           FROM \`${SOURCES[source].table}\`
          WHERE next_follow_up < ? AND next_follow_up >= ? AND status NOT IN ('won', 'lost', 'not_interested')`,
        [today, oldest]
      )
      .catch(() => [[] as RowDataPacket[]]);
    for (const l of rows) {
      const id = Number(l.id);
      const due = String(l.due);
      if (!(await claim(`followup-lead:${source}:${id}:${due}`, "follow_up_overdue"))) continue;
      const to = await peopleOr([l.assigned_user_id, l.assigned_bdm_id]);
      if (!to.length) continue;
      const name = String(l.full_name || "a lead");
      const href = `/crm/enquiries?open=${encodeURIComponent(`${source}:${id}`)}`;
      await addAlerts(
        to.map((t) => t.id),
        { kind: "follow_up_overdue", title: `Follow-up overdue: ${name}`, sub: `${enquiryCode(source, id)} · was due ${prettyDate(due)}`, href }
      );
      await emailTeam(to, {
        subject: `Follow-up overdue: ${name} | Quickupp CRM`,
        tag: "FOLLOW-UP OVERDUE",
        color: "#dc2626",
        heading: `The follow-up with ${name} is overdue`,
        intro: "The lead's next follow-up date has passed. Contact the client, then set the next follow-up date on the lead.",
        rows: [
          ["Lead", `${enquiryCode(source, id)} · ${SOURCE_LABEL[source]}`],
          ["Client", name],
          ["Company", String(l.company_name || "")],
          ["Email", String(l.email || "")],
          ["Phone", String(l.phone || "")],
          ["Status", ENQUIRY_STATUS_LABEL[l.status as EnquiryStatus] || String(l.status || "")],
          ["Follow-up date", prettyDate(due)],
          ["Remarks", String(l.remarks || "").slice(0, 600)],
        ],
        cta: { label: "Open the lead", href },
      });
    }
  }
}

/* ---------------------------------------------------------------- today's follow-ups */

/** Hour of the day in India (0-23) */
const istHour = () => Number(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata", hour: "numeric", hourCycle: "h23" }));

/* each BDE/BDM: one email listing their leads to follow up today (sent once a day, from 9 AM IST) */
async function followUpsToday() {
  if (istHour() < 9) return;
  const today = todayIst();
  const byPerson = new Map<number, { code: string; line: string }[]>();
  for (const source of Object.keys(SOURCES) as EnquirySource[]) {
    const [rows] = await getPool()
      .query<RowDataPacket[]>(
        `SELECT id, full_name, phone, company_name, status, assigned_user_id, assigned_bdm_id
           FROM \`${SOURCES[source].table}\`
          WHERE next_follow_up = ? AND status NOT IN ('won', 'lost', 'not_interested')`,
        [today]
      )
      .catch(() => [[] as RowDataPacket[]]);
    for (const l of rows) {
      const code = enquiryCode(source, Number(l.id));
      const status = ENQUIRY_STATUS_LABEL[l.status as EnquiryStatus] || String(l.status || "");
      const line = [String(l.full_name || "—"), String(l.company_name || ""), String(l.phone || ""), status].filter(Boolean).join(" · ");
      for (const who of new Set([Number(l.assigned_user_id || 0), Number(l.assigned_bdm_id || 0)].filter(Boolean))) {
        byPerson.set(who, [...(byPerson.get(who) || []), { code, line }]);
      }
    }
  }
  if (!byPerson.size) return;
  const people = await membersById([...byPerson.keys()]);
  for (const p of people) {
    if (!(await claim(`followups-today:${p.id}:${today}`, "follow_up_today"))) continue;
    const list = byPerson.get(p.id) || [];
    const n = list.length;
    await addAlerts([p.id], { kind: "follow_up_today", title: `${n} follow-up${n === 1 ? "" : "s"} today`, sub: list.slice(0, 3).map((x) => x.code).join(", ") + (n > 3 ? ` and ${n - 3} more` : ""), href: "/crm/follow-ups?tab=today" });
    await emailTeam([p], {
      subject: `Your follow-ups today: ${n} lead${n === 1 ? "" : "s"} | Quickupp CRM`,
      tag: "FOLLOW-UPS TODAY",
      color: "#4f46e5",
      heading: `${n} lead${n === 1 ? " is" : "s are"} due for a follow-up today`,
      intro: "Contact each of them today, add your remarks on the lead and set the next follow-up date.",
      rows: list.slice(0, 40).map((x) => [x.code, x.line] as [string, string]),
      cta: { label: "Open today's follow-ups", href: "/crm/follow-ups?tab=today" },
    });
  }
}

/* ---------------------------------------------------------------- meetings without a BDM */

/* a meeting the client booked themselves, still without a BDM 5 minutes later: the Sales Head and the Admins */
async function meetingsNeedingBdm() {
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT id, event_name, DATE_FORMAT(start_time, '%Y-%m-%dT%H:%i:%sZ') AS start_iso, invitee_name, invitee_email, invitee_phone, location_type, location_text
       FROM crm_meetings
      WHERE deleted_at IS NULL AND status <> 'canceled' AND outcome IS NULL AND assigned_bdm_id IS NULL AND created_by IS NULL
        AND start_time > UTC_TIMESTAMP()
        AND booked_at IS NOT NULL AND booked_at <= UTC_TIMESTAMP() - INTERVAL 5 MINUTE AND booked_at >= UTC_TIMESTAMP() - INTERVAL 2 DAY
        AND invitee_email <> ?
      ORDER BY start_time`,
    [PLACEHOLDER_EMAIL]
  );
  if (!rows.length) return;
  const team = await adminMembers();
  const booked = new Set(MEETING_NOTIFY_TO.map((e) => e.toLowerCase()));
  for (const m of rows) {
    const id = Number(m.id);
    if (!(await claim(`meeting-nobdm:${id}`, "meeting_needs_bdm"))) continue;
    const client = String(m.invitee_name || clientEmail(m.invitee_email) || "a client");
    const start = String(m.start_iso);
    await addAlerts(
      team.map((t) => t.id),
      { kind: "meeting_needs_bdm", title: `Assign a BDM: meeting with ${client}`, sub: `${String(m.event_name || "Strategy Call")} · ${istTime(start)}`, href: meetingHref(id) }
    );
    await emailTeam(team.filter((t) => !booked.has(t.email.trim().toLowerCase())), {
      subject: `Assign a BDM: meeting with ${client} | Quickupp CRM`,
      tag: "ASSIGN A BDM",
      color: "#f59e0b",
      heading: `${client} booked a meeting: it has no BDM yet`,
      intro: "The client booked this meeting themselves. Open it in the CRM and assign the BDM who will take it.",
      rows: [
        ["Client", String(m.invitee_name || "")],
        ["Email", clientEmail(m.invitee_email)],
        ["Phone", String(m.invitee_phone || "")],
        ["Meeting", String(m.event_name || "Strategy Call")],
        ["Time (India)", istTime(start)],
        ["Time (US Eastern)", fmt(start, "America/New_York")],
        ["Location", locationOf(m.location_type, m.location_text)],
      ],
      cta: { label: "Assign a BDM", href: meetingHref(id) },
    });
  }
}

/* ---------------------------------------------------------------- the 5-minute run */

declare global {
  var __qsTeamReminderTimer: ReturnType<typeof setInterval> | undefined;
  var __qsTeamReminderBusy: boolean | undefined;
}

export async function runTeamRemindersOnce() {
  if (globalThis.__qsTeamReminderBusy) return;
  globalThis.__qsTeamReminderBusy = true;
  try {
    await ensureTable();
    await meetingReminders().catch((err) => console.error("[team reminders] meeting reminders failed:", err));
    await followUpReminders().catch((err) => console.error("[team reminders] follow-up reminders failed:", err));
    await leadFollowUpReminders().catch((err) => console.error("[team reminders] lead follow-up reminders failed:", err));
    await followUpsToday().catch((err) => console.error("[team reminders] today's follow-ups failed:", err));
    await meetingsNeedingBdm().catch((err) => console.error("[team reminders] meetings without a BDM failed:", err));
  } finally {
    globalThis.__qsTeamReminderBusy = false;
  }
}

/** Starts the meeting-reminder and follow-up check (called once when the server starts) */
export function startTeamReminderSchedule() {
  if (globalThis.__qsTeamReminderTimer || process.env.TEAM_REMINDERS === "off") return;
  const tick = () => void runTeamRemindersOnce().catch((err) => console.error("[team reminders] run failed:", err));
  setTimeout(tick, 3 * 60 * 1000); // first check a few minutes after start
  globalThis.__qsTeamReminderTimer = setInterval(tick, 5 * 60 * 1000);
}

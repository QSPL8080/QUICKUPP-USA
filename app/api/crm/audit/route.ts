import { getUserFor } from "@/lib/crm/auth";
import { readJson } from "@/lib/enquiry";
import { audit } from "@/lib/crm/audit";
import { ACTIVITY_ACTIONS, AUDIT_ACTIONS, deleteLog, type LogFilters } from "@/lib/crm/auditLog";
import { viewerTimeZone } from "@/lib/crm/crmTime";
import { getPool } from "@/lib/db";
import type { RowDataPacket } from "mysql2/promise";

export const dynamic = "force-dynamic";

/*
 * Audit Log (Super Admin only).
 * DELETE { kind: "actions" | "activity", ids: [...], confirm: "DELETE" }
 *          → deletes the entries picked (up to 500 at a time)
 * DELETE { kind, all: true, filters: { user, action, from, to, q }, confirm: "DELETE" }
 *          → deletes every entry that matches the filters (all of them without filters)
 * Payment and payment-link activity is always kept (the payments pages read a
 * payment's history from it). The deletion itself is written to the audit log.
 */

const MAX_IDS = 500;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TAB = { actions: "Important actions", activity: "All activity" } as const;

export async function DELETE(request: Request) {
  const me = await getUserFor("audit");
  if (!me || me.role !== "super_admin") return Response.json({ ok: false, error: "Only the Super Admin can delete audit log entries." }, { status: 403 });
  const body = await readJson(request);
  if (body?.confirm !== "DELETE") return Response.json({ ok: false, error: "Type DELETE to confirm." }, { status: 400 });
  const kind = body?.kind === "activity" ? "activity" : body?.kind === "actions" ? "actions" : null;
  if (!kind) return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });

  const tz = await viewerTimeZone();
  const f: LogFilters = { kind, tz };
  let ids: number[] | undefined;
  let note = "";
  if (body?.all === true) {
    const raw = (body.filters && typeof body.filters === "object" ? body.filters : {}) as Record<string, unknown>;
    const actions = kind === "activity" ? ACTIVITY_ACTIONS : AUDIT_ACTIONS;
    const user = String(raw.user ?? "");
    const action = String(raw.action ?? "");
    const from = String(raw.from ?? "");
    const to = String(raw.to ?? "");
    const q = String(raw.q ?? "").trim().slice(0, 100);
    if (/^\d{1,10}$/.test(user)) f.userId = Number(user);
    if (actions.some(([k]) => k === action)) f.action = action;
    if (DATE_RE.test(from)) f.from = from;
    if (DATE_RE.test(to)) f.to = to;
    if (q) f.q = q;
    let who = "";
    if (f.userId) {
      const [u] = await getPool().query<RowDataPacket[]>("SELECT name FROM crm_users WHERE id = ?", [f.userId]).catch(() => [[] as RowDataPacket[]]);
      who = String(u[0]?.name || `team member #${f.userId}`);
    }
    const parts = [
      who ? `by ${who}` : "",
      f.action ? `action ${actions.find(([k]) => k === f.action)?.[1]}` : "",
      f.from || f.to ? `dates ${f.from || "…"} to ${f.to || "…"}` : "",
      f.q ? `search "${f.q}"` : "",
    ].filter(Boolean);
    note = parts.length ? `every entry matching ${parts.join(", ")}` : "every entry";
  } else {
    if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > MAX_IDS) return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
    const set = new Set<number>();
    for (const raw of body.ids) {
      const m = /^[al]?(\d{1,12})$/.exec(String(raw));
      if (!m || Number(m[1]) <= 0) return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
      set.add(Number(m[1]));
    }
    ids = [...set];
    note = "selected entries";
  }

  try {
    const { deleted, kept } = await deleteLog(f, ids);
    if (deleted) {
      await audit(me, "audit_delete", kind === "activity" ? "activity_log" : "audit_log", null, `Deleted ${deleted} ${deleted === 1 ? "entry" : "entries"} from ${TAB[kind]} (${note})${kept ? `; ${kept} payment ${kept === 1 ? "entry" : "entries"} kept` : ""}`);
    }
    return Response.json({ ok: true, deleted, kept });
  } catch (err) {
    console.error("[audit] delete failed:", err);
    return Response.json({ ok: false, error: "Couldn't delete the entries. Please try again." }, { status: 500 });
  }
}

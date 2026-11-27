import { getPool } from "@/lib/db";
import { CONFIGURABLE_AREAS, defaultActions, defaultCanAccess, ROLES, type CrmArea, type PermAction, type PermOverrides } from "@/lib/crm/roles";

/*
 * Permissions the Super Admin sets per role (Permissions page). Each row of
 * crm_role_permissions switches one thing for one role:
 *  - "view": the tab on or off (a role can be given a tab it doesn't have, or lose one)
 *  - "add" / "edit" / "delete": switched off (a role never gets an action its
 *    role can't do; see defaultActions in lib/crm/roles)
 * No row: the role's normal access. The Super Admin's own access never changes.
 * Read on every signed-in request (kept for 15 seconds), and checked again in
 * proxy.ts for every change sent to the CRM's API.
 */

const TTL_MS = 15_000;
type Cache = Map<string, { at: number; perm: PermOverrides }>;
declare global {
  var __qsPermCache: Cache | undefined;
}
const cache = (): Cache => (globalThis.__qsPermCache ||= new Map());

const ACTIONS: readonly PermAction[] = ["view", "add", "edit", "delete"];
const isArea = (v: unknown): v is CrmArea => typeof v === "string" && (CONFIGURABLE_AREAS as readonly string[]).includes(v);
const isAction = (v: unknown): v is PermAction => typeof v === "string" && (ACTIONS as readonly string[]).includes(v);

let tableReady = false;
async function ensureTable() {
  if (tableReady) return;
  await getPool().query(`CREATE TABLE IF NOT EXISTS crm_role_permissions (
    role        VARCHAR(20)  NOT NULL,
    area        VARCHAR(30)  NOT NULL,
    action      VARCHAR(10)  NOT NULL,
    allowed     TINYINT(1)   NOT NULL,
    updated_by  INT UNSIGNED NULL,
    updated_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (role, area, action)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  tableReady = true;
}

/** What the Super Admin changed for this role (empty when nothing). Never throws. */
export async function overridesFor(role: string): Promise<PermOverrides> {
  if (role === "super_admin") return {};
  const hit = cache().get(role);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.perm;
  const perm: PermOverrides = {};
  try {
    const [rows] = await getPool().query("SELECT area, action, allowed FROM crm_role_permissions WHERE role = ?", [role]);
    for (const r of rows as { area: string; action: string; allowed: number }[]) {
      if (!isArea(r.area) || !isAction(r.action)) continue;
      (perm[r.area] ||= {})[r.action] = Number(r.allowed) === 1;
    }
  } catch {
    // the table isn't there yet (the database update hasn't run): normal access
  }
  cache().set(role, { at: Date.now(), perm });
  return perm;
}

export type PermissionMatrix = {
  role: string;
  areas: {
    area: CrmArea;
    /** the tab, as set now, and as the role has it out of the box */
    view: boolean;
    viewDefault: boolean;
    /** add/edit/delete: null when the role can never do it here */
    add: boolean | null;
    edit: boolean | null;
    delete: boolean | null;
  }[];
};

/** Every role (but the Super Admin) with its tabs and actions as set now, for the Permissions page */
export async function permissionMatrix(): Promise<PermissionMatrix[]> {
  await ensureTable();
  cache().clear();
  const out: PermissionMatrix[] = [];
  for (const role of ROLES) {
    if (role === "super_admin") continue;
    const perm = await overridesFor(role);
    out.push({
      role,
      areas: CONFIGURABLE_AREAS.map((area) => {
        const d = defaultActions(role, area);
        const set = perm[area] || {};
        const viewDefault = defaultCanAccess(role, area);
        const act = (a: "add" | "edit" | "delete") => (role === "viewer" || !d[a] ? null : set[a] !== false);
        return { area, view: typeof set.view === "boolean" ? set.view : viewDefault, viewDefault, add: act("add"), edit: act("edit"), delete: act("delete") };
      }),
    });
  }
  return out;
}

/**
 * Saves one switch for one role. A switch put back to the role's normal access
 * removes the row. Returns false when the change isn't allowed.
 */
export async function setPermission(role: string, area: string, action: string, allowed: boolean, byId: number) {
  if (role === "super_admin" || !(ROLES as readonly string[]).includes(role) || !isArea(area) || !isAction(action)) return false;
  if (action !== "view" && (role === "viewer" || !defaultActions(role, area)[action])) return false;
  await ensureTable();
  const normal = action === "view" ? defaultCanAccess(role, area) : true;
  if (allowed === normal) {
    await getPool().query("DELETE FROM crm_role_permissions WHERE role = ? AND area = ? AND action = ?", [role, area, action]);
  } else {
    await getPool().query(
      "INSERT INTO crm_role_permissions (role, area, action, allowed, updated_by) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE allowed = VALUES(allowed), updated_by = VALUES(updated_by)",
      [role, area, action, allowed ? 1 : 0, byId]
    );
  }
  cache().delete(role);
  return true;
}

/** Puts a role back to its normal access (every switch removed) */
export async function resetRole(role: string) {
  if (role === "super_admin" || !(ROLES as readonly string[]).includes(role)) return false;
  await ensureTable();
  await getPool().query("DELETE FROM crm_role_permissions WHERE role = ?", [role]);
  cache().delete(role);
  return true;
}

/*
 * The CRM API paths and the tab each belongs to, for proxy.ts: a change sent
 * there needs that tab's add (POST to the list), edit (POST to a sub-path, PUT,
 * PATCH) or delete (DELETE) to be switched on for the role.
 */
const API_AREAS: [RegExp, CrmArea][] = [
  [/^\/api\/crm\/enquiries\/attachments/, "leads"],
  [/^\/api\/crm\/enquiries/, "leads"],
  [/^\/api\/crm\/followups/, "followups"],
  [/^\/api\/crm\/meetings/, "meetings"],
  [/^\/api\/crm\/quotations/, "quotations"],
  [/^\/api\/crm\/payment-links/, "payments"],
  [/^\/api\/crm\/payments/, "payments"],
  [/^\/api\/crm\/accounting/, "accounting"],
  [/^\/api\/crm\/blogs/, "blogs"],
  [/^\/api\/crm\/jobs/, "jobs"],
  [/^\/api\/crm\/applications/, "applications"],
  [/^\/api\/crm\/users/, "users"],
];

/** The tab and action a CRM API request needs, or null when it isn't one the Super Admin can switch off */
export function apiNeeds(path: string, method: string): { area: CrmArea; action: Exclude<PermAction, "view"> } | null {
  const hit = API_AREAS.find(([re]) => re.test(path));
  if (!hit) return null;
  const m = method.toUpperCase();
  if (m === "DELETE") return { area: hit[1], action: "delete" };
  if (m === "PUT" || m === "PATCH") return { area: hit[1], action: "edit" };
  if (m === "POST") {
    // POST to the list itself makes a new record (and so does scheduling a meeting); to a sub-path (send, notes, assign…) it changes one
    if (/^\/api\/crm\/meetings\/(create|scheduling-link)\/?$/.test(path)) return { area: hit[1], action: "add" };
    if (/^\/api\/crm\/accounting\/(invoices|refunds)\/?$/.test(path)) return { area: hit[1], action: "add" };
    const root = path.replace(/\/+$/, "").split("/").length <= 4;
    return { area: hit[1], action: root ? "add" : "edit" };
  }
  return null;
}

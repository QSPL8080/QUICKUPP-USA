import { getUserFor } from "@/lib/crm/auth";
import { readJson } from "@/lib/enquiry";
import { permissionMatrix, resetRole, setPermission } from "@/lib/crm/permissions";
import { AREA_LABEL, roleName, type CrmArea } from "@/lib/crm/roles";
import { audit } from "@/lib/crm/audit";

export const dynamic = "force-dynamic";

/*
 * Permissions (Super Admin only)
 *   GET                                     → every role's tabs and actions
 *   POST { role, area, action, allowed }    → switch one on or off
 *   POST { role, reset: true }              → put a role back to its normal access
 * Each change is in the audit log; the team member's next click uses it.
 */
const ACTION_WORD: Record<string, string> = { view: "open the tab", add: "add", edit: "edit", delete: "delete" };

export async function GET() {
  const user = await getUserFor("permissions");
  if (!user) return Response.json({ ok: false, error: "Only the Super Admin manages permissions." }, { status: 403 });
  return Response.json({ ok: true, roles: await permissionMatrix() });
}

export async function POST(request: Request) {
  const user = await getUserFor("permissions");
  if (!user) return Response.json({ ok: false, error: "Only the Super Admin manages permissions." }, { status: 403 });
  const body = await readJson(request);
  const role = String(body?.role || "");
  if (!body || !role) return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
  if (body.reset === true) {
    if (!(await resetRole(role))) return Response.json({ ok: false, error: "That role can't be changed." }, { status: 400 });
    await audit(user, "permission_change", "role", role, `${roleName(role)}: back to the normal access`);
    return Response.json({ ok: true, roles: await permissionMatrix() });
  }
  const area = String(body.area || "");
  const action = String(body.action || "");
  if (typeof body.allowed !== "boolean") return Response.json({ ok: false, error: "Invalid request." }, { status: 400 });
  if (!(await setPermission(role, area, action, body.allowed, user.id))) return Response.json({ ok: false, error: "That switch can't be changed for this role." }, { status: 400 });
  await audit(user, "permission_change", "role", role, `${roleName(role)}: ${body.allowed ? "may" : "may not"} ${ACTION_WORD[action] || action} in ${AREA_LABEL[area as CrmArea] || area}`, {
    after: { area, action, allowed: body.allowed },
  });
  return Response.json({ ok: true, roles: await permissionMatrix() });
}

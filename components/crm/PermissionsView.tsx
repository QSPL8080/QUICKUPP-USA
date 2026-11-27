"use client";

import { useState } from "react";
import { useFeedback } from "@/components/crm/Feedback";
import { AREA_LABEL, ROLE_ACCESS, roleName, type CrmArea, type CrmRole } from "@/lib/crm/roles";

type AreaRow = { area: CrmArea; view: boolean; viewDefault: boolean; add: boolean | null; edit: boolean | null; delete: boolean | null };
type RoleMatrix = { role: string; areas: AreaRow[] };

/*
 * The Super Admin's permission switches: for each role, which tabs it opens and
 * whether it may add, edit or delete there. A dash means the role can never do
 * that there. Each switch saves at once and is in the audit log.
 */
export default function PermissionsView({ initial }: { initial: RoleMatrix[] }) {
  const { toast, confirm } = useFeedback();
  const [roles, setRoles] = useState(initial);
  const [role, setRole] = useState(initial[0]?.role || "admin");
  const [busy, setBusy] = useState("");
  const cur = roles.find((r) => r.role === role);

  const post = async (body: Record<string, unknown>, key: string) => {
    setBusy(key);
    const res = await fetch("/api/crm/permissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy("");
    if (!res?.ok || !json.ok) {
      toast(json.error || "Couldn't save. Please try again.", "error");
      return false;
    }
    setRoles(json.roles || roles);
    return true;
  };

  const flip = async (area: CrmArea, action: "view" | "add" | "edit" | "delete", allowed: boolean) => {
    if (await post({ role, area, action, allowed }, `${area}:${action}`)) {
      toast(`${roleName(role)}: ${allowed ? "allowed" : "not allowed"} to ${action === "view" ? "open" : action} ${AREA_LABEL[area]}`);
    }
  };

  const reset = async () => {
    const ok = await confirm({ title: `Put ${roleName(role)} back to its normal access?`, message: "Every switch you changed for this role goes back to how the role works out of the box.", confirmLabel: "Reset" });
    if (ok && (await post({ role, reset: true }, "reset"))) toast(`${roleName(role)} is back to its normal access`);
  };

  const sw = (on: boolean | null, area: CrmArea, action: "view" | "add" | "edit" | "delete", disabled?: boolean) =>
    on === null ? (
      <span className="crm-muted" title="This role can never do this here">
        —
      </span>
    ) : (
      <label className="crm-switch" title={on ? "Allowed: click to switch off" : "Not allowed: click to switch on"}>
        <input type="checkbox" checked={on} disabled={disabled || busy === `${area}:${action}`} onChange={(e) => flip(area, action, e.target.checked)} />
        <span className="crm-switch-track" aria-hidden="true" />
        <span className="crm-sr-only">
          {action} {AREA_LABEL[area]}
        </span>
      </label>
    );

  const changed = cur?.areas.some((a) => a.view !== a.viewDefault || a.add === false || a.edit === false || a.delete === false);

  return (
    <div className="crm-perm">
      <div className="crm-payments-tabs" style={{ marginBottom: "1rem", flexWrap: "wrap" }}>
        {roles.map((r) => (
          <button key={r.role} type="button" className={`crm-payments-tab ${role === r.role ? "is-active" : ""}`} onClick={() => setRole(r.role)}>
            <span>{roleName(r.role)}</span>
          </button>
        ))}
      </div>
      {cur && (
        <div className="crm-card crm-card-flush">
          <div className="crm-card-head" style={{ padding: "14px 16px 0" }}>
            <div>
              <h2 className="crm-card-title">{roleName(cur.role)}</h2>
              <p className="crm-muted" style={{ margin: "2px 0 0", fontSize: 13 }}>
                {ROLE_ACCESS[cur.role as CrmRole]}
              </p>
            </div>
            <button type="button" className="crm-act crm-act-ghost crm-act-sm" disabled={!changed || busy === "reset"} onClick={reset}>
              Reset to normal access
            </button>
          </div>
          <table className="crm-table crm-perm-table">
            <thead>
              <tr>
                <th>Tab</th>
                <th>Open the tab</th>
                <th>Add</th>
                <th>Edit</th>
                <th>Delete</th>
              </tr>
            </thead>
            <tbody>
              {cur.areas.map((a) => (
                <tr key={a.area} className={a.view ? "" : "is-off"}>
                  <td data-label="Tab" className="crm-strong">
                    {AREA_LABEL[a.area]}
                    {a.view !== a.viewDefault && <span className="crm-cell-sub">{a.view ? "Given to this role" : "Taken away from this role"}</span>}
                  </td>
                  <td data-label="Open the tab">
                    {sw(a.view, a.area, "view")}
                  </td>
                  <td data-label="Add">
                    {sw(a.add, a.area, "add", !a.view)}
                  </td>
                  <td data-label="Edit">
                    {sw(a.edit, a.area, "edit", !a.view)}
                  </td>
                  <td data-label="Delete">
                    {sw(a.delete, a.area, "delete", !a.view)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="crm-muted" style={{ fontSize: 12.5, padding: "10px 16px 14px", margin: 0 }}>
            A dash means the role can never do that there. A tab given to a role shows everything in it but only lets the role add, edit or delete what the role normally can. Changes apply on the
            team member&apos;s next click and are recorded in the Audit Log. The Super Admin&apos;s own access never changes.
          </p>
        </div>
      )}
    </div>
  );
}

"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useFeedback } from "@/components/crm/Feedback";
import { BulkBar, SelectBox, useSelection } from "@/components/crm/Selection";
import LocalDateTime from "@/components/crm/LocalDateTime";
import { roleName } from "@/lib/crm/roles";
import type { LogRow } from "@/lib/crm/auditLog";

type Filters = { user: string; action: string; from: string; to: string; q: string };

/*
 * The Audit Log list with bulk delete (Super Admin only): tick entries and
 * delete them, or delete every entry that matches the filters (all pages).
 * Payment and payment-link activity can't be ticked: it is always kept.
 */
export default function AuditTable({
  kind,
  items,
  total,
  deletable,
  filters,
  filtered,
  canDelete,
}: {
  kind: "actions" | "activity";
  items: LogRow[];
  total: number;
  deletable: number;
  filters: Filters;
  filtered: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const { ask, toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const sel = useSelection<string>(items.filter((r) => !r.locked).map((r) => r.id));
  const n = sel.selected.length;
  const plural = (k: number) => (k === 1 ? "1 entry" : `${k} entries`);

  const confirmDelete = (title: string, what: React.ReactNode, note?: string) =>
    ask({
      title,
      message: (
        <div className="crm-confirm-message-wrap">
          <p className="crm-confirm-desc">Are you sure you want to permanently delete {what}?</p>
          {note && <p className="crm-confirm-desc">{note}</p>}
          <div className="crm-confirm-warning-box">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            <span>
              This <strong>cannot be undone</strong>.
              {kind === "activity" ? " The entries also disappear from each lead's history. Payment entries are always kept." : ""} One line saying you deleted them is added to the log.
            </span>
          </div>
        </div>
      ),
      input: {
        label: (
          <span>
            Type <strong style={{ color: "#dc2626", letterSpacing: "0.5px" }}>DELETE</strong> to confirm:
          </span>
        ),
        placeholder: "DELETE",
        mustType: "DELETE",
      },
      confirmLabel: "Delete Permanently",
      tone: "danger",
    });

  const run = async (payload: Record<string, unknown>) => {
    setBusy(true);
    const res = await fetch("/api/crm/audit", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, confirm: "DELETE", ...payload }),
    }).catch(() => null);
    const j = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    sel.clear();
    router.refresh();
    if (!res?.ok || !j?.ok) {
      toast(j?.error || "Couldn't delete. Please try again.", "error");
      return;
    }
    const kept = Number(j.kept) || 0;
    toast(`${plural(Number(j.deleted) || 0)} deleted${kept ? ` · ${plural(kept)} about payments kept` : ""}`);
  };

  const deleteSelected = async () => {
    if (!n) return;
    const t = await confirmDelete(`Delete ${plural(n)}`, <strong className="crm-confirm-highlight">{plural(n)}</strong>);
    if (t !== "DELETE") return;
    await run({ ids: sel.selected });
  };

  const deleteAll = async () => {
    if (!deletable) return;
    const kept = total - deletable;
    const t = await confirmDelete(
      filtered ? `Delete all ${plural(deletable)} matching the filters` : `Delete all ${plural(deletable)}`,
      <>
        <strong className="crm-confirm-highlight">{filtered ? `all ${plural(deletable)} that match the filters` : `all ${plural(deletable)}`}</strong> (every page)
      </>,
      kept ? `${plural(kept)} about payments will be kept.` : undefined
    );
    if (t !== "DELETE") return;
    await run({ all: true, filters });
  };

  const showDelete = canDelete && deletable > 0;

  return (
    <>
      {showDelete && (
        <BulkBar sel={sel} noun={["entry", "entries"]} busy={busy} onDelete={deleteSelected}>
          <button type="button" className="crm-act crm-act-ghost crm-act-sm crm-act-danger-ghost" disabled={busy} onClick={deleteAll}>
            {filtered ? `Delete all ${deletable} matching` : `Delete all ${deletable}`}
          </button>
        </BulkBar>
      )}
      <table className={`crm-table${showDelete ? " crm-stack crm-selectable" : ""}`}>
        <thead>
          <tr>
            {showDelete && (
              <th className="crm-col-check">
                <SelectBox checked={sel.all} mixed={sel.some} onChange={sel.toggleAll} label="Select all on this page" />
              </th>
            )}
            <th>When</th>
            <th>Who</th>
            <th>Action</th>
            <th>Record</th>
            <th>What happened</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id} className={sel.has(r.id) ? "is-picked" : undefined}>
              {showDelete && (
                <td className="crm-col-check">
                  {r.locked ? (
                    <span className="crm-audit-lock" title="Payment entries are always kept: the payments pages use them." aria-label="Always kept">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="4" y="11" width="16" height="10" rx="2" />
                        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                      </svg>
                    </span>
                  ) : (
                    <SelectBox checked={sel.has(r.id)} onChange={(on) => sel.toggle(r.id, on)} label={`Select ${r.action} ${r.what}`} />
                  )}
                </td>
              )}
              <td data-label="When" className="crm-nowrap">
                <LocalDateTime iso={r.at} />
              </td>
              <td data-label="Who">
                <span className="crm-strong">{r.who}</span>
                {r.role && <span className="crm-cell-sub">{roleName(r.role) === "Admin" && r.role !== "admin" ? r.role : roleName(r.role)}</span>}
              </td>
              <td data-label="Action">{r.action}</td>
              <td data-label="Record" className="crm-nowrap">
                {r.href ? (
                  <a className="crm-link" href={r.href}>
                    {r.what}
                  </a>
                ) : (
                  r.what
                )}
              </td>
              <td data-label="What happened">{r.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

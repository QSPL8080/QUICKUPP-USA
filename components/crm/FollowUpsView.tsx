"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { LeadRow } from "@/lib/crm/data";
import { ENQUIRY_STATUS_LABEL, SOURCE_LABEL, enquiryCode } from "@/lib/crm/leadOptions";
import { useFeedback } from "@/components/crm/Feedback";
import { useViewOnly } from "@/components/crm/ViewOnly";

/*
 * Follow-ups: the leads to call back, soonest first, with the date, status,
 * who works the lead and the last remarks. Move a follow-up to a new date (or
 * mark it done) right here; open the lead for everything else.
 */
const pretty = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });

export default function FollowUpsView({ rows, offset, today, canEdit }: { rows: LeadRow[]; offset: number; today: string; canEdit: boolean }) {
  const router = useRouter();
  const viewOnly = useViewOnly();
  const { toast } = useFeedback();
  const [dates, setDates] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const edit = canEdit && !viewOnly;

  const save = async (r: LeadRow, nextFollowUp: string) => {
    setBusy(r.key);
    const res = await fetch("/api/crm/enquiries/sales", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: r.source, id: r.id, nextFollowUp }),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy("");
    if (!res?.ok || !json.ok) return toast(json.error || "Couldn't save the date.", "error");
    toast(nextFollowUp ? `Follow-up moved to ${pretty(nextFollowUp)}` : "Follow-up marked done");
    router.refresh();
  };

  if (!rows.length) return <p className="crm-empty">Nothing to follow up here.</p>;
  return (
    <table className="crm-table">
      <thead>
        <tr>
          <th className="crm-col-num">Sr. No</th>
          <th>Follow-up</th>
          <th>Lead</th>
          <th>Status</th>
          <th>Assigned to</th>
          <th>Remarks</th>
          {edit && <th>Next date</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const d = r.nextFollowUp || "";
          const state = d < today ? "overdue" : d === today ? "today" : "upcoming";
          return (
            <tr key={r.key} className="crm-row">
              <td data-label="Sr. No" className="crm-col-num">
                {offset + i + 1}
              </td>
              <td data-label="Follow-up" className="crm-nowrap">
                <span className={`crm-pill crm-fu-pill crm-fu-${state}`}>{state === "overdue" ? "Overdue" : state === "today" ? "Today" : "Upcoming"}</span>
                <span className="crm-cell-sub">{pretty(d)}</span>
              </td>
              <td data-label="Lead" className="crm-cell-main">
                <a className="crm-strong crm-link" href={`/crm/enquiries?open=${encodeURIComponent(r.key)}`}>
                  {r.name}
                </a>
                <span className="crm-cell-sub">
                  {enquiryCode(r.source, r.id)} · {SOURCE_LABEL[r.source]}
                  {r.company ? ` · ${r.company}` : ""}
                </span>
                {r.phone && <span className="crm-cell-sub">{r.phone}</span>}
              </td>
              <td data-label="Status">
                <span className={`crm-pill crm-pill-${r.status}`}>{ENQUIRY_STATUS_LABEL[r.status] || r.status}</span>
              </td>
              <td data-label="Assigned to">{r.assignedTo || <span className="crm-muted">Not assigned</span>}</td>
              <td data-label="Remarks" className="crm-fu-remarks">
                {r.remarks || <span className="crm-muted">—</span>}
              </td>
              {edit && (
                <td data-label="Next date" className="crm-nowrap">
                  <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                    <input
                      className="crm-input"
                      type="date"
                      style={{ height: 32, width: 150 }}
                      value={dates[r.key] ?? d}
                      onChange={(e) => setDates((x) => ({ ...x, [r.key]: e.target.value }))}
                      aria-label={`Next follow-up for ${r.name}`}
                    />
                    <button
                      type="button"
                      className="crm-act crm-act-dark crm-act-sm"
                      disabled={busy === r.key || !(dates[r.key] && dates[r.key] !== d)}
                      onClick={() => save(r, dates[r.key])}
                    >
                      Move
                    </button>
                    <button type="button" className="crm-act crm-act-ghost crm-act-sm" disabled={busy === r.key} onClick={() => save(r, "")} title="Clear the follow-up date">
                      Done
                    </button>
                  </span>
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

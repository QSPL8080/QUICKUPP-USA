"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useFeedback } from "@/components/crm/Feedback";
import { useViewOnly } from "@/components/crm/ViewOnly";

export type BdmLoadItem = {
  id: number;
  name: string;
  away: boolean;
  status: "available" | "busy" | "away";
  reason: string;
  inMeeting: boolean;
  nextStart: string | null;
  upcoming: number;
  leftToday: number;
  next7Days: number;
};

const STATUS_LABEL = { available: "Available", busy: "Busy", away: "Away" } as const;

/*
 * BDM availability (Meetings page, for the Sales Head and Admins): who is free
 * to take the next meeting, with their upcoming meetings. "Mark away" keeps a
 * BDM out of the running while they're on leave.
 */
export default function BdmAvailability({ initial, canChange, pending }: { initial: BdmLoadItem[]; canChange: boolean; pending: number }) {
  const router = useRouter();
  const viewOnly = useViewOnly();
  const { toast } = useFeedback();
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState(0);

  const toggle = async (b: BdmLoadItem) => {
    setBusy(b.id);
    const res = await fetch("/api/crm/meetings/availability", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bdmId: b.id, available: b.away }) }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(0);
    if (!res?.ok || !json.ok) return toast(json.error || "Couldn't change availability.", "error");
    setRows(json.bdms || rows);
    toast(b.away ? `${b.name} is available again` : `${b.name} marked away`);
    router.refresh();
  };

  if (!rows.length) return null;
  return (
    <div className="crm-card crm-bdm-card">
      <div className="crm-card-head">
        <h2 className="crm-card-title">BDM availability</h2>
        {pending > 0 ? (
          <a href="?allocation=pending" className="crm-pill crm-pill-pending" title="Coming meetings with no BDM yet">
            {pending} pending BDM allocation
          </a>
        ) : (
          <span className="crm-muted" style={{ fontSize: 12.5 }}>
            Every coming meeting has a BDM
          </span>
        )}
      </div>
      <table className="crm-table crm-bdm-table">
        <thead>
          <tr>
            <th>BDM</th>
            <th>Availability</th>
            <th>Upcoming meetings</th>
            <th>Left today</th>
            <th>Next 7 days</th>
            <th>Next meeting</th>
            {canChange && !viewOnly && <th />}
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.id}>
              <td data-label="BDM" className="crm-strong">
                <a className="crm-link" href={`?bdm=${b.id}`}>
                  {b.name}
                </a>
              </td>
              <td data-label="Availability">
                <span className={`crm-pill crm-avail-${b.status}`}>{STATUS_LABEL[b.status]}</span>
                {b.reason && b.status !== "available" && <span className="crm-cell-sub">{b.reason}</span>}
              </td>
              <td data-label="Upcoming meetings">{b.upcoming}</td>
              <td data-label="Left today">{b.leftToday}</td>
              <td data-label="Next 7 days">{b.next7Days}</td>
              <td data-label="Next meeting" className="crm-nowrap" suppressHydrationWarning>
                {b.nextStart ? new Date(b.nextStart).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : <span className="crm-muted">—</span>}
              </td>
              {canChange && !viewOnly && (
                <td data-label="" style={{ textAlign: "right" }}>
                  <button type="button" className="crm-act crm-act-ghost crm-act-sm" disabled={busy === b.id} onClick={() => toggle(b)}>
                    {b.away ? "Mark available" : "Mark away"}
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

"use client";

import { useState } from "react";
import type { EnquiryRow } from "@/lib/crm/data";
import { ENQUIRY_STATUS_LABEL, type EnquiryStatus } from "@/lib/crm/leadOptions";
import { useFeedback } from "@/components/crm/Feedback";

/*
 * Sales details of a lead (in the lead's panel): who works it (the BDE and the
 * BDM), the ad campaign and ad it came from, the next follow-up date and the
 * team's remarks. Below, any other lead with the same email or phone
 * (duplicate detection).
 */

export type DuplicateItem = {
  key: string;
  code: string;
  name: string;
  email: string;
  phone: string;
  sourceLabel: string;
  status: EnquiryStatus;
  assignedTo: string | null;
  createdAt: string;
  match: "email" | "phone" | "both";
};

type Bdm = { id: number; name: string; role: string };

const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const prettyDate = (ymd: string) => {
  const d = new Date(`${ymd}T12:00:00`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

export default function LeadSalesCard({
  lead,
  duplicates,
  bdms,
  canEdit,
  canAssign,
  onSaved,
}: {
  lead: EnquiryRow;
  duplicates: DuplicateItem[];
  /** the active BDMs (only passed to those who choose the BDM) */
  bdms: Bdm[];
  canEdit: boolean;
  canAssign: boolean;
  onSaved: () => void | Promise<void>;
}) {
  const { toast } = useFeedback();
  const [form, setForm] = useState({
    campaignName: lead.campaignName || "",
    adName: lead.adName || "",
    remarks: lead.remarks || "",
    nextFollowUp: lead.nextFollowUp || "",
  });
  const [bdm, setBdm] = useState(lead.assignedBdmId ? String(lead.assignedBdmId) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // another lead opened in the panel, or the lead changed on the server: start again from its values
  const sig = JSON.stringify([lead.source, lead.id, lead.campaignName, lead.adName, lead.remarks, lead.nextFollowUp, lead.assignedBdmId]);
  const [seen, setSeen] = useState(sig);
  if (seen !== sig) {
    setSeen(sig);
    setForm({ campaignName: lead.campaignName || "", adName: lead.adName || "", remarks: lead.remarks || "", nextFollowUp: lead.nextFollowUp || "" });
    setBdm(lead.assignedBdmId ? String(lead.assignedBdmId) : "");
    setError("");
  }

  const changed =
    form.campaignName !== (lead.campaignName || "") ||
    form.adName !== (lead.adName || "") ||
    form.remarks !== (lead.remarks || "") ||
    form.nextFollowUp !== (lead.nextFollowUp || "") ||
    (canAssign && bdm !== (lead.assignedBdmId ? String(lead.assignedBdmId) : ""));

  const save = async () => {
    setBusy(true);
    setError("");
    const body: Record<string, unknown> = { source: lead.source, id: lead.id };
    if (canEdit) Object.assign(body, form);
    if (canAssign && bdm !== (lead.assignedBdmId ? String(lead.assignedBdmId) : "")) body.assignedBdmId = bdm ? Number(bdm) : null;
    const res = await fetch("/api/crm/enquiries/sales", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok || !json.ok) {
      setError(json.error || "Couldn't save. Please try again.");
      return;
    }
    toast("Sales details saved");
    await onSaved();
  };

  const today = todayLocal();
  const fu = lead.nextFollowUp || "";
  const fuState = !fu ? "" : fu < today ? "overdue" : fu === today ? "today" : "upcoming";
  const bdeName = lead.assignedRole === "bde" ? lead.assignedTo : null;
  const bdmName = lead.assignedBdmName || (lead.assignedRole === "bdm" ? lead.assignedTo : null);
  const knownBdm = bdm ? bdms.some((b) => String(b.id) === bdm) : true;

  return (
    <>
      <div className="crm-drawer-card">
        <div className="crm-drawer-card-head">
          <span className="crm-drawer-card-title">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 3v18h18" />
              <path d="M7 15l4-4 3 3 5-6" />
            </svg>
            Sales details
          </span>
          {fuState && (
            <span className={`crm-pill crm-fu-pill crm-fu-${fuState}`}>
              {fuState === "overdue" ? `Follow-up overdue · ${prettyDate(fu)}` : fuState === "today" ? "Follow up today" : `Follow up ${prettyDate(fu)}`}
            </span>
          )}
        </div>

        <div className="crm-sales-grid">
          <div className="crm-field">
            <span className="crm-label">Assigned BDE</span>
            <div className="crm-mgmt-val">{bdeName || <span className="crm-muted">None</span>}</div>
          </div>
          <label className="crm-field">
            <span className="crm-label">Assigned BDM</span>
            {canAssign ? (
              <select className="crm-input crm-select" value={bdm} disabled={busy} onChange={(e) => setBdm(e.target.value)} aria-label="Assigned BDM">
                <option value="">No BDM yet</option>
                {bdms.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.name}
                  </option>
                ))}
                {!knownBdm && <option value={bdm}>{lead.assignedBdmName || "Former BDM"}</option>}
              </select>
            ) : (
              <div className="crm-mgmt-val">{bdmName || <span className="crm-muted">None</span>}</div>
            )}
          </label>
          <label className="crm-field">
            <span className="crm-label">Campaign name</span>
            <input className="crm-input" value={form.campaignName} disabled={!canEdit || busy} maxLength={190} placeholder={canEdit ? "e.g. US Clinics - Nov" : "—"} onChange={(e) => setForm({ ...form, campaignName: e.target.value })} />
          </label>
          <label className="crm-field">
            <span className="crm-label">Ad name {lead.adPlatform ? <span className="crm-muted">· {lead.adPlatform}</span> : null}</span>
            <input className="crm-input" value={form.adName} disabled={!canEdit || busy} maxLength={190} placeholder={canEdit ? "e.g. Free 7-day trial video" : "—"} onChange={(e) => setForm({ ...form, adName: e.target.value })} />
          </label>
          <label className="crm-field">
            <span className="crm-label">Next follow-up date</span>
            <input className="crm-input" type="date" value={form.nextFollowUp} disabled={!canEdit || busy} onChange={(e) => setForm({ ...form, nextFollowUp: e.target.value })} />
          </label>
          <label className="crm-field crm-span-2">
            <span className="crm-label">Remarks</span>
            <textarea className="crm-input crm-textarea" rows={3} value={form.remarks} disabled={!canEdit || busy} maxLength={5000} placeholder={canEdit ? "Call notes, what the client needs, next steps…" : "No remarks yet"} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
          </label>
        </div>

        {error && (
          <p className="crm-alert" role="alert">
            {error}
          </p>
        )}
        {(canEdit || canAssign) && (
          <div className="crm-sales-foot">
            <button type="button" className="crm-act crm-act-dark crm-act-sm" disabled={busy || !changed} onClick={save}>
              {busy ? "Saving…" : "Save sales details"}
            </button>
          </div>
        )}
      </div>

      {duplicates.length > 0 && (
        <div className="crm-drawer-card crm-dup-card">
          <div className="crm-drawer-card-head">
            <span className="crm-drawer-card-title">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                <line x1="12" y1="9" x2="12" y2="13" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
              Possible duplicate{duplicates.length > 1 ? `s (${duplicates.length})` : ""}
            </span>
          </div>
          <p className="crm-muted" style={{ margin: "0 0 8px", fontSize: "12.5px" }}>
            Another lead has the same {duplicates.some((d) => d.match !== "phone") && duplicates.some((d) => d.match !== "email") ? "email or phone number" : duplicates[0].match === "phone" ? "phone number" : "email"}.
          </p>
          <ul className="crm-dup-list">
            {duplicates.map((d) => (
              <li key={d.key}>
                <a href={`/crm/enquiries?open=${encodeURIComponent(d.key)}`} className="crm-dup-link">
                  <strong>{d.code}</strong> {d.name}
                </a>
                <span className="crm-cell-sub">
                  {d.sourceLabel} · {ENQUIRY_STATUS_LABEL[d.status] || d.status} · {d.assignedTo || "Not assigned"} · same {d.match === "both" ? "email and phone" : d.match} ·{" "}
                  {new Date(d.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

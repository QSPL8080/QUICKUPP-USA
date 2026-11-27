"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useFeedback } from "@/components/crm/Feedback";

/*
 * The quotation form (new or edit), as a modal. Used from a lead's panel and
 * from the Quotations page. The BDM sends the quotation to the client by
 * email themselves; this records it and its status.
 */

export const QUOTE_STATUS_OPTIONS = [
  ["sent", "Sent"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
  ["revision_required", "Revision Required"],
] as const;
export const quoteStatusLabel = (s: string) => QUOTE_STATUS_OPTIONS.find(([k]) => k === s)?.[1] || s;

export type QuoteItem = {
  id: number;
  number: string;
  leadSource: string | null;
  leadId: number | null;
  leadCode: string | null;
  leadLabel: string | null;
  clientName: string;
  clientEmail: string | null;
  companyName: string | null;
  service: string;
  amount: number;
  currency: string;
  quotationDate: string;
  status: string;
  emailReference: string | null;
  remarks: string | null;
  statusAt: string | null;
  statusByName: string | null;
  createdByName: string | null;
  createdAt: string;
};

export const fmtMoney = (n: number, cur = "USD") =>
  (cur === "USD" ? "$" : `${cur} `) + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export default function QuoteForm({
  initial,
  lead,
  onClose,
  onSaved,
}: {
  /** a quotation to change, or null for a new one */
  initial: QuoteItem | null;
  /** the lead a new quotation is for (its details fill the form) */
  lead?: { source: string; id: number; name: string; email?: string | null; company?: string | null; service?: string | null } | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { toast } = useFeedback();
  const [form, setForm] = useState({
    clientName: initial?.clientName || lead?.name || "",
    clientEmail: initial?.clientEmail || lead?.email || "",
    companyName: initial?.companyName || lead?.company || "",
    service: initial?.service || lead?.service || "",
    amount: initial ? String(initial.amount) : "",
    currency: initial?.currency || "USD",
    quotationDate: initial?.quotationDate || today(),
    status: initial?.status || "sent",
    emailReference: initial?.emailReference || "",
    remarks: initial?.remarks || "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const err = (k: string) => (errors[k] ? <span className="crm-field-error">{errors[k]}</span> : null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError("");
    const body = initial ? { id: initial.id, ...form } : { ...form, leadSource: lead?.source || null, leadId: lead?.id || null };
    const res = await fetch("/api/crm/quotations", { method: initial ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok || !json.ok) {
      if (json.errors) setErrors(json.errors);
      setError(json.error || "Couldn't save the quotation. Please try again.");
      return;
    }
    toast(initial ? "Quotation saved" : "Quotation recorded");
    await onSaved();
    onClose();
  };

  // shown over the whole CRM (not inside the lead's panel, which scrolls), with the CRM's styles
  // (the form only ever opens after a click, so the page is already in the browser)
  const host = typeof document === "undefined" ? null : document.querySelector(".crm-root") || document.body;
  if (!host) return null;

  return createPortal(
    <div className="crm-modal-wrap" onClick={onClose}>
      <form className="crm-modal crm-modal-wide" onClick={(e) => e.stopPropagation()} onSubmit={save} role="dialog" aria-label={initial ? "Edit quotation" : "New quotation"}>
        <div className="crm-drawer-head">
          <div>
            <p className="crm-drawer-kicker">{initial ? initial.number : lead ? `Quotation for ${lead.name}` : "Quotations"}</p>
            <h2 className="crm-drawer-title">{initial ? "Edit quotation" : "Record a quotation"}</h2>
          </div>
          <button type="button" className="crm-icon-act" onClick={onClose} aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <p className="crm-muted" style={{ margin: "0 0 12px", fontSize: "13px" }}>
          Share the quotation with the client by email yourself, then record it here with the email it went out in. Approved tells the Sales Head and the Admins.
        </p>
        <div className="crm-form-grid crm-form-grid-3">
          <label className="crm-field">
            <span className="crm-label">Client name *</span>
            <input className="crm-input" value={form.clientName} onChange={set("clientName")} maxLength={190} />
            {err("clientName")}
          </label>
          <label className="crm-field">
            <span className="crm-label">Client email</span>
            <input className="crm-input" type="email" value={form.clientEmail} onChange={set("clientEmail")} maxLength={190} />
            {err("clientEmail")}
          </label>
          <label className="crm-field">
            <span className="crm-label">Company</span>
            <input className="crm-input" value={form.companyName} onChange={set("companyName")} maxLength={190} />
          </label>
          <label className="crm-field crm-span-2">
            <span className="crm-label">Service *</span>
            <input className="crm-input" value={form.service} onChange={set("service")} maxLength={255} placeholder="e.g. Social Media Marketing + PPC, 3 months" />
            {err("service")}
          </label>
          <label className="crm-field">
            <span className="crm-label">Quotation amount *</span>
            <span style={{ display: "flex", gap: 6 }}>
              <select className="crm-input crm-select" style={{ width: 90 }} value={form.currency} onChange={set("currency")} aria-label="Currency">
                {["USD", "INR", "EUR", "GBP", "AED", "CAD", "AUD"].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input className="crm-input" type="number" min="0" step="0.01" value={form.amount} onChange={set("amount")} placeholder="0.00" />
            </span>
            {err("amount")}
          </label>
          <label className="crm-field">
            <span className="crm-label">Quotation date *</span>
            <input className="crm-input" type="date" value={form.quotationDate} onChange={set("quotationDate")} />
            {err("quotationDate")}
          </label>
          <label className="crm-field">
            <span className="crm-label">Quotation status</span>
            <select className={`crm-input crm-select crm-quote-status-${form.status}`} value={form.status} onChange={set("status")}>
              {QUOTE_STATUS_OPTIONS.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="crm-field crm-span-2">
            <span className="crm-label">Email reference</span>
            <input className="crm-input" value={form.emailReference} onChange={set("emailReference")} maxLength={500} placeholder="Subject line, date sent, or a link to the email thread" />
          </label>
          <label className="crm-field crm-span-3">
            <span className="crm-label">Remarks</span>
            <textarea className="crm-input crm-textarea" rows={3} value={form.remarks} onChange={set("remarks")} maxLength={5000} />
          </label>
        </div>
        {error && (
          <p className="crm-alert" role="alert">
            {error}
          </p>
        )}
        <div className="crm-modal-foot">
          <span />
          <span className="crm-modal-foot-end">
            <button type="button" className="crm-act crm-act-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="crm-act crm-act-dark" disabled={busy}>
              {busy ? "Saving…" : initial ? "Save changes" : "Record quotation"}
            </button>
          </span>
        </div>
      </form>
    </div>,
    host
  );
}

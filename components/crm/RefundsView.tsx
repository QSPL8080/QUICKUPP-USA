"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useFeedback } from "@/components/crm/Feedback";
import { useViewOnly } from "@/components/crm/ViewOnly";
import PaymentPicker, { fmt, type PaymentRef } from "@/components/crm/PaymentPicker";

/*
 * Refunds: the money is given back in PayPal (or by bank) by the Accountant;
 * here it is recorded against the payment, with the PayPal refund ID. The
 * payment record and the PayPal flow are not changed.
 */
export type RefundRow = {
  id: number;
  number: string;
  orderNumber: string | null;
  invoiceNumber: string | null;
  clientName: string;
  clientEmail: string | null;
  amount: number;
  currency: string;
  refundDate: string;
  method: string;
  reference: string | null;
  reason: string | null;
  status: "pending" | "processed" | "cancelled";
  createdByName: string | null;
};
const METHODS = ["PayPal", "Bank transfer", "Card reversal", "Other"];
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function RefundForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback();
  const [pay, setPay] = useState<PaymentRef | null>(null);
  const [f, setF] = useState({ amount: "", refundDate: today(), method: "PayPal", reference: "", reason: "", status: "processed" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const left = pay ? Math.max(0, Math.round((pay.received - pay.refunded) * 100) / 100) : 0;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pay) return setError("Pick the payment being refunded.");
    setBusy(true);
    setErrors({});
    setError("");
    const res = await fetch("/api/crm/accounting/refunds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...f, amount: Number(f.amount) || 0, paymentTable: pay.table, paymentId: pay.id }),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok || !json.ok) {
      if (json.errors) setErrors(json.errors);
      setError(json.error || "Couldn't save the refund.");
      return;
    }
    toast(`Refund ${json.refund?.number || ""} recorded`);
    onSaved();
    onClose();
  };

  const host = typeof document === "undefined" ? null : document.querySelector(".crm-root") || document.body;
  if (!host) return null;
  return createPortal(
    <div className="crm-modal-wrap" onClick={onClose}>
      <form className="crm-modal crm-modal-wide" onClick={(e) => e.stopPropagation()} onSubmit={save} noValidate role="dialog" aria-label="Record a refund">
        <div className="crm-drawer-head">
          <div>
            <p className="crm-drawer-kicker">Accounting</p>
            <h2 className="crm-drawer-title">Record a refund</h2>
          </div>
          <button type="button" className="crm-icon-act" onClick={onClose} aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <p className="crm-muted" style={{ margin: "0 0 12px", fontSize: 13 }}>
          Give the money back in PayPal (Activity → the payment → Refund) or by bank first, then record it here with the refund ID. The payment record is not changed.
        </p>
        <div className="crm-field" style={{ marginBottom: 12 }}>
          <span className="crm-label">Payment *</span>
          <PaymentPicker value={pay} onPick={setPay} hint={(p) => `${fmt(Math.max(0, p.received - p.refunded), p.currency)} can still be refunded`} />
        </div>
        <div className="crm-form-grid crm-form-grid-3">
          <label className="crm-field">
            <span className="crm-label">Amount refunded *</span>
            <input className="crm-input" type="number" min="0" step="0.01" value={f.amount} onChange={set("amount")} placeholder={pay ? `Up to ${left}` : ""} />
            {errors.amount && <span className="crm-field-error">{errors.amount}</span>}
          </label>
          <label className="crm-field">
            <span className="crm-label">Refund date *</span>
            <input className="crm-input" type="date" value={f.refundDate} onChange={set("refundDate")} />
          </label>
          <label className="crm-field">
            <span className="crm-label">Method</span>
            <select className="crm-input crm-select" value={f.method} onChange={set("method")}>
              {METHODS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className="crm-field">
            <span className="crm-label">PayPal refund ID / reference</span>
            <input className="crm-input" value={f.reference} onChange={set("reference")} maxLength={190} />
          </label>
          <label className="crm-field">
            <span className="crm-label">Status</span>
            <select className="crm-input crm-select" value={f.status} onChange={set("status")}>
              <option value="processed">Processed (money sent back)</option>
              <option value="pending">Pending (to be sent)</option>
            </select>
          </label>
          <label className="crm-field crm-span-3">
            <span className="crm-label">Reason</span>
            <textarea className="crm-input crm-textarea" rows={2} value={f.reason} onChange={set("reason")} maxLength={500} />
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
              {busy ? "Saving…" : "Record refund"}
            </button>
          </span>
        </div>
      </form>
    </div>,
    host
  );
}

export default function RefundsView({ rows, offset, canAdd, canEdit }: { rows: RefundRow[]; offset: number; canAdd: boolean; canEdit: boolean }) {
  const router = useRouter();
  const viewOnly = useViewOnly();
  const { toast, ask } = useFeedback();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(0);
  const edit = canEdit && !viewOnly;

  const change = async (r: RefundRow, status: "processed" | "cancelled") => {
    const input = await ask({
      title: status === "processed" ? `Mark ${r.number} as processed?` : `Cancel refund ${r.number}?`,
      message: status === "processed" ? "Add the PayPal refund ID if you have it." : "Only for a refund recorded by mistake. It stays in the list as Cancelled.",
      confirmLabel: status === "processed" ? "Mark processed" : "Cancel refund",
      tone: status === "cancelled" ? "danger" : "default",
      input: { label: status === "processed" ? "PayPal refund ID (optional)" : "Reason (optional)", optional: true },
    });
    if (input === null) return;
    setBusy(r.id);
    const res = await fetch("/api/crm/accounting/refunds", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: r.id, status, reference: status === "processed" ? input : "" }),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(0);
    if (!res?.ok || !json.ok) return toast(json.error || "Couldn't change it.", "error");
    toast(status === "processed" ? "Refund marked processed" : "Refund cancelled");
    router.refresh();
  };

  return (
    <>
      {canAdd && !viewOnly && (
        <div style={{ display: "flex", justifyContent: "flex-end", padding: "12px 16px 0" }}>
          <button type="button" className="crm-act crm-act-dark" onClick={() => setAdding(true)}>
            + Record refund
          </button>
        </div>
      )}
      {!rows.length ? (
        <p className="crm-empty">No refunds recorded.</p>
      ) : (
        <div className="crm-table-scroll">
        <table className="crm-table crm-acc-table">
          <thead>
            <tr>
              <th className="crm-col-num">Sr. No</th>
              <th>Refund</th>
              <th>Client</th>
              <th>Amount</th>
              <th>Date</th>
              <th>Method / reference</th>
              <th>Reason</th>
              <th>Status</th>
              {edit && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, k) => (
              <tr key={r.id} className={`crm-row${r.status === "cancelled" ? " is-off" : ""}`}>
                <td data-label="Sr. No" className="crm-col-num">
                  {offset + k + 1}
                </td>
                <td data-label="Refund" className="crm-nowrap">
                  <span className="crm-strong">{r.number}</span>
                  {r.orderNumber && <span className="crm-cell-sub">Order {r.orderNumber}</span>}
                  {r.invoiceNumber && <span className="crm-cell-sub">Invoice {r.invoiceNumber}</span>}
                </td>
                <td data-label="Client" className="crm-cell-main">
                  <span className="crm-strong">{r.clientName}</span>
                  {r.clientEmail && <span className="crm-cell-sub">{r.clientEmail}</span>}
                </td>
                <td data-label="Amount" className="crm-nowrap crm-strong">
                  {fmt(r.amount, r.currency)}
                </td>
                <td data-label="Date" className="crm-nowrap">
                  {r.refundDate}
                </td>
                <td data-label="Method / reference">
                  {r.method}
                  {r.reference && <span className="crm-cell-sub">{r.reference}</span>}
                </td>
                <td data-label="Reason">{r.reason || <span className="crm-muted">—</span>}</td>
                <td data-label="Status">
                  <span className={`crm-pill crm-ref-${r.status}`}>{r.status === "processed" ? "Processed" : r.status === "pending" ? "Pending" : "Cancelled"}</span>
                  {r.createdByName && <span className="crm-cell-sub">by {r.createdByName}</span>}
                </td>
                {edit && (
                  <td data-label="" className="crm-nowrap" style={{ textAlign: "right" }}>
                    {r.status === "pending" && (
                      <button type="button" className="crm-act crm-act-ghost crm-act-sm" disabled={busy === r.id} onClick={() => change(r, "processed")}>
                        Mark processed
                      </button>
                    )}
                    {r.status !== "cancelled" && (
                      <button type="button" className="crm-act crm-act-ghost crm-act-sm crm-act-danger" disabled={busy === r.id} onClick={() => change(r, "cancelled")}>
                        Cancel
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      {adding && <RefundForm onClose={() => setAdding(false)} onSaved={() => router.refresh()} />}
    </>
  );
}

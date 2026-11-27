"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useFeedback } from "@/components/crm/Feedback";
import { useViewOnly } from "@/components/crm/ViewOnly";
import PaymentPicker, { fmt, type PaymentRef } from "@/components/crm/PaymentPicker";

/*
 * Invoices: generate one for a paid payment (client and amount filled in) or
 * on its own; GST as none (export / zero-rated), IGST, or CGST + SGST; then
 * download the PDF or email it to the client. Cancelling keeps the number.
 */

export type InvoiceRow = {
  id: number;
  number: string;
  paymentTable: string | null;
  paymentId: number | null;
  orderNumber: string | null;
  clientName: string;
  clientEmail: string | null;
  clientPhone: string | null;
  companyName: string | null;
  clientAddress: string | null;
  clientGstin: string | null;
  placeOfSupply: string | null;
  items: { description: string; qty: number; rate: number }[];
  sacCode: string | null;
  subtotal: number;
  gstType: "none" | "igst" | "cgst_sgst";
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  currency: string;
  amountPaid: number;
  balance: number;
  status: "paid" | "partially_paid" | "unpaid" | "cancelled";
  issueDate: string;
  dueDate: string | null;
  notes: string | null;
  emailedAt: string | null;
  cancelReason: string | null;
  createdByName: string | null;
};
type Defaults = { gstType: "none" | "igst" | "cgst_sgst"; gstRate: number; sacCode: string };

const STATUS_LABEL = { paid: "Paid", partially_paid: "Part-paid", unpaid: "Unpaid", cancelled: "Cancelled" } as const;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function InvoiceForm({ initial, defaults, onClose, onSaved }: { initial: InvoiceRow | null; defaults: Defaults; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback();
  const [pay, setPay] = useState<PaymentRef | null>(null);
  const [standalone, setStandalone] = useState(Boolean(initial && !initial.paymentId));
  const [f, setF] = useState({
    clientName: initial?.clientName || "",
    clientEmail: initial?.clientEmail || "",
    clientPhone: initial?.clientPhone || "",
    companyName: initial?.companyName || "",
    clientAddress: initial?.clientAddress || "",
    clientGstin: initial?.clientGstin || "",
    placeOfSupply: initial?.placeOfSupply || "",
    sacCode: initial?.sacCode || defaults.sacCode,
    gstType: initial?.gstType || defaults.gstType,
    gstRate: String(initial?.gstRate || defaults.gstRate || 18),
    currency: initial?.currency || "USD",
    amountPaid: initial && !initial.paymentId ? String(initial.amountPaid) : "0",
    issueDate: initial?.issueDate || today(),
    dueDate: initial?.dueDate || "",
    notes: initial?.notes || "",
  });
  const [items, setItems] = useState(initial?.items.length ? initial.items.map((i) => ({ description: i.description, qty: String(i.qty), rate: String(i.rate) })) : [{ description: "", qty: "1", rate: "" }]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const err = (k: string) => (errors[k] ? <span className="crm-field-error">{errors[k]}</span> : null);

  // a payment picked: its client and amount fill the form (amount is the taxable value; GST, if any, goes on top)
  const pick = (p: PaymentRef | null) => {
    setPay(p);
    if (!p) return;
    setF((x) => ({ ...x, clientName: p.clientName, clientEmail: p.clientEmail, clientPhone: p.clientPhone, companyName: p.companyName, currency: p.currency }));
    setItems([{ description: [p.service, p.category].filter(Boolean).join(" - ") || p.description || "Services", qty: "1", rate: String(p.total) }]);
  };

  const subtotal = r2(items.reduce((a, i) => a + (Number(i.qty) || 0) * (Number(i.rate) || 0), 0));
  const rate = f.gstType === "none" ? 0 : Number(f.gstRate) || 0;
  const tax = r2((subtotal * rate) / 100);
  const total = r2(subtotal + tax);
  const cur = pay?.currency || f.currency;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!initial && !standalone && !pay) {
      setError("Pick the payment this invoice is for, or choose 'Invoice without a payment'.");
      return;
    }
    setBusy(true);
    setErrors({});
    setError("");
    const body = {
      ...f,
      gstRate: Number(f.gstRate) || 0,
      amountPaid: Number(f.amountPaid) || 0,
      items: items.map((i) => ({ description: i.description, qty: Number(i.qty) || 0, rate: Number(i.rate) || 0 })),
      ...(initial ? { id: initial.id } : pay ? { paymentTable: pay.table, paymentId: pay.id } : {}),
    };
    const res = await fetch("/api/crm/accounting/invoices", { method: initial ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok || !json.ok) {
      if (json.errors) setErrors(json.errors);
      setError(json.error || "Couldn't save the invoice.");
      return;
    }
    toast(initial ? "Invoice saved" : `Invoice ${json.invoice?.number || ""} generated`);
    onSaved();
    onClose();
  };

  const host = typeof document === "undefined" ? null : document.querySelector(".crm-root") || document.body;
  if (!host) return null;
  return createPortal(
    <div className="crm-modal-wrap" onClick={onClose}>
      <form className="crm-modal crm-modal-wide" onClick={(e) => e.stopPropagation()} onSubmit={save} noValidate role="dialog" aria-label="Invoice">
        <div className="crm-drawer-head">
          <div>
            <p className="crm-drawer-kicker">{initial ? initial.number : "Accounting"}</p>
            <h2 className="crm-drawer-title">{initial ? "Edit invoice" : "Generate invoice"}</h2>
          </div>
          <button type="button" className="crm-icon-act" onClick={onClose} aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {!initial && (
          <div className="crm-field" style={{ marginBottom: 12 }}>
            <span className="crm-label">Payment</span>
            {standalone ? (
              <p className="crm-muted" style={{ margin: 0, fontSize: 13 }}>
                Invoice without a payment (e.g. an advance or a bank transfer recorded elsewhere).{" "}
                <button type="button" className="crm-link-btn" onClick={() => setStandalone(false)}>
                  Pick a payment instead
                </button>
              </p>
            ) : (
              <>
                <PaymentPicker value={pay} onPick={pick} hint={(p) => (p.invoiced ? `already invoiced (${p.invoiced})` : "not invoiced yet")} />
                <button type="button" className="crm-link-btn" style={{ alignSelf: "flex-start", marginTop: 6 }} onClick={() => setStandalone(true)}>
                  Invoice without a payment
                </button>
              </>
            )}
          </div>
        )}

        <div className="crm-form-grid crm-form-grid-3">
          <label className="crm-field">
            <span className="crm-label">Client name *</span>
            <input className="crm-input" value={f.clientName} onChange={set("clientName")} />
            {err("clientName")}
          </label>
          <label className="crm-field">
            <span className="crm-label">Company</span>
            <input className="crm-input" value={f.companyName} onChange={set("companyName")} />
          </label>
          <label className="crm-field">
            <span className="crm-label">Client email</span>
            <input className="crm-input" type="email" value={f.clientEmail} onChange={set("clientEmail")} />
            {err("clientEmail")}
          </label>
          <label className="crm-field crm-span-2">
            <span className="crm-label">Billing address</span>
            <input className="crm-input" value={f.clientAddress} onChange={set("clientAddress")} placeholder="Street, city, state, ZIP, country" />
          </label>
          <label className="crm-field">
            <span className="crm-label">Client GSTIN (Indian clients)</span>
            <input className="crm-input" value={f.clientGstin} onChange={set("clientGstin")} placeholder="27ABCDE1234F1Z5" maxLength={15} />
            {err("clientGstin")}
          </label>
          <label className="crm-field">
            <span className="crm-label">Invoice date *</span>
            <input className="crm-input" type="date" value={f.issueDate} onChange={set("issueDate")} />
            {err("issueDate")}
          </label>
          <label className="crm-field">
            <span className="crm-label">Due date</span>
            <input className="crm-input" type="date" value={f.dueDate} onChange={set("dueDate")} />
          </label>
          <label className="crm-field">
            <span className="crm-label">Place of supply</span>
            <input className="crm-input" value={f.placeOfSupply} onChange={set("placeOfSupply")} placeholder="e.g. Maharashtra, or Outside India" />
          </label>
        </div>

        <div className="crm-inv-lines">
          <div className="crm-inv-line crm-inv-line-head">
            <span>Description</span>
            <span>Qty</span>
            <span>Rate ({cur})</span>
            <span>Amount</span>
            <span />
          </div>
          {items.map((it, i) => (
            <div key={i} className="crm-inv-line">
              <input className="crm-input" value={it.description} onChange={(e) => setItems((l) => l.map((x, k) => (k === i ? { ...x, description: e.target.value } : x)))} placeholder="Service / description" aria-label="Description" />
              <input className="crm-input" type="number" min="0" step="0.01" value={it.qty} onChange={(e) => setItems((l) => l.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))} aria-label="Quantity" />
              <input className="crm-input" type="number" min="0" step="0.01" value={it.rate} onChange={(e) => setItems((l) => l.map((x, k) => (k === i ? { ...x, rate: e.target.value } : x)))} aria-label="Rate" />
              <span className="crm-inv-amt">{fmt((Number(it.qty) || 0) * (Number(it.rate) || 0), cur)}</span>
              <button type="button" className="crm-icon-act" disabled={items.length === 1} onClick={() => setItems((l) => l.filter((_, k) => k !== i))} aria-label="Remove line">
                ×
              </button>
            </div>
          ))}
          {err("items")}
          <button type="button" className="crm-link-btn" style={{ justifySelf: "start" }} onClick={() => setItems((l) => [...l, { description: "", qty: "1", rate: "" }])}>
            + Add a line
          </button>
        </div>

        <div className="crm-form-grid crm-form-grid-3">
          <label className="crm-field">
            <span className="crm-label">GST</span>
            <select className="crm-input crm-select" value={f.gstType} onChange={set("gstType")}>
              <option value="none">No GST (export of services / zero-rated)</option>
              <option value="igst">IGST (other state)</option>
              <option value="cgst_sgst">CGST + SGST (same state)</option>
            </select>
          </label>
          <label className="crm-field">
            <span className="crm-label">GST rate %</span>
            <input className="crm-input" type="number" min="0" max="100" step="0.01" value={f.gstRate} onChange={set("gstRate")} disabled={f.gstType === "none"} />
            {err("gstRate")}
          </label>
          <label className="crm-field">
            <span className="crm-label">SAC code</span>
            <input className="crm-input" value={f.sacCode} onChange={set("sacCode")} />
          </label>
          {(standalone || (initial && !initial.paymentId)) && (
            <>
              <label className="crm-field">
                <span className="crm-label">Currency</span>
                <select className="crm-input crm-select" value={f.currency} onChange={set("currency")}>
                  {["USD", "INR", "EUR", "GBP", "AED", "CAD", "AUD"].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="crm-field">
                <span className="crm-label">Amount already paid</span>
                <input className="crm-input" type="number" min="0" step="0.01" value={f.amountPaid} onChange={set("amountPaid")} />
              </label>
            </>
          )}
          <label className="crm-field crm-span-3">
            <span className="crm-label">Notes on the invoice</span>
            <textarea className="crm-input crm-textarea" rows={2} value={f.notes} onChange={set("notes")} />
          </label>
        </div>

        <div className="crm-inv-totals">
          <span>Taxable value</span>
          <strong>{fmt(subtotal, cur)}</strong>
          {f.gstType === "cgst_sgst" && (
            <>
              <span>CGST {rate / 2}% + SGST {rate / 2}%</span>
              <strong>{fmt(tax, cur)}</strong>
            </>
          )}
          {f.gstType === "igst" && (
            <>
              <span>IGST {rate}%</span>
              <strong>{fmt(tax, cur)}</strong>
            </>
          )}
          <span className="crm-inv-total-l">Invoice total</span>
          <strong className="crm-inv-total-v">{fmt(total, cur)}</strong>
          {pay && (
            <span className="crm-muted" style={{ gridColumn: "1 / -1", fontSize: 12.5 }}>
              Paid so far is read from the payment ({fmt(pay.received, pay.currency)}); the payment itself is not changed.
            </span>
          )}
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
              {busy ? "Saving…" : initial ? "Save changes" : "Generate invoice"}
            </button>
          </span>
        </div>
      </form>
    </div>,
    host
  );
}

export default function InvoicesView({ rows, canAdd, canEdit, defaults }: { rows: InvoiceRow[]; canAdd: boolean; canEdit: boolean; defaults: Defaults }) {
  const router = useRouter();
  const viewOnly = useViewOnly();
  const { toast, ask, confirm } = useFeedback();
  const [editing, setEditing] = useState<InvoiceRow | "new" | null>(null);
  const [busy, setBusy] = useState(0);
  const edit = canEdit && !viewOnly;

  const send = async (inv: InvoiceRow) => {
    if (!inv.clientEmail) return toast("Add the client's email to the invoice first.", "error");
    const ok = await confirm({ title: `Email ${inv.number} to the client?`, message: `The PDF goes to ${inv.clientEmail}.`, confirmLabel: "Send" });
    if (!ok) return;
    setBusy(inv.id);
    const res = await fetch(`/api/crm/accounting/invoices/${inv.id}/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(0);
    if (!res?.ok || !json.ok) return toast(json.error || "Couldn't send.", "error");
    toast(`Invoice emailed to ${inv.clientEmail}`);
    router.refresh();
  };

  const cancel = async (inv: InvoiceRow) => {
    const reason = await ask({
      title: `Cancel invoice ${inv.number}?`,
      message: "It stays in the list as Cancelled and keeps its number (GST needs every number accounted for). The payment is not changed.",
      confirmLabel: "Cancel invoice",
      tone: "danger",
      input: { label: "Reason (optional)", optional: true },
    });
    if (reason === null) return;
    setBusy(inv.id);
    const res = await fetch("/api/crm/accounting/invoices", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: inv.id, cancel: true, reason }) }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(0);
    if (!res?.ok || !json.ok) return toast(json.error || "Couldn't cancel.", "error");
    toast(`Invoice ${inv.number} cancelled`);
    router.refresh();
  };

  return (
    <>
      {canAdd && !viewOnly && (
        <div style={{ display: "flex", justifyContent: "flex-end", padding: "12px 16px 0" }}>
          <button type="button" className="crm-act crm-act-dark" onClick={() => setEditing("new")}>
            + Generate invoice
          </button>
        </div>
      )}
      {!rows.length ? (
        <p className="crm-empty">No invoices here yet.</p>
      ) : (
        <div className="crm-table-scroll">
        <table className="crm-table crm-acc-table">
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Client</th>
              <th>Taxable / GST</th>
              <th>Total</th>
              <th>Paid / Due</th>
              <th>Status</th>
              <th style={{ textAlign: "center" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id} className={`crm-row${i.status === "cancelled" ? " is-off" : ""}`}>
                <td data-label="Invoice" className="crm-nowrap">
                  <span className="crm-strong">{i.number}</span>
                  <span className="crm-cell-sub">{i.issueDate}</span>
                  {i.orderNumber && <span className="crm-cell-sub">Order {i.orderNumber}</span>}
                  {i.emailedAt && <span className="crm-cell-sub">Emailed</span>}
                </td>
                <td data-label="Client" className="crm-cell-main">
                  <span className="crm-strong">{i.clientName}</span>
                  {i.companyName && <span className="crm-cell-sub">{i.companyName}</span>}
                  {i.clientGstin && <span className="crm-cell-sub">GSTIN {i.clientGstin}</span>}
                </td>
                <td data-label="Taxable / GST" className="crm-nowrap">
                  {fmt(i.subtotal, i.currency)}
                  <span className="crm-cell-sub">
                    {i.gstType === "none" ? "No GST" : `${i.gstType === "igst" ? "IGST" : "CGST+SGST"} ${i.gstRate}%: ${fmt(i.cgst + i.sgst + i.igst, i.currency)}`}
                  </span>
                </td>
                <td data-label="Total" className="crm-nowrap crm-strong">
                  {fmt(i.total, i.currency)}
                </td>
                <td data-label="Paid / Due" className="crm-nowrap">
                  {fmt(i.amountPaid, i.currency)}
                  {i.balance > 0 && <span className="crm-cell-sub">{fmt(i.balance, i.currency)} due</span>}
                </td>
                <td data-label="Status">
                  <span className={`crm-pill crm-inv-${i.status}`}>{STATUS_LABEL[i.status]}</span>
                  {i.cancelReason && <span className="crm-cell-sub">{i.cancelReason}</span>}
                </td>
                <td data-label="Actions" className="crm-nowrap" style={{ textAlign: "center" }}>
                  <div className="crm-tbl-actions">
                    {!viewOnly && (
                      <a className="crm-act crm-act-ghost crm-act-sm" href={`/api/crm/accounting/invoices/${i.id}/pdf`} target="_blank" rel="noreferrer">
                        PDF
                      </a>
                    )}
                    {edit && i.status !== "cancelled" && (
                      <>
                        <button type="button" className="crm-act crm-act-ghost crm-act-sm" disabled={busy === i.id} onClick={() => send(i)}>
                          Email
                        </button>
                        <button type="button" className="crm-act crm-act-ghost crm-act-sm" onClick={() => setEditing(i)}>
                          Edit
                        </button>
                        <button type="button" className="crm-act crm-act-ghost crm-act-sm crm-act-danger" disabled={busy === i.id} onClick={() => cancel(i)}>
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      {editing && <InvoiceForm initial={editing === "new" ? null : editing} defaults={defaults} onClose={() => setEditing(null)} onSaved={() => router.refresh()} />}
    </>
  );
}

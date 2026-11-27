"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import QuoteForm, { QUOTE_STATUS_OPTIONS, fmtMoney, quoteStatusLabel, type QuoteItem } from "@/components/crm/QuoteForm";
import { useFeedback } from "@/components/crm/Feedback";
import { useViewOnly } from "@/components/crm/ViewOnly";

/* Quotations list: change a status in place, edit, open the lead, delete (Admins) */
export default function QuotationsView({ rows, offset, canEdit, canDelete }: { rows: QuoteItem[]; offset: number; canEdit: boolean; canDelete: boolean }) {
  const router = useRouter();
  const viewOnly = useViewOnly();
  const { toast, ask } = useFeedback();
  const [editing, setEditing] = useState<QuoteItem | null>(null);
  const [busy, setBusy] = useState(0);
  const edit = canEdit && !viewOnly;

  const setStatus = async (q: QuoteItem, status: string) => {
    if (status === q.status) return;
    setBusy(q.id);
    const res = await fetch("/api/crm/quotations", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: q.id, status }) }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(0);
    if (!res?.ok || !json.ok) return toast(json.error || "Couldn't change the status.", "error");
    toast(status === "approved" ? "Quotation approved. The Sales Head and the Admins have been told." : `Quotation marked ${quoteStatusLabel(status)}`);
    router.refresh();
  };

  const remove = async (q: QuoteItem) => {
    const reason = await ask({
      title: `Delete quotation ${q.number}?`,
      message: `${q.clientName} · ${fmtMoney(q.amount, q.currency)}. It is removed from the list; the lead's history keeps a record.`,
      confirmLabel: "Delete",
      tone: "danger",
      input: { label: "Reason (optional)", optional: true },
    });
    if (reason === null) return;
    setBusy(q.id);
    const res = await fetch("/api/crm/quotations", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: q.id, reason }) }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(0);
    if (!res?.ok || !json.ok) return toast(json.error || "Couldn't delete.", "error");
    toast("Quotation deleted");
    router.refresh();
  };

  if (!rows.length) return <p className="crm-empty">No quotations match.</p>;
  return (
    <>
      <table className="crm-table">
        <thead>
          <tr>
            <th className="crm-col-num">Sr. No</th>
            <th>Quotation</th>
            <th>Client</th>
            <th>Service</th>
            <th>Amount</th>
            <th>Date</th>
            <th>Status</th>
            <th>Email reference</th>
            <th>By</th>
            {(edit || canDelete) && <th style={{ textAlign: "center" }}>Actions</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((q, i) => (
            <tr key={q.id} className="crm-row">
              <td data-label="Sr. No" className="crm-col-num">
                {offset + i + 1}
              </td>
              <td data-label="Quotation" className="crm-nowrap">
                <span className="crm-strong">{q.number}</span>
                {q.leadCode && q.leadSource && (
                  <a className="crm-cell-sub crm-link" href={`/crm/enquiries?open=${encodeURIComponent(`${q.leadSource}:${q.leadId}`)}`}>
                    Lead {q.leadCode}
                  </a>
                )}
              </td>
              <td data-label="Client" className="crm-cell-main">
                <span className="crm-strong">{q.clientName}</span>
                {q.companyName && <span className="crm-cell-sub">{q.companyName}</span>}
                {q.clientEmail && <span className="crm-cell-sub">{q.clientEmail}</span>}
              </td>
              <td data-label="Service">{q.service}</td>
              <td data-label="Amount" className="crm-nowrap crm-strong">
                {fmtMoney(q.amount, q.currency)}
              </td>
              <td data-label="Date" className="crm-nowrap">
                {new Date(`${q.quotationDate}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
              </td>
              <td data-label="Status">
                {edit ? (
                  <select className={`crm-status crm-quote-status crm-quote-status-${q.status}`} value={q.status} disabled={busy === q.id} onChange={(e) => setStatus(q, e.target.value)} aria-label={`Status of ${q.number}`}>
                    {QUOTE_STATUS_OPTIONS.map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className={`crm-pill crm-quote-pill-${q.status}`}>{quoteStatusLabel(q.status)}</span>
                )}
                {q.statusAt && q.status !== "sent" && (
                  <span className="crm-cell-sub" suppressHydrationWarning>
                    {new Date(q.statusAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                    {q.statusByName ? ` · ${q.statusByName}` : ""}
                  </span>
                )}
              </td>
              <td data-label="Email reference">{q.emailReference || <span className="crm-muted">—</span>}</td>
              <td data-label="By" className="crm-nowrap">
                {q.createdByName || <span className="crm-muted">—</span>}
              </td>
              {(edit || canDelete) && (
                <td data-label="Actions" className="crm-nowrap" style={{ textAlign: "center" }}>
                  <div className="crm-tbl-actions">
                    {edit && (
                      <button type="button" className="crm-tbl-btn crm-tbl-btn-edit" title="Edit quotation" aria-label={`Edit ${q.number}`} onClick={() => setEditing(q)}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                        </svg>
                      </button>
                    )}
                    {canDelete && !viewOnly && (
                      <button type="button" className="crm-tbl-btn crm-tbl-btn-del" title="Delete quotation" aria-label={`Delete ${q.number}`} disabled={busy === q.id} onClick={() => remove(q)}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="3 6 5 6 21 6" />
                          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                        </svg>
                      </button>
                    )}
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {editing && <QuoteForm initial={editing} onClose={() => setEditing(null)} onSaved={() => router.refresh()} />}
    </>
  );
}

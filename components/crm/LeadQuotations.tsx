"use client";

import { useCallback, useEffect, useState } from "react";
import QuoteForm, { QUOTE_STATUS_OPTIONS, fmtMoney, quoteStatusLabel, type QuoteItem } from "@/components/crm/QuoteForm";
import { useFeedback } from "@/components/crm/Feedback";

/*
 * The quotations of one lead (in the lead's panel): each with its amount,
 * date, status and email reference. The BDM records a new one and changes its
 * status here (Approved tells the Sales Head and the Admins).
 */
export default function LeadQuotations({
  lead,
  canEdit,
  onChanged,
}: {
  lead: { source: string; id: number; name: string; email?: string | null; company?: string | null; service?: string | null };
  canEdit: boolean;
  onChanged?: () => void | Promise<void>;
}) {
  const { toast } = useFeedback();
  const [items, setItems] = useState<QuoteItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [mayEdit, setMayEdit] = useState(canEdit);
  const [editing, setEditing] = useState<QuoteItem | "new" | null>(null);
  const [busy, setBusy] = useState(0);

  const load = useCallback(async () => {
    const res = await fetch(`/api/crm/quotations?leadSource=${encodeURIComponent(lead.source)}&leadId=${lead.id}`, { cache: "no-store" }).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) : null;
    if (json?.ok) {
      setItems(json.items || []);
      setMayEdit(canEdit && json.canEdit !== false);
    }
    setLoaded(true);
  }, [lead.source, lead.id, canEdit]);

  // the panel gives each lead its own copy of this card (key), so this runs once per lead
  useEffect(() => {
    let alive = true;
    fetch(`/api/crm/quotations?leadSource=${encodeURIComponent(lead.source)}&leadId=${lead.id}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!alive || !json?.ok) return;
        setItems(json.items || []);
        setMayEdit(canEdit && json.canEdit !== false);
      })
      .catch(() => {})
      .finally(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
  }, [lead.source, lead.id, canEdit]);

  const setStatus = async (q: QuoteItem, status: string) => {
    if (status === q.status) return;
    setBusy(q.id);
    const res = await fetch("/api/crm/quotations", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: q.id, status }) }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(0);
    if (!res?.ok || !json.ok) {
      toast(json.error || "Couldn't change the status.", "error");
      return;
    }
    toast(status === "approved" ? "Quotation approved. The Sales Head and the Admins have been told." : `Quotation marked ${quoteStatusLabel(status)}`);
    await load();
    await onChanged?.();
  };

  return (
    <div className="crm-drawer-card">
      <div className="crm-drawer-card-head">
        <span className="crm-drawer-card-title">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="8" y1="13" x2="16" y2="13" />
            <line x1="8" y1="17" x2="13" y2="17" />
          </svg>
          Quotations{items.length ? ` (${items.length})` : ""}
        </span>
        {mayEdit && (
          <button type="button" className="crm-act crm-act-dark crm-act-sm" onClick={() => setEditing("new")}>
            + Record quotation
          </button>
        )}
      </div>
      {!loaded ? (
        <p className="crm-drawer-card-empty">Loading…</p>
      ) : !items.length ? (
        <p className="crm-drawer-card-empty">No quotation recorded for this lead yet.</p>
      ) : (
        <ul className="crm-quote-list">
          {items.map((q) => (
            <li key={q.id} className="crm-quote-item">
              <div className="crm-quote-main">
                <strong>{q.number}</strong>
                <span className="crm-quote-amount">{fmtMoney(q.amount, q.currency)}</span>
                <span className="crm-cell-sub">
                  {q.service} · {new Date(`${q.quotationDate}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                  {q.createdByName ? ` · by ${q.createdByName}` : ""}
                </span>
                {q.emailReference && <span className="crm-cell-sub">Email: {q.emailReference}</span>}
                {q.remarks && <span className="crm-cell-sub">{q.remarks}</span>}
              </div>
              <div className="crm-quote-side">
                {mayEdit ? (
                  <select
                    className={`crm-status crm-quote-status crm-quote-status-${q.status}`}
                    value={q.status}
                    disabled={busy === q.id}
                    onChange={(e) => setStatus(q, e.target.value)}
                    aria-label={`Status of ${q.number}`}
                  >
                    {QUOTE_STATUS_OPTIONS.map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className={`crm-pill crm-quote-pill-${q.status}`}>{quoteStatusLabel(q.status)}</span>
                )}
                {mayEdit && (
                  <button type="button" className="crm-act crm-act-ghost crm-act-sm" onClick={() => setEditing(q)}>
                    Edit
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <QuoteForm
          initial={editing === "new" ? null : editing}
          lead={lead}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            await load();
            await onChanged?.();
          }}
        />
      )}
    </div>
  );
}

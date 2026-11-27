"use client";

import { useEffect, useState } from "react";

/* A paid (or part-paid) payment to invoice or refund: search by client, email, order no. or service */
export type PaymentRef = {
  table: "payments" | "payment_links";
  id: number;
  orderNumber: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  companyName: string;
  service: string;
  category: string;
  description: string;
  received: number;
  total: number;
  currency: string;
  status: string;
  paidAt: string | null;
  refunded: number;
  invoiced: string | null;
};

export const fmt = (n: number, cur = "USD") => (cur === "USD" ? "$" : `${cur} `) + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function PaymentPicker({ value, onPick, hint }: { value: PaymentRef | null; onPick: (p: PaymentRef | null) => void; hint?: (p: PaymentRef) => string }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<PaymentRef[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (value) return;
    let alive = true;
    const t = setTimeout(() => {
      setBusy(true);
      fetch(`/api/crm/accounting/payments?q=${encodeURIComponent(q)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => alive && j?.ok && setList(j.payments || []))
        .catch(() => {})
        .finally(() => alive && setBusy(false));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, value]);

  if (value) {
    return (
      <div className="crm-paypick-chosen">
        <div>
          <strong>{value.orderNumber}</strong> · {value.clientName}
          {value.companyName ? ` · ${value.companyName}` : ""}
          <span className="crm-cell-sub">
            {value.service} · received {fmt(value.received, value.currency)} of {fmt(value.total, value.currency)}
            {value.refunded ? ` · refunded ${fmt(value.refunded, value.currency)}` : ""}
            {hint ? ` · ${hint(value)}` : ""}
          </span>
        </div>
        <button type="button" className="crm-act crm-act-ghost crm-act-sm" onClick={() => onPick(null)}>
          Change
        </button>
      </div>
    );
  }
  return (
    <div className="crm-paypick">
      <input className="crm-input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search paid payments: client, email, order no. or service" aria-label="Find the payment" />
      <ul className="crm-paypick-list">
        {busy && !list.length && <li className="crm-muted">Loading…</li>}
        {!busy && !list.length && <li className="crm-muted">No paid payments match.</li>}
        {list.map((p) => (
          <li key={`${p.table}:${p.id}`}>
            <div
              role="button"
              tabIndex={0}
              className="crm-paypick-row"
              onClick={() => onPick(p)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onPick(p);
                }
              }}
            >
              <span style={{ display: "block" }}>
                <strong>{p.orderNumber}</strong> · {p.clientName}
                {p.companyName ? ` · ${p.companyName}` : ""}
              </span>
              <span className="crm-cell-sub" style={{ display: "block" }}>
                {p.service} · {p.status === "partially_paid" ? "part-paid" : "paid"} {fmt(p.received, p.currency)}
                {p.paidAt ? ` · ${p.paidAt.slice(0, 10)}` : ""}
                {p.invoiced ? ` · invoice ${p.invoiced}` : ""}
                {p.refunded ? ` · refunded ${fmt(p.refunded, p.currency)}` : ""}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

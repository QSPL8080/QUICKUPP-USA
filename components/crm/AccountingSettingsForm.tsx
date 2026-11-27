"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useFeedback } from "@/components/crm/Feedback";
import { useViewOnly } from "@/components/crm/ViewOnly";

/* The company details printed on invoices, and the GST defaults for new invoices */
export type SettingsValue = {
  companyName: string;
  companyAddress: string;
  companyEmail: string;
  companyPhone: string;
  companyGstin: string;
  companyState: string;
  invoicePrefix: string;
  sacCode: string;
  defaultGstType: "none" | "igst" | "cgst_sgst";
  defaultGstRate: number;
  invoiceTerms: string;
  zeroRatedNote: string;
};

export default function AccountingSettingsForm({ initial, canEdit }: { initial: SettingsValue; canEdit: boolean }) {
  const router = useRouter();
  const viewOnly = useViewOnly();
  const { toast } = useFeedback();
  const [f, setF] = useState({ ...initial, defaultGstRate: String(initial.defaultGstRate) });
  const [busy, setBusy] = useState(false);
  const edit = canEdit && !viewOnly;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const res = await fetch("/api/crm/accounting/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, defaultGstRate: Number(f.defaultGstRate) || 0 }) }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok || !json.ok) return toast(json.error || "Couldn't save.", "error");
    toast("Accounting settings saved");
    router.refresh();
  };

  const field = (k: keyof typeof f, label: string, opts: { wide?: boolean; placeholder?: string; area?: boolean } = {}) => (
    <label className={`crm-field${opts.wide ? " crm-span-2" : ""}`}>
      <span className="crm-label">{label}</span>
      {opts.area ? (
        <textarea className="crm-input crm-textarea" rows={2} value={String(f[k])} onChange={set(k)} disabled={!edit} placeholder={opts.placeholder} />
      ) : (
        <input className="crm-input" value={String(f[k])} onChange={set(k)} disabled={!edit} placeholder={opts.placeholder} />
      )}
    </label>
  );

  return (
    <form className="crm-card" onSubmit={save}>
      <div className="crm-card-head">
        <h2 className="crm-card-title">Invoice &amp; GST settings</h2>
      </div>
      <div className="crm-form-grid crm-form-grid-3">
        {field("companyName", "Company name on invoices")}
        {field("companyAddress", "Company address", { wide: true })}
        {field("companyEmail", "Company email")}
        {field("companyPhone", "Company phone")}
        {field("companyGstin", "Company GSTIN (if registered)", { placeholder: "27ABCDE1234F1Z5" })}
        {field("companyState", "Registered state", { placeholder: "e.g. Maharashtra" })}
        {field("invoicePrefix", "Invoice number prefix", { placeholder: "INV" })}
        {field("sacCode", "Default SAC code", { placeholder: "998361 (advertising services)" })}
        <label className="crm-field">
          <span className="crm-label">Default GST on new invoices</span>
          <select className="crm-input crm-select" value={f.defaultGstType} onChange={set("defaultGstType")} disabled={!edit}>
            <option value="none">No GST (export / zero-rated)</option>
            <option value="igst">IGST</option>
            <option value="cgst_sgst">CGST + SGST</option>
          </select>
        </label>
        <label className="crm-field">
          <span className="crm-label">Default GST rate %</span>
          <input className="crm-input" type="number" min="0" max="100" step="0.01" value={f.defaultGstRate} onChange={set("defaultGstRate")} disabled={!edit} />
        </label>
        {field("zeroRatedNote", "Note on invoices without GST", { wide: true, area: true })}
        {field("invoiceTerms", "Terms / thank-you line on every invoice", { wide: true, area: true })}
      </div>
      {edit && (
        <div className="crm-sales-foot">
          <button type="submit" className="crm-act crm-act-dark" disabled={busy}>
            {busy ? "Saving…" : "Save settings"}
          </button>
        </div>
      )}
    </form>
  );
}

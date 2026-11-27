import Link from "next/link";
import { actionAllowed, canAccess, leadPermsFor, requireArea } from "@/lib/crm/auth";
import { duplicateKeys } from "@/lib/crm/duplicates";
import { listLeads } from "@/lib/crm/data";
import { listAssignees } from "@/lib/crm/users";
import { ENQUIRY_STATUSES, ENQUIRY_STATUS_LABEL } from "@/lib/crm/leadOptions";
import LeadsView from "@/components/crm/LeadsView";
import AddLeadButton from "@/components/crm/AddLeadButton";
import { PageHead, Pager } from "@/components/crm/ListTools";
import { monthPeriod, viewerTimeZone } from "@/lib/crm/crmTime";

type Props = {
  searchParams: Promise<{
    q?: string;
    source?: string;
    status?: string;
    projectStatus?: string;
    channel?: string;
    from?: string;
    to?: string;
    page?: string;
    new?: string;
    open?: string;
    clients?: string;
    assignee?: string;
    followUp?: string;
  }>;
};
const FOLLOW_UPS = ["overdue", "today", "upcoming", "any"];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function EnquiriesPage({ searchParams }: Props) {
  const user = await requireArea("leads");
  // what this role may do here: a BDM/BDE sees only the leads assigned to them; an Accountant only looks
  const perms = leadPermsFor(user);
  const sp = await searchParams;
  const f = {
    q: sp.q || "",
    source: sp.source || "",
    status: sp.status || "",
    projectStatus: "",
    channel: sp.channel || "",
    from: DATE_RE.test(sp.from || "") ? (sp.from as string) : "",
    to: DATE_RE.test(sp.to || "") ? (sp.to as string) : "",
    clients: sp.clients === "1" || sp.clients === "0" ? sp.clients : "",
    // who it is assigned to (not for a BDM/BDE, who only see their own) and the next follow-up
    assignee: !perms.ownOnly && (sp.assignee === "none" || /^\d+$/.test(sp.assignee || "")) ? (sp.assignee as string) : "",
    followUp: FOLLOW_UPS.includes(sp.followUp || "") ? (sp.followUp as string) : "",
  };
  const tz = await viewerTimeZone();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: tz });
  const [data, assignees, team] = await Promise.all([
    listLeads({ ...f, assignedUserId: perms.ownOnly ? user.id : undefined, tz, today, page: Number(sp.page) || 1 }),
    perms.assign ? listAssignees() : Promise.resolve([]),
    perms.ownOnly ? Promise.resolve([]) : listAssignees(),
  ]);
  // the "Duplicate" tag: leads on this page whose email or phone another lead also has
  const dups = await duplicateKeys(data.items);
  for (const r of data.items) r.duplicate = dups.has(r.key);
  const quotes = { view: canAccess(user, "quotations"), edit: canAccess(user, "quotations") && actionAllowed(user, "quotations", "add") };

  // month links: the month shown in the date filter (or this month), and the ones either side
  const period = monthPeriod(f.from, f.to, tz);
  const isWholeMonth = period.isWholeMonth;
  const monthHref = (offset: number) => {
    const r = period.range(offset);
    const p = new URLSearchParams();
    if (f.q) p.set("q", f.q);
    if (f.source) p.set("source", f.source);
    if (f.status) p.set("status", f.status);
    if (f.projectStatus) p.set("projectStatus", f.projectStatus);
    if (f.channel) p.set("channel", f.channel);
    if (f.clients) p.set("clients", f.clients);
    if (f.assignee) p.set("assignee", f.assignee);
    if (f.followUp) p.set("followUp", f.followUp);
    p.set("from", r.from);
    p.set("to", r.to);
    return `?${p.toString()}`;
  };
  const monthLabel = period.label;

  const exportHref = `/api/crm/enquiries/export?${new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString()}`;
  const filtered = Boolean(f.q || f.source || f.status || f.channel || f.from || f.to || f.clients || f.assignee || f.followUp);

  const sourceHref = (s: string) => {
    const p = new URLSearchParams();
    if (f.q) p.set("q", f.q);
    if (s) p.set("source", s);
    if (f.status) p.set("status", f.status);
    if (f.projectStatus) p.set("projectStatus", f.projectStatus);
    if (f.channel) p.set("channel", f.channel);
    if (f.from) p.set("from", f.from);
    if (f.to) p.set("to", f.to);
    if (f.clients) p.set("clients", f.clients);
    if (f.assignee) p.set("assignee", f.assignee);
    if (f.followUp) p.set("followUp", f.followUp);
    const qs = p.toString();
    return qs ? `?${qs}` : "/crm/enquiries";
  };

  return (
    <>
      <PageHead
        title={perms.ownOnly ? "My Enquiries" : "All Enquiries"}
        sub={
          perms.ownOnly
            ? "The leads assigned to you, from every form and manual entry. Newest first."
            : "Every lead in one place — Contact form, the four service forms, YouTube promotion, industry pages and manual leads. Newest first."
        }
      >
        <a href={exportHref} className="crm-act crm-act-ghost">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
          </svg>
          Export CSV
        </a>
        {perms.add && <AddLeadButton />}
      </PageHead>

      {/* Quick source tabs: All, Contact Form, Service Forms (4), YouTube Promotion, Industry Pages, Manual */}
      <div className="crm-payments-tabs" style={{ marginBottom: "1rem" }}>
        <Link
          href={sourceHref("")}
          className={`crm-payments-tab ${!f.source ? "is-active" : ""}`}
        >
          <span>All Leads</span>
          <span className="crm-tab-badge">{data.counts?.all ?? 0}</span>
        </Link>
        <Link
          href={sourceHref("contact")}
          className={`crm-payments-tab ${f.source === "contact" ? "is-active" : ""}`}
        >
          <span>Contact Form</span>
          <span className="crm-tab-badge">{data.counts?.contact ?? 0}</span>
        </Link>
        <Link
          href={sourceHref("services")}
          className={`crm-payments-tab ${f.source === "services" ? "is-active" : ""}`}
        >
          <span>Service Forms (4)</span>
          <span className="crm-tab-badge">{data.counts?.services ?? 0}</span>
        </Link>
        <Link
          href={sourceHref("youtube")}
          className={`crm-payments-tab ${f.source === "youtube" ? "is-active" : ""}`}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" style={{ color: "#ef4444" }}>
            <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
          </svg>
          <span>YouTube Promotion</span>
          <span className="crm-tab-badge">{data.counts?.youtube ?? 0}</span>
        </Link>
        <Link
          href={sourceHref("industries")}
          className={`crm-payments-tab ${f.source === "industries" ? "is-active" : ""}`}
        >
          <span>Industry Pages</span>
          <span className="crm-tab-badge">{data.counts?.industries ?? 0}</span>
        </Link>
        <Link
          href={sourceHref("manual")}
          className={`crm-payments-tab ${f.source === "manual" ? "is-active" : ""}`}
        >
          <span>Manual Leads</span>
          <span className="crm-tab-badge">{data.counts?.manual ?? 0}</span>
        </Link>
      </div>

      <form className="crm-filters crm-filters-wrap" method="get">
        <label className="crm-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
          <input className="crm-input" type="search" name="q" defaultValue={f.q} placeholder="Search name, email, phone, company or service" aria-label="Search" />
        </label>
        <select className="crm-input crm-select" name="source" defaultValue={f.source} aria-label="Source">
          <option value="">All sources</option>
          <option value="contact">Contact Form</option>
          <option value="services">Service Forms (4)</option>
          <option value="youtube">YouTube Video Promotion</option>
          <option value="industries">Industry Pages</option>
          <option value="manual">Added Manually</option>
          <optgroup label="Individual Service Forms">
            <option value="digital-marketing">Digital Marketing</option>
            <option value="ai-automation">AI & Automation</option>
            <option value="it-services">IT Services</option>
            <option value="staff-augmentation">Staff Augmentation</option>
          </optgroup>
        </select>
        <select className="crm-input crm-select" name="status" defaultValue={f.status} aria-label="Lead status">
          <option value="">All lead statuses</option>
          {ENQUIRY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {ENQUIRY_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <select className="crm-input crm-select" name="channel" defaultValue={f.channel} aria-label="Lead channel">
          <option value="">All channels</option>
          <option value="Website">Website</option>
          <option value="Manual">Manual</option>
          <option value="Meta">Meta Ads</option>
          <option value="Google">Google Ads</option>
        </select>
        {!perms.ownOnly && (
          <select className="crm-input crm-select" name="assignee" defaultValue={f.assignee} aria-label="Assigned to">
            <option value="">Anyone (assigned or not)</option>
            <option value="none">Not assigned yet</option>
            {team.map((t) => (
              <option key={t.id} value={String(t.id)}>
                {t.name} ({t.role === "bdm" ? "BDM" : "BDE"})
              </option>
            ))}
          </select>
        )}
        <select className="crm-input crm-select" name="followUp" defaultValue={f.followUp} aria-label="Next follow-up">
          <option value="">Any follow-up</option>
          <option value="overdue">Follow-up overdue</option>
          <option value="today">Follow up today</option>
          <option value="upcoming">Follow-up upcoming</option>
          <option value="any">Has a follow-up date</option>
        </select>
        <select className="crm-input crm-select" name="clients" defaultValue={f.clients} aria-label="Clients">
          <option value="">Leads and clients</option>
          <option value="1">Clients only (paid)</option>
          <option value="0">Not yet clients</option>
        </select>
        <span className="crm-date-range">
          <input className="crm-input" type="date" name="from" defaultValue={f.from} aria-label="Received from" />
          <span className="crm-muted">to</span>
          <input className="crm-input" type="date" name="to" defaultValue={f.to} aria-label="Received to" />
        </span>
        <button type="submit" className="crm-act crm-act-dark">
          Apply
        </button>
        {filtered && (
          <Link href="?" className="crm-act crm-act-ghost">
            Clear
          </Link>
        )}
      </form>

      <div className="crm-period">
        <span className="crm-period-label">Period</span>
        <Link href={monthHref(-1)} className="crm-icon-act crm-period-step" aria-label="Previous month">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </Link>
        <Link href={monthHref(0)} className={`crm-period-month${isWholeMonth ? " is-on" : ""}`}>
          {monthLabel}
        </Link>
        <Link href={monthHref(1)} className="crm-icon-act crm-period-step" aria-label="Next month">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </Link>
        <span className="crm-muted crm-period-count">
          {data.total} {data.total === 1 ? "lead" : "leads"}
          {filtered ? " match the filters" : " in total"}
        </span>
      </div>

      <div className="crm-card crm-card-flush">
        <LeadsView
          rows={data.items}
          offset={(data.page - 1) * data.pageSize}
          assignees={assignees}
          perms={perms}
          currentUser={user}
          openNew={sp.new === "1" && perms.add}
          openKey={sp.open || ""}
          quotes={quotes}
        />
        <Pager {...data} q={f.q} status={f.status} extra={{ source: f.source, channel: f.channel, from: f.from, to: f.to, clients: f.clients, assignee: f.assignee, followUp: f.followUp }} />
      </div>
    </>
  );
}

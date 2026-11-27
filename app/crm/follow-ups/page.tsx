import Link from "next/link";
import { leadPermsFor, requireArea } from "@/lib/crm/auth";
import { followUpCounts, listLeads } from "@/lib/crm/data";
import { listAssignees } from "@/lib/crm/users";
import FollowUpsView from "@/components/crm/FollowUpsView";
import { PageHead, Pager } from "@/components/crm/ListTools";
import { viewerTimeZone } from "@/lib/crm/crmTime";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tab?: string; assignee?: string; q?: string; page?: string }> };
const TABS = [
  ["overdue", "Overdue"],
  ["today", "Today"],
  ["upcoming", "Upcoming"],
] as const;

/*
 * Follow-ups: every lead with a next follow-up date, split into Overdue, Today
 * and Upcoming. A BDE/BDM sees their own leads; the Sales Head and Admins see
 * everyone's and can look at one team member's. The date comes from the lead
 * (Sales details) or from the meeting notes of a meeting for the lead.
 */
export default async function FollowUpsPage({ searchParams }: Props) {
  const user = await requireArea("followups");
  const perms = leadPermsFor(user);
  const sp = await searchParams;
  const tab = TABS.some(([k]) => k === sp.tab) ? (sp.tab as string) : "overdue";
  const assignee = !perms.ownOnly && (sp.assignee === "none" || /^\d+$/.test(sp.assignee || "")) ? (sp.assignee as string) : "";
  const q = sp.q || "";
  const tz = await viewerTimeZone();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: tz });
  const owner = perms.ownOnly ? user.id : undefined;
  const [data, counts, team] = await Promise.all([
    listLeads({ q, followUp: tab, today, assignedUserId: owner, assignee, sort: "followUp", page: Number(sp.page) || 1 }),
    followUpCounts(today, owner, assignee),
    perms.ownOnly ? Promise.resolve([]) : listAssignees(),
  ]);
  const href = (t: string) => {
    const p = new URLSearchParams({ tab: t });
    if (assignee) p.set("assignee", assignee);
    if (q) p.set("q", q);
    return `?${p.toString()}`;
  };
  return (
    <>
      <PageHead
        title={perms.ownOnly ? "My Follow-ups" : "Follow-ups"}
        sub="Leads to follow up with, soonest first. Set the date on the lead (Sales details) or in the meeting notes; an overdue follow-up is also emailed to whoever works the lead."
      />
      <div className="crm-payments-tabs" style={{ marginBottom: "1rem" }}>
        {TABS.map(([k, label]) => (
          <Link key={k} href={href(k)} className={`crm-payments-tab ${tab === k ? "is-active" : ""}${k === "overdue" && counts.overdue ? " crm-tab-alert" : ""}`}>
            <span>{label}</span>
            <span className="crm-tab-badge">{counts[k] ?? 0}</span>
          </Link>
        ))}
      </div>
      <form className="crm-filters crm-filters-wrap" method="get">
        <input type="hidden" name="tab" value={tab} />
        <label className="crm-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
          <input className="crm-input" type="search" name="q" defaultValue={q} placeholder="Search name, email, phone or company" aria-label="Search" />
        </label>
        {!perms.ownOnly && (
          <select className="crm-input crm-select" name="assignee" defaultValue={assignee} aria-label="Team member">
            <option value="">Everyone</option>
            <option value="none">Not assigned yet</option>
            {team.map((t) => (
              <option key={t.id} value={String(t.id)}>
                {t.name} ({t.role === "bdm" ? "BDM" : "BDE"})
              </option>
            ))}
          </select>
        )}
        <button type="submit" className="crm-act crm-act-dark">
          Apply
        </button>
        {(q || assignee) && (
          <Link href={href(tab).replace(/&?(assignee|q)=[^&]*/g, "")} className="crm-act crm-act-ghost">
            Clear
          </Link>
        )}
      </form>
      <div className="crm-card crm-card-flush">
        <FollowUpsView rows={data.items} offset={(data.page - 1) * data.pageSize} today={today} canEdit={perms.edit} />
        <Pager {...data} q={q} status="" extra={{ tab, assignee }} />
      </div>
    </>
  );
}

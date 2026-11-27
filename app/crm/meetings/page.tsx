import Link from "next/link";
import { meetingPermsFor, requireArea } from "@/lib/crm/auth";
import { listAssignees } from "@/lib/crm/users";
import { listMeetings, meetingCounts, meetingsVersion, MEETING_STATUSES, MEETING_STATUS_LABEL, syncMeetings, type SyncResult } from "@/lib/crm/calendly";
import MeetingsView from "@/components/crm/MeetingsView";
import { PageHead, Pager } from "@/components/crm/ListTools";
import BdmAvailability from "@/components/crm/BdmAvailability";
import { bdmAvailability } from "@/lib/crm/bdmAvailability";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ q?: string; status?: string; when?: string; page?: string; open?: string; allocation?: string; bdm?: string }> };

export default async function MeetingsPage({ searchParams }: Props) {
  const user = await requireArea("meetings");
  // a BDM/BDE sees only the meetings they scheduled and the ones assigned to them
  const perms = meetingPermsFor(user);
  const visibleTo = perms.ownOnly ? user.id : undefined;
  const sp = await searchParams;
  const f = {
    q: sp.q || "",
    status: (MEETING_STATUSES as readonly string[]).includes(sp.status || "") ? (sp.status as string) : "",
    when: sp.when === "upcoming" || sp.when === "past" ? sp.when : "",
    // Pending BDM allocation (coming meetings with no BDM), and one BDM's meetings (Sales Head, Admins, Viewers)
    allocation: !perms.ownOnly && (sp.allocation === "pending" || sp.allocation === "assigned") ? sp.allocation : "",
    bdm: !perms.ownOnly && /^\d+$/.test(sp.bdm || "") ? (sp.bdm as string) : "",
  };
  const showLoad = !perms.ownOnly && (perms.assign || user.role === "viewer");
  // bring in what changed in Calendly first (never wait on Calendly for long)
  const sync: SyncResult = await Promise.race([
    syncMeetings({ maxAgeMs: 5_000 }),
    new Promise<SyncResult>((r) => setTimeout(() => r({ ok: true, configured: true }), 7000)),
  ]);
  const [data, version, counts, bdms, load] = await Promise.all([
    listMeetings({ ...f, bdm: f.bdm ? Number(f.bdm) : undefined, visibleTo, page: Number(sp.page) || 1 }),
    meetingsVersion().catch(() => ""),
    meetingCounts(visibleTo),
    perms.assign ? listAssignees(["bdm"]) : Promise.resolve([]),
    showLoad ? bdmAvailability() : Promise.resolve([]),
  ]);
  const chipHref = (status: string) => {
    const q = new URLSearchParams();
    if (f.q) q.set("q", f.q);
    if (f.when) q.set("when", f.when);
    if (status) q.set("status", status);
    if (f.bdm) q.set("bdm", f.bdm);
    const s = q.toString();
    return s ? `?${s}` : "?";
  };
  const filtered = Boolean(f.q || f.status || f.when || f.allocation || f.bdm);

  return (
    <>
      <PageHead
        title={perms.ownOnly ? "My Meetings" : "Calendly Meetings"}
        sub={
          perms.ownOnly
            ? "The meetings you scheduled and the ones assigned to you. Arrange a call for one of your leads or for anyone, and add your notes after each meeting."
            : "Meetings booked through the website and Calendly. Arrange, reschedule, edit, and cancel meetings directly with two-way Calendly & CRM synchronization."
        }
      >
        <a href={`/api/crm/meetings/export${filtered ? `?${new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString()}` : ""}`} className="crm-act crm-act-ghost">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
          </svg>
          Export CSV
        </a>
      </PageHead>

      {!sync.configured && (
        <p className="crm-alert crm-meet-note" role="status">
          Calendly personal access token not configured in <code>CALENDLY_TOKEN</code>. Real-time website bookings and local CRM meeting management work automatically. To enable direct Calendly API cancellations and single-use link generation, add your Calendly token to <code>.env.local</code>.
        </p>
      )}
      {sync.configured && !sync.ok && (
        <p className="crm-alert crm-meet-note" role="status">
          Couldn&apos;t reach Calendly just now, so the list may be a little behind. It will try again in a minute.
        </p>
      )}

      {showLoad && <BdmAvailability initial={load} canChange={perms.assign} pending={counts.pending || 0} />}

      <nav className="crm-meet-chips" aria-label="Meeting status">
        {[["", "All", counts.total], ...MEETING_STATUSES.map((k) => [k, MEETING_STATUS_LABEL[k], counts[k]])].map(([k, label, n]) => (
          <Link key={String(k)} href={chipHref(String(k))} className={`crm-meet-chip${f.status === k ? " is-on" : ""}`} aria-current={f.status === k ? "page" : undefined}>
            {label}
            <span className="crm-meet-chip-n">{n}</span>
          </Link>
        ))}
        {!perms.ownOnly && (
          <Link href="?allocation=pending" className={`crm-meet-chip crm-meet-chip-pending${f.allocation === "pending" ? " is-on" : ""}`} aria-current={f.allocation === "pending" ? "page" : undefined}>
            Pending BDM allocation
            <span className="crm-meet-chip-n">{counts.pending || 0}</span>
          </Link>
        )}
      </nav>

      <form className="crm-filters" method="get">
        <label className="crm-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
          <input className="crm-input" type="search" name="q" defaultValue={f.q} placeholder="Search name, email or meeting" aria-label="Search" />
        </label>
        <select className="crm-input crm-select" name="when" defaultValue={f.when} aria-label="When">
          <option value="">All meetings</option>
          <option value="upcoming">Upcoming</option>
          <option value="past">Past</option>
        </select>
        {!perms.ownOnly && (
          <select className="crm-input crm-select" name="allocation" defaultValue={f.allocation} aria-label="BDM allocation">
            <option value="">Any BDM allocation</option>
            <option value="pending">Pending BDM allocation</option>
            <option value="assigned">Assigned to a BDM</option>
          </select>
        )}
        {!perms.ownOnly && load.length > 0 && (
          <select className="crm-input crm-select" name="bdm" defaultValue={f.bdm} aria-label="BDM">
            <option value="">All BDMs</option>
            {load.map((b) => (
              <option key={b.id} value={String(b.id)}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        <select className="crm-input crm-select" name="status" defaultValue={f.status} aria-label="Status">
          <option value="">All statuses</option>
          {MEETING_STATUSES.map((s) => (
            <option key={s} value={s}>
              {MEETING_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <button type="submit" className="crm-act crm-act-dark">
          Apply
        </button>
        {filtered && (
          <Link href="?" className="crm-act crm-act-ghost">
            Clear
          </Link>
        )}
      </form>

      <div className="crm-card crm-card-flush">
        <MeetingsView
          rows={data.items}
          version={version}
          live={sync.configured}
          perms={perms}
          bdms={bdms.map((b) => ({ id: b.id, name: b.name }))}
          openId={Number(sp.open) || undefined}
        />
        <Pager {...data} q={f.q} status={f.status} extra={{ when: f.when, allocation: f.allocation, bdm: f.bdm }} />
      </div>
    </>
  );
}

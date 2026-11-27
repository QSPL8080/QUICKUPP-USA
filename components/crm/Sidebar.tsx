"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import "@/app/crm/crm-more.css";
import { SideHide } from "@/components/crm/SideToggle";
import { canAccess, roleName, type CrmRole, type PermOverrides } from "@/lib/crm/roles";

type NavUser = { id: number; name: string; email: string; role: CrmRole; perm?: PermOverrides };

const I = {
  dashboard: "M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z",
  contact: "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM22 7l-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7",
  meetings: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01",
  payments: "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM2 10h20M6 15h4",
  jobs: "M10 6V5a2 2 0 0 1 2-2h0a2 2 0 0 1 2 2v1M4 6h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM2 12h20",
  blogs: "M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5zM6 6h10M6 10h10M6 14h6",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  clients: "M20 7h-4V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2zM10 5h4v2h-4zM2 13h20",
  trash: "M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6",
  logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  menu: "M4 6h16M4 12h16M4 18h16",
  chevron: "M6 9l6 6 6-6",
  site: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3",
  quotes: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5",
  followups: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  reports: "M3 3v18h18M7 15l4-4 3 3 5-6",
  audit: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  perms: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 12l2 2 4-4",
  accounting: "M4 2h16v20l-3-2-3 2-2-2-2 2-3-2-3 2zM8 7h8M8 11h8M8 15h5",
  pdash: "M21.21 15.89A10 10 0 1 1 8 2.83M22 12A10 10 0 0 0 12 2v10z",
  applicants: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 15h6M9 18h4M12 12a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
};

/** Shown instead of the dot on a sub-link when the menu is folded to icons */
const RailIcon = ({ d }: { d: string }) => (
  <span className="crm-rail-ico" aria-hidden="true">
    <Icon d={d} />
  </span>
);

const Icon = ({ d }: { d: string }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);


export default function CrmSidebar({ user, newCounts }: { user: NavUser; newCounts: Record<string, number> }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // each role sees only its own tabs (lib/crm/roles)
  const can = (area: Parameters<typeof canAccess>[1]) => canAccess(user, area);
  const seo = user.role === "seo";
  const [leaving, setLeaving] = useState(false);
  const on = (href: string) => (href === "/crm" ? pathname === "/crm" : pathname.startsWith(href));
  const payOn = pathname.startsWith("/crm/payments");
  const payDash = pathname.startsWith("/crm/payments/dashboard");
  const [payOpen, setPayOpen] = useState(payOn);
  const [wasPayOn, setWasPayOn] = useState(payOn);
  if (wasPayOn !== payOn) {
    setWasPayOn(payOn);
    if (payOn) setPayOpen(true);
  }

  const logout = async () => {
    setLeaving(true);
    await fetch("/api/crm/logout", { method: "POST" }).catch(() => null);
    try {
      localStorage.setItem("qs_crm_signed_out", String(Date.now()));
    } catch {
      /* storage unavailable */
    }
    router.replace("/login");
    router.refresh();
  };

  const badge = (key: string) => (newCounts[key] ? <span className="crm-nav-badge">{newCounts[key]}</span> : null);

  return (
    <>
      <div className="crm-topbar">
        <button type="button" className="crm-icon-act" onClick={() => setOpen((o) => !o)} aria-label="Open menu" aria-expanded={open}>
          <Icon d={I.menu} />
        </button>
        <img src="/images/quickupp-logo-white.png" alt="Quickupp Softech" className="crm-topbar-logo" />
      </div>

      <aside className={`crm-side${open ? " is-open" : ""}`}>
        <div className="crm-side-brand">
          <img src="/images/quickupp-logo-white.png" alt="Quickupp Softech" className="crm-side-logo" />
          <img src="/icon.png" alt="" aria-hidden="true" className="crm-side-mark" />
          <SideHide userId={user.id} />
        </div>

        <nav className="crm-nav" aria-label="CRM" onClick={() => setOpen(false)}>
          {can("dashboard") && (
            <Link href="/crm" className={`crm-nav-link${on("/crm") ? " is-on" : ""}`} title="Dashboard">
              <Icon d={I.dashboard} />
              <span>Dashboard</span>
            </Link>
          )}
          {can("leads") && (
            <Link href="/crm/enquiries" className={`crm-nav-link${on("/crm/enquiries") ? " is-on" : ""}`} title={user.role === "bdm" || user.role === "bde" ? "My Enquiries" : "All Enquiries"}>
              <Icon d={I.contact} />
              <span>{user.role === "bdm" || user.role === "bde" ? "My Enquiries" : "All Enquiries"}</span>
              {badge("leads")}
            </Link>
          )}

          {can("followups") && (
            <Link href="/crm/follow-ups" className={`crm-nav-link${on("/crm/follow-ups") ? " is-on" : ""}`} title={user.role === "bdm" || user.role === "bde" ? "My Follow-ups" : "Follow-ups"}>
              <Icon d={I.followups} />
              <span>{user.role === "bdm" || user.role === "bde" ? "My Follow-ups" : "Follow-ups"}</span>
              {badge("followups")}
            </Link>
          )}

          {can("meetings") && (
            <Link href="/crm/meetings" className={`crm-nav-link${on("/crm/meetings") ? " is-on" : ""}`} title="Calendly Meetings">
              <Icon d={I.meetings} />
              <span>Calendly Meetings</span>
            </Link>
          )}

          {can("quotations") && (
            <Link href="/crm/quotations" className={`crm-nav-link${on("/crm/quotations") ? " is-on" : ""}`} title="Quotations">
              <Icon d={I.quotes} />
              <span>Quotations</span>
            </Link>
          )}

          {can("payments") && (
            <>
              <button
                type="button"
                className={`crm-nav-link crm-nav-toggle${payOn ? " is-group-on" : ""}${payOpen ? " is-open" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setPayOpen((o) => !o);
                }}
                aria-expanded={payOpen}
                aria-controls="crm-nav-payments"
                title="Payments"
              >
                <Icon d={I.payments} />
                <span>Payments</span>
                <span className="crm-nav-chevron" aria-hidden="true">
                  <Icon d={I.chevron} />
                </span>
              </button>
              <div id="crm-nav-payments" className={`crm-nav-sub crm-nav-collapse${payOpen ? " is-open" : ""}`} hidden={!payOpen}>
                <Link href="/crm/payments/dashboard" className={`crm-nav-link crm-nav-sublink${payDash ? " is-on" : ""}`} title="Payments Dashboard">
                  <span className="crm-nav-dot" aria-hidden="true" />
                  <RailIcon d={I.pdash} />
                  <span>Payments Dashboard</span>
                </Link>
                <Link href="/crm/payments" className={`crm-nav-link crm-nav-sublink${payOn && !payDash ? " is-on" : ""}`} title="All Payments">
                  <span className="crm-nav-dot" aria-hidden="true" />
                  <RailIcon d={I.payments} />
                  <span>All Payments</span>
                </Link>
              </div>
            </>
          )}

          {can("accounting") && (
            <Link href="/crm/accounting" className={`crm-nav-link${on("/crm/accounting") ? " is-on" : ""}`} title="Accounting">
              <Icon d={I.accounting} />
              <span>Accounting</span>
            </Link>
          )}

          {can("clients") && (
            <Link href="/crm/clients" className={`crm-nav-link${on("/crm/clients") ? " is-on" : ""}`} title="Clients">
              <Icon d={I.clients} />
              <span>Clients</span>
            </Link>
          )}

          {can("reports") && (
            <Link href="/crm/reports" className={`crm-nav-link${on("/crm/reports") ? " is-on" : ""}`} title="Reports">
              <Icon d={I.reports} />
              <span>Reports</span>
            </Link>
          )}

          {can("blogs") && (
            <Link href="/crm/blogs" className={`crm-nav-link${on("/crm/blogs") ? " is-on" : ""}`} title="Blogs (Website)">
              <Icon d={I.blogs} />
              <span>Blogs (Website)</span>
            </Link>
          )}

          {(can("jobs") || can("applications")) && (
            <>
              <p className="crm-nav-group">
                <Icon d={I.jobs} />
                <span>Careers</span>
              </p>
              <div className="crm-nav-sub">
                {can("jobs") && (
                  <Link href="/crm/jobs" className={`crm-nav-link crm-nav-sublink${on("/crm/jobs") ? " is-on" : ""}`} title="Job Openings (Website)">
                    <span className="crm-nav-dot" aria-hidden="true" />
                    <RailIcon d={I.jobs} />
                    <span>Job Openings (Website)</span>
                  </Link>
                )}
                {can("applications") && !seo && (
                  <Link href="/crm/applications" className={`crm-nav-link crm-nav-sublink${on("/crm/applications") ? " is-on" : ""}`} title="Job Applications">
                    <span className="crm-nav-dot" aria-hidden="true" />
                    <RailIcon d={I.applicants} />
                    <span>Job Applications</span>
                    {badge("applications")}
                  </Link>
                )}
              </div>
            </>
          )}

          {can("users") && (
            <Link href="/crm/users" className={`crm-nav-link${on("/crm/users") ? " is-on" : ""}`} title="Team & Users">
              <Icon d={I.users} />
              <span>Team &amp; Users</span>
            </Link>
          )}

          {can("permissions") && (
            <Link href="/crm/permissions" className={`crm-nav-link${on("/crm/permissions") ? " is-on" : ""}`} title="Permissions">
              <Icon d={I.perms} />
              <span>Permissions</span>
            </Link>
          )}

          {can("audit") && (
            <Link href="/crm/audit" className={`crm-nav-link${on("/crm/audit") ? " is-on" : ""}`} title="Audit Log">
              <Icon d={I.audit} />
              <span>Audit Log</span>
            </Link>
          )}

          {can("trash") && (
            <Link href="/crm/bin" className={`crm-nav-link${on("/crm/bin") ? " is-on" : ""}`} title="Bin">
              <Icon d={I.trash} />
              <span>Bin</span>
              {badge("trash")}
            </Link>
          )}
        </nav>

        <div className="crm-side-foot">
          <a href="/" className="crm-nav-link crm-nav-site" target="_blank" rel="noreferrer" title="View website">
            <Icon d={I.site} />
            <span>View website</span>
          </a>
          <div className={`crm-user${on("/crm/profile") ? " is-on" : ""}`}>
            <Link href="/crm/profile" className="crm-user-link" onClick={() => setOpen(false)} title={`${user.name} · My profile`}>
              <span className="crm-avatar" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>
              <span className="crm-user-text">
                <span className="crm-user-name">{user.name}</span>
                <span className="crm-user-role">{roleName(user.role)}</span>
              </span>
            </Link>
            <button type="button" className="crm-icon-act crm-logout" onClick={logout} disabled={leaving} aria-label="Sign out" title="Sign out">
              <Icon d={I.logout} />
            </button>
          </div>
        </div>
      </aside>
      {open && <div className="crm-scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
    </>
  );
}

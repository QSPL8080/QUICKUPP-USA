/*
 * CRM roles and what each may open or do. No server code here, so the CRM
 * screens can use the same rules as the server.
 */

export type CrmRole = "super_admin" | "admin" | "sales_head" | "seo" | "viewer" | "hr" | "bdm" | "bde" | "accountant";

/*
 * What each role may open.
 * - Super Admin and Admin: everything, Team & Users included. Only the Super
 *   Admin deletes for good and has the Bin; an Admin's delete moves the
 *   record to that bin.
 * - Sales Head: the whole sales side (Dashboard, All Enquiries, Meetings,
 *   Quotations, Follow-ups, Payments and payment links, Clients, Reports):
 *   assigns leads to BDEs/BDMs and meetings to BDMs, makes payment links. No
 *   Team & Users, and no deleting.
 * - Viewer: every tab, only to look (every change is refused in proxy.ts), plus
 *   their own profile and password.
 * - BDM and BDE: their own Dashboard, All Enquiries (only the leads assigned to
 *   them), Calendly Meetings (only the meetings they scheduled, or that are
 *   assigned to them) and Follow-ups; a BDM also Quotations.
 * - Accountant: their Dashboard, Payments (payment links included), Accounting
 *   (invoices with GST, refunds, GST register, financial report), Clients,
 *   and All Enquiries to look at (no editing, assigning or deleting leads).
 * - SEO: only the website's Blogs and Job Openings. HR: only Job Openings and
 *   Job Applications, with full editing there.
 * Everyone has their own profile. The Super Admin can switch tabs on or off
 * and switch off adding, editing or deleting for each role (Permissions page,
 * lib/crm/permissions): those choices travel with the user as `perm`.
 */
export type CrmArea =
  | "dashboard"
  | "leads"
  | "meetings"
  | "quotations"
  | "followups"
  | "payments"
  | "accounting"
  | "clients"
  | "reports"
  | "applications"
  | "jobs"
  | "blogs"
  | "profile"
  | "users"
  | "trash"
  | "audit"
  | "permissions";
const SEO_AREAS: readonly CrmArea[] = ["blogs", "jobs", "profile"];
/** HR: only the Careers tabs (job openings and job applications), with full editing there */
const HR_AREAS: readonly CrmArea[] = ["jobs", "applications", "profile"];
/** BDM: their own dashboard, leads, meetings, quotations and follow-ups */
const BDM_AREAS: readonly CrmArea[] = ["dashboard", "leads", "meetings", "quotations", "followups", "profile"];
/** BDE (pre-sales): their own dashboard, leads, meetings and follow-ups */
const BDE_AREAS: readonly CrmArea[] = ["dashboard", "leads", "meetings", "followups", "profile"];
/** Sales Head: the whole sales side, no Team & Users, no Bin, no Careers or Blogs */
const SALES_HEAD_AREAS: readonly CrmArea[] = ["dashboard", "leads", "meetings", "quotations", "followups", "payments", "clients", "reports", "profile"];
/** Accountant: their dashboard, payments and clients, and the leads to look at */
const ACCOUNTANT_AREAS: readonly CrmArea[] = ["dashboard", "leads", "payments", "accounting", "clients", "profile"];
/** Only the Super Admin: the Bin, the Audit Log and the Permissions page */
const SUPER_ADMIN_ONLY: readonly CrmArea[] = ["trash", "audit", "permissions"];

export const ROLES: readonly CrmRole[] = ["super_admin", "admin", "sales_head", "bdm", "bde", "accountant", "viewer", "seo", "hr"];
/** The roles a team account can be given on Team & Users (the Super Admin account is made once, at setup) */
export const ASSIGNABLE_ROLES = ["admin", "sales_head", "bdm", "bde", "accountant", "viewer", "seo", "hr"] as const;

/* ---------------------------------------------------------------- permissions the Super Admin sets */

export type PermAction = "view" | "add" | "edit" | "delete";
/** What the Super Admin changed for a role: a tab switched on/off, an action switched off */
export type PermOverrides = Partial<Record<CrmArea, Partial<Record<PermAction, boolean>>>>;
type WithPerm = { role: string; perm?: PermOverrides | null } | null | undefined;

/** The tabs whose access the Super Admin may change (the Bin, Audit Log, Permissions and Profile are fixed) */
export const CONFIGURABLE_AREAS: readonly CrmArea[] = ["dashboard", "leads", "meetings", "quotations", "followups", "payments", "accounting", "clients", "reports", "blogs", "jobs", "applications", "users"];
export const AREA_LABEL: Record<CrmArea, string> = {
  dashboard: "Dashboard",
  leads: "Enquiries (Leads)",
  meetings: "Meetings",
  quotations: "Quotations",
  followups: "Follow-ups",
  payments: "Payments & payment links",
  accounting: "Accounting (invoices, GST, refunds)",
  clients: "Clients",
  reports: "Reports",
  applications: "Job Applications",
  jobs: "Job Openings",
  blogs: "Blogs",
  profile: "My Profile",
  users: "Team & Users",
  trash: "Bin",
  audit: "Audit Log",
  permissions: "Permissions",
};

/* what each role can add, edit and delete out of the box, per tab (anything else is never possible for it) */
const A = (add: boolean, edit: boolean, del: boolean) => ({ add, edit, delete: del });
const ADMIN_ACTIONS = A(true, true, true);
const DEFAULT_ACTIONS: Record<string, Partial<Record<CrmArea, { add: boolean; edit: boolean; delete: boolean }>>> = {
  sales_head: { leads: A(true, true, false), meetings: A(true, true, false), quotations: A(true, true, false), followups: A(false, true, false), payments: A(true, true, false), clients: A(false, true, false) },
  bdm: { leads: A(false, true, false), meetings: A(true, true, false), quotations: A(true, true, false), followups: A(false, true, false) },
  bde: { leads: A(false, true, false), meetings: A(true, true, false), followups: A(false, true, false) },
  accountant: { payments: A(true, true, true), accounting: A(true, true, false), clients: A(false, true, false) },
  seo: { blogs: A(true, true, true), jobs: A(true, true, true) },
  hr: { jobs: A(true, true, true), applications: A(false, true, true) },
  viewer: {},
};
/** What a role can add/edit/delete on a tab before the Super Admin changes anything */
/* tabs that are only looked at (Dashboard, Reports) or only changed (Follow-ups, Clients) */
const ADMIN_AREA_ACTIONS: Partial<Record<CrmArea, { add: boolean; edit: boolean; delete: boolean }>> = {
  dashboard: A(false, false, false),
  reports: A(false, false, false),
  followups: A(false, true, false),
  clients: A(false, true, false),
  accounting: A(true, true, false),
  trash: A(false, false, false),
  audit: A(false, false, false),
  permissions: A(false, false, false),
  profile: A(false, false, false),
};
export function defaultActions(role: string, area: CrmArea) {
  if (role === "super_admin" || role === "admin") return ADMIN_AREA_ACTIONS[area] || ADMIN_ACTIONS;
  return DEFAULT_ACTIONS[role]?.[area] || A(false, false, false);
}
/** Whether the role's tab access is as set out of the box (before the Super Admin's changes) */
function defaultAccess(role: string, area: CrmArea) {
  if (SUPER_ADMIN_ONLY.includes(area)) return role === "super_admin";
  if (role === "seo") return SEO_AREAS.includes(area);
  if (role === "hr") return HR_AREAS.includes(area);
  if (role === "bdm") return BDM_AREAS.includes(area);
  if (role === "bde") return BDE_AREAS.includes(area);
  if (role === "sales_head") return SALES_HEAD_AREAS.includes(area);
  if (role === "accountant") return ACCOUNTANT_AREAS.includes(area);
  // super admin, admin, viewer: every tab
  return true;
}
export const defaultCanAccess = defaultAccess;

/** Whether the Super Admin has left this action on for the user's role (true when nothing was changed) */
export const notOff = (u: WithPerm, area: CrmArea, action: Exclude<PermAction, "view">) => u?.role === "super_admin" || u?.perm?.[area]?.[action] !== false;

/** Whether this user may add / edit / delete on this tab: what the role allows, unless the Super Admin switched it off */
export function actionAllowed(u: WithPerm, area: CrmArea, action: Exclude<PermAction, "view">) {
  if (!u) return false;
  if (u.role === "super_admin") return true;
  if (u.role === "viewer") return false;
  if (!defaultActions(u.role, area)[action]) return false;
  return u.perm?.[area]?.[action] !== false;
}
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

/** Super Admin and Admin: can do everything in every tab */
export const isAdminLike = (u: { role: string } | null | undefined) => u?.role === "super_admin" || u?.role === "admin";
/** Who runs the sales team: assigns leads and meetings, sees every lead and meeting (Admins and the Sales Head) */
export const isSalesManager = (u: { role: string } | null | undefined) => isAdminLike(u) || u?.role === "sales_head";
/** BDM and BDE: see only the leads assigned to them and their own meetings */
export const isSalesRole = (u: { role: string } | null | undefined) => u?.role === "bdm" || u?.role === "bde";
/** Who may change leads (status, details): Admins, the Sales Head, and BDMs/BDEs on their own leads. Accountants and Viewers only look. */
export const canEditLeads = (u: { role: string } | null | undefined) => isSalesManager(u) || isSalesRole(u);
/** Who may delete records: Admins (to the Bin) and the Super Admin (for good); Accountants their payments */
export const canDelete = (u: { role: string } | null | undefined, area: CrmArea) =>
  isAdminLike(u) || (u?.role === "accountant" && area === "payments") || ((u?.role === "seo" || u?.role === "hr") && (area === "blogs" || area === "jobs" || area === "applications"));
/** Only the Super Admin deletes for good; everyone else's delete goes to the Bin */
/** Removing something for good: only the Super Admin, and only from the Bin */
export const deletesForGood = (u: { role: string } | null | undefined) => u?.role === "super_admin";

/** What a user may do on All Enquiries (the screen and the API use the same rules) */
export type LeadPerms = {
  /** add new leads by hand (Admins only) */
  add: boolean;
  /** change a lead's details and statuses (a BDM/BDE: only their own leads) */
  edit: boolean;
  /** assign leads to a BDM or BDE */
  assign: boolean;
  /** delete leads (an Admin's delete goes to the Bin) */
  remove: boolean;
  /** the delete goes to the Bin, not for good */
  toBin: boolean;
  /** see and make payment links from a lead */
  payLinks: boolean;
  /** add files to a lead (a BDM/BDE: general files on their own leads, not client documents) */
  files: boolean;
  /** add client documents (quotation, NDA…): Admins and the Accountant */
  clientDocs: boolean;
  /** open the Clients tab (a converted lead links to its client) */
  clients: boolean;
  /** schedule a call for a lead (Calendly Meetings) */
  meetings: boolean;
  /** a BDM or BDE: only their own leads */
  ownOnly: boolean;
};
export function leadPermsFor(u: WithPerm): LeadPerms {
  const admin = isAdminLike(u);
  const head = u?.role === "sales_head";
  const sales = isSalesRole(u);
  const accountant = u?.role === "accountant";
  const can = (a: Exclude<PermAction, "view">) => notOff(u, "leads", a);
  return {
    add: (admin || head) && can("add"),
    edit: (admin || head || sales) && can("edit"),
    assign: (admin || head) && can("edit"),
    remove: admin && can("delete"),
    toBin: admin,
    payLinks: admin || head || accountant,
    files: (admin || head || sales || accountant) && can("edit"),
    clientDocs: admin || head || accountant,
    clients: admin || head || accountant || u?.role === "viewer",
    meetings: admin || head || sales || u?.role === "viewer",
    ownOnly: sales,
  };
}

/** What a user may do on Calendly Meetings */
export type MeetingPerms = {
  /** arrange meetings (Calendly, for a lead or typed in) */
  schedule: boolean;
  /** reschedule, edit, cancel and add notes (a BDM/BDE: their own meetings) */
  work: boolean;
  /** assign a meeting to a BDM */
  assign: boolean;
  /** delete meetings from the CRM list */
  remove: boolean;
  /** the delete goes to the Bin, not for good */
  toBin: boolean;
  /** a BDM or BDE: only the meetings they scheduled or that are assigned to them */
  ownOnly: boolean;
};
export function meetingPermsFor(u: WithPerm): MeetingPerms {
  const admin = isAdminLike(u);
  const head = u?.role === "sales_head";
  const sales = isSalesRole(u);
  const can = (a: Exclude<PermAction, "view">) => notOff(u, "meetings", a);
  return {
    schedule: (admin || head || sales) && can("add"),
    work: (admin || head || sales) && can("edit"),
    assign: (admin || head) && can("edit"),
    remove: admin && can("delete"),
    toBin: admin,
    ownOnly: sales,
  };
}

/** Whether this user may open this tab: the role's tabs, as the Super Admin set them */
export const canAccess = (u: WithPerm, area: CrmArea) => {
  if (!u) return false;
  if (area === "profile") return true;
  if (u.role === "super_admin" || SUPER_ADMIN_ONLY.includes(area)) return defaultAccess(u.role, area);
  const set = (CONFIGURABLE_AREAS as readonly CrmArea[]).includes(area) ? u.perm?.[area]?.view : undefined;
  return typeof set === "boolean" ? set : defaultAccess(u.role, area);
};

/** Where a user lands after signing in (and when they open a page they can't use) */
export const homeFor = (u: WithPerm & { role: string }) => {
  if (canAccess(u, "dashboard")) return "/crm";
  const order: [CrmArea, string][] = [
    ["leads", "/crm/enquiries"],
    ["payments", "/crm/payments"],
    ["meetings", "/crm/meetings"],
    ["blogs", "/crm/blogs"],
    ["applications", "/crm/applications"],
    ["jobs", "/crm/jobs"],
  ];
  return order.find(([a]) => canAccess(u, a))?.[1] || "/crm/profile";
};

const ROLE_NAMES: Record<string, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  sales_head: "Sales Head",
  bdm: "BDM",
  bde: "BDE",
  accountant: "Accountant",
  viewer: "Viewer",
  seo: "SEO",
  hr: "HR",
};
export const roleName = (role: string | null | undefined) => ROLE_NAMES[String(role)] || "Admin";

/** What each role can do, in a line (Team & Users and its export) */
export const ROLE_ACCESS: Record<CrmRole, string> = {
  super_admin: "Everything in every tab; the only one who deletes for good (Bin)",
  admin: "Everything in every tab, Team & Users included; deletes go to the Bin",
  sales_head: "The sales team: assigns leads and meetings, BDM availability, quotations, payment links, sales reports; no deleting",
  bdm: "Own assigned enquiries, meetings, quotations and follow-ups; takes the meetings assigned to them",
  bde: "Pre-sales: own assigned enquiries, the meetings they schedule, follow-ups",
  accountant: "Payments, payment links, Accounting (invoices, GST, refunds) and Clients; looks at enquiries",
  viewer: "Sees every tab; can't change anything",
  seo: "Blogs and job openings only",
  hr: "Job openings and job applications only",
};

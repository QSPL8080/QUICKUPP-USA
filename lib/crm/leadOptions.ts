/*
 * Lead (enquiry) options shared by the CRM pages (browser) and its API
 * routes (server). Keep this file free of server code.
 */
import { BUDGETS, CONTACT_TIMELINES, INDUSTRIES, SERVICE_FORMS, type ServiceFormKey } from "@/lib/formOptions";

/*
 * A lead's status. Everything is chosen by hand except Won: a lead becomes Won
 * by itself the moment its first payment comes in (it is then a client), and
 * stays Won. Some steps also move forward by themselves (see AUTO_STEP):
 * New → Assigned when it is assigned, → Meeting Scheduled when a meeting is
 * booked for it, → Meeting Completed when that meeting is marked Completed,
 * → Proposal Sent when a quotation is sent. Every change is in the lead's
 * history with who made it and when.
 */
export const ENQUIRY_STATUSES = [
  "new",
  "assigned",
  "contacted",
  "not_reachable",
  "interested",
  "not_interested",
  "qualified",
  "meeting_scheduled",
  "meeting_completed",
  "proposal_sent",
  "negotiation",
  "won",
  "lost",
  "on_hold",
] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];
export const ENQUIRY_STATUS_LABEL: Record<EnquiryStatus, string> = {
  new: "New",
  assigned: "Assigned",
  contacted: "Contacted",
  not_reachable: "Not Reachable",
  interested: "Interested",
  not_interested: "Not Interested",
  qualified: "Qualified",
  meeting_scheduled: "Meeting Scheduled",
  meeting_completed: "Meeting Completed",
  proposal_sent: "Proposal Sent",
  negotiation: "Negotiation",
  won: "Won",
  lost: "Lost",
  on_hold: "On Hold",
};
/** The statuses a team member picks by hand (Won is set only by a payment) */
export const MANUAL_ENQUIRY_STATUSES = ENQUIRY_STATUSES.filter((s) => s !== "won") as Exclude<EnquiryStatus, "won">[];
export const isManualStatus = (v: unknown): v is Exclude<EnquiryStatus, "won"> => typeof v === "string" && (MANUAL_ENQUIRY_STATUSES as string[]).includes(v);

/*
 * How far along the sales path each status is, for the steps the CRM takes by
 * itself: a lead only ever moves forward that way, and never out of Won, Lost,
 * Not Interested or On Hold (those are a person's call).
 */
const STEP: Partial<Record<EnquiryStatus, number>> = {
  new: 0,
  assigned: 1,
  contacted: 2,
  not_reachable: 2,
  interested: 3,
  qualified: 4,
  meeting_scheduled: 5,
  meeting_completed: 6,
  proposal_sent: 7,
  negotiation: 8,
};
/** The status a lead moves to by itself, or null when it stays as it is */
export function AUTO_STEP(current: string, target: EnquiryStatus): EnquiryStatus | null {
  const from = STEP[current as EnquiryStatus];
  const to = STEP[target];
  if (from === undefined || to === undefined) return null;
  return to > from ? target : null;
}
/** Statuses that count as "contacted" and beyond, "interested" and beyond, "qualified" and beyond (reports) */
export const CONTACTED_PLUS: readonly EnquiryStatus[] = ["contacted", "interested", "not_interested", "qualified", "meeting_scheduled", "meeting_completed", "proposal_sent", "negotiation", "won", "lost", "on_hold"];
export const INTERESTED_PLUS: readonly EnquiryStatus[] = ["interested", "qualified", "meeting_scheduled", "meeting_completed", "proposal_sent", "negotiation", "won"];
export const QUALIFIED_PLUS: readonly EnquiryStatus[] = ["qualified", "meeting_scheduled", "meeting_completed", "proposal_sent", "negotiation", "won"];

export const PROJECT_STATUSES = [
  "Not Started",
  "Discovery",
  "In Progress",
  "Review",
  "Completed",
  "On Hold",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export type EnquirySource = "contact" | ServiceFormKey | "industries" | "manual";
export const SOURCE_KEYS: EnquirySource[] = [
  "contact",
  "digital-marketing",
  "ai-automation",
  "it-services",
  "staff-augmentation",
  "youtube",
  "industries",
  "manual",
];

/* how each source is named in the lead list and its filter */
export const SOURCE_LABEL: Record<EnquirySource, string> = {
  contact: "Contact Form",
  "digital-marketing": "Service Form · Digital Marketing",
  "ai-automation": "Service Form · AI & Automation",
  "it-services": "Service Form · IT Services",
  "staff-augmentation": "Service Form · Staff Augmentation",
  youtube: "YouTube Video Promotion",
  industries: "Industry Page Form",
  manual: "Added Manually",
};

export const isEnquirySource = (v: unknown): v is EnquirySource => typeof v === "string" && (SOURCE_KEYS as string[]).includes(v);

/*
 * Readable IDs. Each lead lives in the table of the form it came from, so its
 * number alone isn't unique: the form's short code makes it so.
 * ENQ-MAN-32 is manual lead 32; once it has paid, its client ID is CLI-MAN-32.
 */
const SOURCE_CODE: Record<EnquirySource, string> = {
  contact: "CON",
  "digital-marketing": "DM",
  "ai-automation": "AI",
  "it-services": "IT",
  "staff-augmentation": "SA",
  youtube: "YT",
  industries: "IND",
  manual: "MAN",
};
export const enquiryCode = (source: string | null | undefined, id: number | null | undefined) =>
  source && id && isEnquirySource(source) ? `ENQ-${SOURCE_CODE[source]}-${id}` : "";
export const clientCode = (source: string | null | undefined, id: number | null | undefined) =>
  source && id && isEnquirySource(source) ? `CLI-${SOURCE_CODE[source]}-${id}` : "";

/* Add Lead form: the services and service pages offered on the website */
export const LEAD_SERVICES = (Object.keys(SERVICE_FORMS) as ServiceFormKey[]).map((k) => ({
  value: SERVICE_FORMS[k].label,
  options: SERVICE_FORMS[k].options as readonly string[],
}));
export const LEAD_CHANNELS = ["Website", "Manual", "Meta", "Google"] as const;
export const LEAD_BUDGETS = BUDGETS.map((b) => b.value);
export const LEAD_TIMELINES = CONTACT_TIMELINES;
export const LEAD_INDUSTRIES = INDUSTRIES;

export type ManualLeadInput = {
  fullName: string;
  email: string | null;
  phone: string;
  companyName: string | null;
  companyWebsite: string | null;
  country: string | null;
  industry: string | null;
  service: string;
  category: string;
  budget: string | null;
  timeline: string | null;
  channel: string;
  assignedTo: string | null;
  notes: string | null;
  status: EnquiryStatus;
  projectStatus: string;
};

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateManualLead(body: Record<string, unknown>): { ok: true; data: ManualLeadInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const fullName = text(body.fullName, 150);
  const email = text(body.email, 190).toLowerCase();
  const phone = text(body.phone, 40);
  const companyName = text(body.companyName, 190);
  let companyWebsite = text(body.companyWebsite, 255);
  const country = text(body.country, 100);
  const industry = text(body.industry, 100);
  const service = text(body.service, 150);
  const budget = text(body.budget, 60);
  const timeline = text(body.timeline, 60);
  const channel = text(body.channel, 60);
  const assignedTo = text(body.assignedTo, 120);
  const notes = text(body.notes, 5000);
  const status = text(body.status, 20) || "new";
  const rawProjectStatus = text(body.projectStatus, 60) || "Not Started";
  const projectStatus = (PROJECT_STATUSES as readonly string[]).includes(rawProjectStatus) ? rawProjectStatus : "Not Started";

  if (!fullName) errors.fullName = "Please enter the client's name.";
  if (!/^[0-9+()\-.\s]{5,40}$/.test(phone)) errors.phone = "Please enter a valid phone number.";
  if (email && !EMAIL_RE.test(email)) errors.email = "Please enter a valid email address.";
  if (companyWebsite && !/^https?:\/\//i.test(companyWebsite)) companyWebsite = `https://${companyWebsite}`;
  const group = LEAD_SERVICES.find((s) => s.value === service);
  let finalCategory = "";
  if (!group) {
    errors.service = "Please choose a service.";
  } else if (group.options.length > 0) {
    let catList: string[] = [];
    if (Array.isArray(body.categories)) {
      catList = body.categories.map((c) => String(c).trim()).filter(Boolean);
    } else if (Array.isArray(body.category)) {
      catList = body.category.map((c) => String(c).trim()).filter(Boolean);
    } else if (typeof body.category === "string" && body.category.trim()) {
      catList = body.category.split(",").map((c) => c.trim()).filter(Boolean);
    }
    catList = Array.from(new Set(catList));
    if (catList.length === 0) {
      errors.category = "Please choose at least one service category.";
    } else {
      const validCanonical = catList.map((c) => {
        const found = group.options.find((o) => o.toLowerCase() === c.toLowerCase());
        return found || c;
      });
      finalCategory = validCanonical.join(", ").slice(0, 1000);
    }
  } else {
    finalCategory = "";
  }

  if (industry && !(LEAD_INDUSTRIES as readonly string[]).includes(industry)) errors.industry = "Please choose an industry.";
  if (budget && !LEAD_BUDGETS.includes(budget)) errors.budget = "Please choose a budget.";
  if (timeline && !(LEAD_TIMELINES as readonly string[]).includes(timeline)) errors.timeline = "Please choose a timeline.";
  if (!(LEAD_CHANNELS as readonly string[]).includes(channel)) errors.channel = "Please choose the lead source.";
  // Won comes only from a payment, never from this form
  if (!isManualStatus(status)) errors.status = status === "won" ? "Won is set automatically when the lead pays." : "Please choose a status.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      fullName,
      email: email || null,
      phone,
      companyName: companyName || null,
      companyWebsite: companyWebsite || null,
      country: country || null,
      industry: industry || null,
      service,
      category: finalCategory,
      budget: budget || null,
      timeline: timeline || null,
      channel,
      assignedTo: assignedTo || null,
      notes: notes || null,
      status: status as EnquiryStatus,
      projectStatus,
    },
  };
}

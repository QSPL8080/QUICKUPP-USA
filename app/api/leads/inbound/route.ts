import { timingSafeEqual } from "node:crypto";
import { getPool } from "@/lib/db";
import { logActivity } from "@/lib/crm/activity";
import { platformOf } from "@/lib/crm/adTracking";
import { findDuplicates } from "@/lib/crm/duplicates";
import { enquiryCode } from "@/lib/crm/leadOptions";
import { adminMembers, emailTeam } from "@/lib/crm/alerts";

export const dynamic = "force-dynamic";

/*
 * Leads from ad platforms, straight into the CRM (All Enquiries → Added Manually,
 * channel Meta or Google, with the campaign and the ad):
 *
 *  - Google Ads lead form webhook: in Google Ads, Lead form → Export leads →
 *    Webhook, URL https://<site>/api/leads/inbound and the key below as the
 *    "Key". Google's own format (user_column_data, google_key) is read as is.
 *  - Meta (Facebook / Instagram) lead ads, or any other source: send JSON from
 *    Zapier, Make or Meta's CRM integration to
 *    https://<site>/api/leads/inbound?key=<key> with any of: name / full_name,
 *    email, phone, company, country, industry, service, message,
 *    campaign_name, ad_name, platform ("meta" / "google").
 *
 * The key is LEADS_WEBHOOK_KEY in .env.local; without it the endpoint is off.
 * A lead with the same email or phone as an existing one is still added (and
 * shows as a duplicate in the CRM). The Super Admin, Admins and Sales Head get
 * the CRM notification (new lead) and an email.
 */

const text = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : typeof v === "number" ? String(v).slice(0, n) : "");

function sameKey(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/* Google's lead form webhook: [{ column_id: "FULL_NAME", string_value: "…" }, …] */
function fromGoogle(body: Record<string, unknown>) {
  const cols = Array.isArray(body.user_column_data) ? (body.user_column_data as Record<string, unknown>[]) : [];
  const get = (...ids: string[]) => text(cols.find((c) => ids.includes(String(c.column_id || "").toUpperCase()))?.string_value, 500);
  const first = get("FIRST_NAME");
  const last = get("LAST_NAME");
  const extra = cols
    .filter((c) => !["FULL_NAME", "FIRST_NAME", "LAST_NAME", "EMAIL", "PHONE_NUMBER", "COMPANY_NAME", "COUNTRY", "CITY", "JOB_TITLE"].includes(String(c.column_id || "").toUpperCase()))
    .map((c) => `${c.column_name || c.column_id}: ${c.string_value ?? ""}`)
    .join("\n");
  return {
    name: get("FULL_NAME") || [first, last].filter(Boolean).join(" "),
    email: get("EMAIL", "WORK_EMAIL"),
    phone: get("PHONE_NUMBER", "WORK_PHONE"),
    company: get("COMPANY_NAME"),
    country: get("COUNTRY", "CITY"),
    industry: "",
    service: "",
    message: [get("JOB_TITLE") ? `Job title: ${get("JOB_TITLE")}` : "", extra].filter(Boolean).join("\n"),
    campaign: text(body.campaign_name, 190) || (body.campaign_id ? `Google campaign ${text(body.campaign_id, 60)}` : ""),
    ad: text(body.ad_name, 190) || (body.creative_id ? `Ad ${text(body.creative_id, 60)}` : body.adgroup_id ? `Ad group ${text(body.adgroup_id, 60)}` : ""),
    platform: "Google",
    test: body.is_test === true,
  };
}

function fromGeneric(body: Record<string, unknown>) {
  const first = text(body.first_name, 100);
  const last = text(body.last_name, 100);
  const p = text(body.platform || body.source || body.utm_source, 40);
  return {
    name: text(body.full_name || body.name, 150) || [first, last].filter(Boolean).join(" "),
    email: text(body.email, 190).toLowerCase(),
    phone: text(body.phone || body.phone_number, 40),
    company: text(body.company || body.company_name, 190),
    country: text(body.country || body.city, 100),
    industry: text(body.industry, 100),
    service: text(body.service, 150),
    message: text(body.message || body.notes, 5000),
    campaign: text(body.campaign_name || body.campaign || body.utm_campaign, 190),
    ad: text(body.ad_name || body.ad || body.utm_content, 190),
    platform: platformOf(p || null) || "Meta",
    test: body.is_test === true,
  };
}

export async function POST(request: Request) {
  const expected = process.env.LEADS_WEBHOOK_KEY || "";
  if (!expected) return Response.json({ ok: false, error: "Lead webhook is not set up (LEADS_WEBHOOK_KEY)." }, { status: 503 });
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Send JSON." }, { status: 400 });
  }
  const url = new URL(request.url);
  const given = String(body.google_key || url.searchParams.get("key") || request.headers.get("x-api-key") || "");
  if (!given || !sameKey(given, expected)) return Response.json({ ok: false, error: "Wrong key." }, { status: 401 });

  const d = Array.isArray(body.user_column_data) ? fromGoogle(body) : fromGeneric(body);
  if (!d.name && !d.email && !d.phone) return Response.json({ ok: false, error: "A lead needs at least a name, an email or a phone number." }, { status: 400 });
  // Google sends a test lead from the setup screen: answer OK, keep nothing
  if (d.test) return Response.json({ ok: true, test: true });

  const channel = d.platform === "Google" ? "Google" : d.platform === "Meta" ? "Meta" : "Manual";
  try {
    const [res] = await getPool().execute(
      `INSERT INTO manual_leads (full_name, email, phone, company_name, country, industry, service, category, lead_channel, message, status, project_status, campaign_name, ad_name, ad_platform)
       VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, 'new', 'Not Started', ?, ?, ?)`,
      [d.name || d.email || d.phone, d.email || null, d.phone || "", d.company || null, d.country || null, d.industry || null, d.service || "", channel, d.message || null, d.campaign || null, d.ad || null, d.platform]
    );
    const id = (res as { insertId: number }).insertId;
    const label = `${d.platform === "Google" ? "Google Ads" : d.platform === "Meta" ? "Meta Ads" : d.platform || "Ad"} lead form`;
    await logActivity({
      entity: "lead",
      source: "manual",
      id,
      action: "created",
      text: `New lead received from ${label}${d.campaign ? ` (campaign: ${d.campaign})` : ""}`,
      actor: { type: "website", label },
    });
    const dups = await findDuplicates(d.email, d.phone, { source: "manual", id }, 3);
    const code = enquiryCode("manual", id);
    await emailTeam(await adminMembers(), {
      subject: `New ${label} lead: ${d.name || d.email || d.phone} | Quickupp CRM`,
      tag: "NEW AD LEAD",
      color: d.platform === "Google" ? "#ea4335" : "#1877f2",
      heading: `New lead from ${label}`,
      intro: dups.length ? `Possible duplicate of ${dups.map((x) => x.code).join(", ")} (same email or phone).` : "Assign it to a BDE or BDM in the CRM.",
      rows: [
        ["Lead ID", code],
        ["Name", d.name],
        ["Email", d.email],
        ["Phone", d.phone],
        ["Company", d.company],
        ["Country", d.country],
        ["Campaign", d.campaign],
        ["Ad", d.ad],
        ["Details", d.message.slice(0, 800)],
      ],
      cta: { label: "Open the lead", href: `/crm/enquiries?open=${encodeURIComponent(`manual:${id}`)}` },
    });
    return Response.json({ ok: true, id, code, duplicate: dups.length > 0 });
  } catch (err) {
    console.error("[leads] inbound lead not saved:", err);
    return Response.json({ ok: false, error: "Couldn't save the lead. Please try again." }, { status: 500 });
  }
}

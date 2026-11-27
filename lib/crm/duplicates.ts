import "server-only";
import { getPool } from "@/lib/db";
import { SOURCES } from "@/lib/crm/data";
import { ENQUIRY_STATUSES, SOURCE_LABEL, enquiryCode, type EnquirySource, type EnquiryStatus } from "@/lib/crm/leadOptions";

/*
 * Duplicate lead detection: two leads are the same person when they share an
 * email address (ignoring case and spaces) or a phone number (the last 10
 * digits, so "+1 (555) 010-2030" and "5550102030" match). Leads are checked
 * across every form and manual entry.
 */

export type DuplicateLead = {
  key: string;
  source: EnquirySource;
  id: number;
  code: string;
  name: string;
  email: string;
  phone: string;
  sourceLabel: string;
  status: EnquiryStatus;
  assignedTo: string | null;
  createdAt: string;
  /** what matched: the email, the phone or both */
  match: "email" | "phone" | "both";
};

export const normEmail = (v: unknown) => String(v ?? "").trim().toLowerCase();
export const normPhone = (v: unknown) => {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length >= 7 ? d.slice(-10) : "";
};

/* every lead's id, name, email, phone… in one list (phone digits only, last 10) */
const ALL_SQL = (Object.keys(SOURCES) as EnquirySource[])
  .map(
    (k) =>
      `SELECT '${k}' AS src, id, full_name, email, phone, status, assigned_to, created_at,
              LOWER(TRIM(email)) AS e_norm, RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', ''), 10) AS p_norm
         FROM \`${SOURCES[k].table}\``
  )
  .join(" UNION ALL ");

/** Leads with the same email or phone (the given lead itself left out). Never throws. */
export async function findDuplicates(email: unknown, phone: unknown, exclude?: { source: string; id: number }, limit = 20): Promise<DuplicateLead[]> {
  const e = normEmail(email);
  const p = normPhone(phone);
  if (!e && !p) return [];
  const where: string[] = [];
  const args: string[] = [];
  if (e) {
    where.push("e_norm = ?");
    args.push(e);
  }
  if (p) {
    where.push("p_norm = ?");
    args.push(p);
  }
  try {
    const [rows] = await getPool().query(`SELECT * FROM (${ALL_SQL}) t WHERE (${where.join(" OR ")}) ORDER BY created_at ASC LIMIT ${Math.min(100, limit + 1)}`, args);
    return (rows as Record<string, unknown>[])
      .filter((r) => !(exclude && r.src === exclude.source && Number(r.id) === exclude.id))
      .slice(0, limit)
      .map((r) => {
        const source = r.src as EnquirySource;
        const em = Boolean(e && r.e_norm === e);
        const ph = Boolean(p && r.p_norm === p);
        return {
          key: `${source}:${r.id}`,
          source,
          id: Number(r.id),
          code: enquiryCode(source, Number(r.id)),
          name: String(r.full_name ?? ""),
          email: String(r.email ?? ""),
          phone: String(r.phone ?? ""),
          sourceLabel: SOURCE_LABEL[source],
          status: ((ENQUIRY_STATUSES as readonly string[]).includes(String(r.status)) ? r.status : "new") as EnquiryStatus,
          assignedTo: (r.assigned_to as string) || null,
          createdAt: new Date(r.created_at as string).toISOString(),
          match: em && ph ? "both" : em ? "email" : "phone",
        };
      });
  } catch (err) {
    console.error("[leads] duplicate check failed:", err);
    return [];
  }
}

/**
 * Which of these leads have a duplicate somewhere (for the "Duplicate" tag in
 * the list): one query for the whole page. Returns the keys that do.
 */
export async function duplicateKeys(rows: { key: string; email: string; phone: string | null }[]): Promise<Set<string>> {
  const out = new Set<string>();
  const emails = [...new Set(rows.map((r) => normEmail(r.email)).filter(Boolean))];
  const phones = [...new Set(rows.map((r) => normPhone(r.phone)).filter(Boolean))];
  if (!emails.length && !phones.length) return out;
  try {
    const parts: string[] = [];
    const args: string[][] = [];
    if (emails.length) {
      parts.push("SELECT 'e' AS kind, e_norm AS v, COUNT(*) AS n FROM (" + ALL_SQL + ") t WHERE e_norm IN (?) GROUP BY e_norm HAVING COUNT(*) > 1");
      args.push(emails);
    }
    if (phones.length) {
      parts.push("SELECT 'p' AS kind, p_norm AS v, COUNT(*) AS n FROM (" + ALL_SQL + ") t WHERE p_norm IN (?) GROUP BY p_norm HAVING COUNT(*) > 1");
      args.push(phones);
    }
    const [res] = await getPool().query(parts.join(" UNION ALL "), args);
    const dupE = new Set<string>();
    const dupP = new Set<string>();
    for (const r of res as { kind: string; v: string }[]) (r.kind === "e" ? dupE : dupP).add(String(r.v));
    for (const r of rows) if (dupE.has(normEmail(r.email)) || dupP.has(normPhone(r.phone))) out.add(r.key);
  } catch (err) {
    console.error("[leads] duplicate tags failed:", err);
  }
  return out;
}

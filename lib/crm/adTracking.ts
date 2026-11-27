import "server-only";
import { cookies } from "next/headers";
import { getPool } from "@/lib/db";
import { SOURCES } from "@/lib/crm/data";
import type { EnquirySource } from "@/lib/crm/leadOptions";

/*
 * Ad campaign tracking for website leads. A visitor who arrives from an ad
 * carries utm_* (and gclid / fbclid) in the link; components/AdTracking keeps
 * them in the "qs_ad" cookie (first ad click, 30 days). When that visitor
 * sends a website form, the lead gets the campaign name, the ad name and the
 * platform (Meta or Google), so the CRM shows where each lead came from.
 */

export const AD_COOKIE = "qs_ad";

export type AdInfo = { platform: string | null; campaign: string | null; ad: string | null };

const clip = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);

/** Meta, Google, or the utm_source as given */
export function platformOf(source: string | null, gclid?: boolean, fbclid?: boolean): string | null {
  const s = (source || "").toLowerCase();
  if (fbclid || /facebook|instagram|meta|^fb$|^ig$/.test(s)) return "Meta";
  if (gclid || /google|adwords|youtube/.test(s)) return "Google";
  return source ? source.slice(0, 40) : null;
}

/** The ad the visitor came from (from the cookie), or null when they didn't come from one */
export async function adFromCookie(): Promise<AdInfo | null> {
  try {
    const raw = (await cookies()).get(AD_COOKIE)?.value;
    if (!raw) return null;
    const o = JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>;
    const campaign = clip(o.c, 190);
    const ad = clip(o.a, 190);
    const platform = platformOf(clip(o.s, 60), Boolean(o.g), Boolean(o.f));
    if (!campaign && !ad && !platform) return null;
    return { platform, campaign, ad };
  } catch {
    return null;
  }
}

/** Saves the ad a website lead came from on the lead. Never throws. */
export async function tagLeadFromAd(source: EnquirySource, id: number) {
  const ad = await adFromCookie();
  if (!ad) return;
  await getPool()
    .query(`UPDATE \`${SOURCES[source].table}\` SET campaign_name = COALESCE(campaign_name, ?), ad_name = COALESCE(ad_name, ?), ad_platform = COALESCE(ad_platform, ?) WHERE id = ?`, [
      ad.campaign,
      ad.ad,
      ad.platform,
      id,
    ])
    .catch((err) => console.error("[leads] ad campaign not saved on the lead:", err?.message || err));
}

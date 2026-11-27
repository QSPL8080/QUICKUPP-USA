"use client";

import { useEffect } from "react";

/*
 * Remembers the ad a visitor came from (utm_source, utm_campaign, utm_content
 * or utm_term, gclid, fbclid) in the "qs_ad" cookie for 30 days, first ad
 * click only. A website form sent later carries it into the CRM lead
 * (campaign name, ad name, Meta or Google). Nothing is stored for visitors who
 * didn't come from an ad.
 */
export default function AdTracking() {
  useEffect(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      const s = p.get("utm_source") || "";
      const c = p.get("utm_campaign") || "";
      const a = p.get("utm_content") || p.get("utm_term") || "";
      const g = p.has("gclid") || p.has("gbraid") || p.has("wbraid");
      const f = p.has("fbclid");
      if (!s && !c && !a && !g && !f) return;
      if (document.cookie.split("; ").some((x) => x.startsWith("qs_ad="))) return; // first ad click wins
      const value = encodeURIComponent(JSON.stringify({ s: s.slice(0, 60), c: c.slice(0, 190), a: a.slice(0, 190), g, f }));
      document.cookie = `qs_ad=${value}; path=/; max-age=${30 * 86400}; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
    } catch {
      /* cookies switched off: nothing to remember */
    }
  }, []);
  return null;
}

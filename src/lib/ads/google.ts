import type { PlatformAdRow, PlatformResult } from "./meta";

/**
 * Google Ads API (REST searchStream). Env: GOOGLE_ADS_CLIENT_ID,
 * GOOGLE_ADS_CLIENT_SECRET, GOOGLE_ADS_REFRESH_TOKEN, GOOGLE_ADS_CUSTOMER_ID (comma list ok),
 * optional GOOGLE_ADS_LOGIN_CUSTOMER_ID (manager), GOOGLE_ADS_API_VERSION (default v26) and
 * GOOGLE_ADS_DEVELOPER_TOKEN (retired Sept 2026; access now comes from the Cloud project — sent only if set).
 */
const env = (k: string) => (process.env[k] ?? "").trim();
const digits = (s: string) => s.replace(/\D/g, "");
type State = { token?: { v: string; exp: number }; memo: Map<string, { at: number; v: PlatformResult }> };
const g = globalThis as unknown as { __gAds?: State };
const st: State = (g.__gAds ??= { memo: new Map() });

async function accessToken(): Promise<string> {
  if (st.token && st.token.exp > Date.now() + 60_000) return st.token.v;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GOOGLE_ADS_CLIENT_ID"), client_secret: env("GOOGLE_ADS_CLIENT_SECRET"), refresh_token: env("GOOGLE_ADS_REFRESH_TOKEN"), grant_type: "refresh_token" }),
  });
  const j = (await res.json()) as { access_token?: string; expires_in?: number; scope?: string; error_description?: string; error?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google OAuth: ${j.error_description ?? j.error ?? res.status}`);
  if (j.scope && !j.scope.split(" ").includes("https://www.googleapis.com/auth/adwords"))
    throw new Error("Google Ads: refresh token lacks the https://www.googleapis.com/auth/adwords scope — re-authorise with that scope");
  st.token = { v: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return j.access_token;
}

type Row = { campaign?: { id?: string; name?: string }; adGroup?: { name?: string }; adGroupAd?: { ad?: { id?: string; name?: string } }; metrics?: { costMicros?: string; impressions?: string; clicks?: string; conversions?: number; allConversions?: number } };

export async function googleAdInsights(from: string, to: string): Promise<PlatformResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error("bad date");
  const need = ["GOOGLE_ADS_CLIENT_ID", "GOOGLE_ADS_CLIENT_SECRET", "GOOGLE_ADS_REFRESH_TOKEN", "GOOGLE_ADS_CUSTOMER_ID"];
  const missing = need.filter((k) => !env(k));
  if (missing.length === need.length) return { configured: false, rows: [], errors: [] };
  if (missing.length) return { configured: true, rows: [], errors: [`Google Ads: missing ${missing.join(", ")}`] };
  const key = `${from}|${to}`;
  const hit = st.memo.get(key);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.v;
  const version = env("GOOGLE_ADS_API_VERSION") || "v26";
  const rows: PlatformAdRow[] = [];
  const errors: string[] = [];
  const query = `SELECT campaign.id, campaign.name, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.name, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.all_conversions FROM ad_group_ad WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`;
  try {
    const token = await accessToken();
    for (const cid of env("GOOGLE_ADS_CUSTOMER_ID").split(",").map(digits).filter(Boolean)) {
      const headers: Record<string, string> = { authorization: `Bearer ${token}`, "content-type": "application/json" };
      if (env("GOOGLE_ADS_DEVELOPER_TOKEN")) headers["developer-token"] = env("GOOGLE_ADS_DEVELOPER_TOKEN");
      if (env("GOOGLE_ADS_LOGIN_CUSTOMER_ID")) headers["login-customer-id"] = digits(env("GOOGLE_ADS_LOGIN_CUSTOMER_ID"));
      const res = await fetch(`https://googleads.googleapis.com/${version}/customers/${cid}/googleAds:searchStream`, { method: "POST", headers, body: JSON.stringify({ query }), cache: "no-store" });
      const j = (await res.json()) as { results?: Row[] }[] | { error?: { message?: string } };
      if (!res.ok || !Array.isArray(j)) { errors.push(`Google ${cid}: ${(j as { error?: { message?: string } }).error?.message ?? res.status}`); continue; }
      for (const chunk of j) for (const r of chunk.results ?? []) rows.push({
        platform: "Google", adId: r.adGroupAd?.ad?.id ?? "", adName: r.adGroupAd?.ad?.name || `Ad ${r.adGroupAd?.ad?.id ?? ""}`, adsetName: r.adGroup?.name ?? "",
        campaignId: r.campaign?.id ?? "", campaignName: r.campaign?.name ?? "",
        spend: Number(r.metrics?.costMicros ?? 0) / 1e6, impressions: Number(r.metrics?.impressions ?? 0), clicks: Number(r.metrics?.clicks ?? 0), reach: null,
        platformLeads: Number(r.metrics?.conversions ?? 0), platformConversions: Number(r.metrics?.allConversions ?? 0),
      });
    }
  } catch (e) { errors.push((e as Error).message); }
  const v = { configured: true, rows, errors };
  if (!errors.length) st.memo.set(key, { at: Date.now(), v });
  return v;
}

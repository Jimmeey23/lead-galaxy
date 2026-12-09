/** Meta Marketing API: ad-level DAILY insights for a date window (one row per ad per day). Requires META_ACCESS_TOKEN (ads_read) + META_AD_ACCOUNT_IDS. */
export type PlatformAdRow = {
  platform: "Meta" | "Google";
  /** Day (yyyy-mm-dd) when rows are daily; null for whole-range rows. */
  date?: string | null;
  adId: string; adName: string; adsetName: string; campaignId: string; campaignName: string;
  spend: number; impressions: number; clicks: number; reach: number | null;
  /** Platform-reported leads (pixel / lead form / conversion action). */
  platformLeads: number;
  /** Other platform-reported conversions (purchases / complete registration / Google conversions). */
  platformConversions: number;
};
export type PlatformResult = { configured: boolean; rows: PlatformAdRow[]; errors: string[] };

const GRAPH = "https://graph.facebook.com/v21.0";
const LEAD_ACTIONS = ["lead", "offsite_conversion.fb_pixel_lead", "onsite_conversion.lead_grouped", "leadgen_grouped"];
const CONV_ACTIONS = ["offsite_conversion.fb_pixel_complete_registration", "offsite_conversion.fb_pixel_purchase", "purchase", "complete_registration"];
type Action = { action_type: string; value: string };
type Insight = { date_start?: string; ad_id: string; ad_name: string; adset_name: string; campaign_id: string; campaign_name: string; spend?: string; impressions?: string; clicks?: string; reach?: string; actions?: Action[] };

const g = globalThis as unknown as { __metaIns?: Map<string, { at: number; v: PlatformResult }> };
const memo = (g.__metaIns ??= new Map());

/** Meta counts a lead under several overlapping action types; take the largest, not the sum. */
const pick = (acts: Action[] | undefined, types: string[]) => Math.max(0, ...(acts ?? []).filter((a) => types.includes(a.action_type)).map((a) => Number(a.value) || 0));

export async function metaAdInsights(from: string, to: string): Promise<PlatformResult> {
  const token = process.env.META_ACCESS_TOKEN;
  const accounts = (process.env.META_AD_ACCOUNT_IDS ?? "").split(",").map((a) => a.trim()).filter(Boolean).map((a) => (a.startsWith("act_") ? a : `act_${a}`));
  if (!token || !accounts.length) return { configured: false, rows: [], errors: [] };
  const key = `${from}|${to}|${accounts.join()}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.v;
  const rows: PlatformAdRow[] = [];
  const errors: string[] = [];
  for (const acct of accounts) {
    let url: string | null = `${GRAPH}/${acct}/insights?${new URLSearchParams({
      level: "ad", time_increment: "1", time_range: JSON.stringify({ since: from, until: to }), limit: "500",
      fields: "ad_id,ad_name,adset_name,campaign_id,campaign_name,spend,impressions,clicks,reach,actions",
      access_token: token,
    })}`;
    try {
      while (url) {
        const res = await fetch(url, { cache: "no-store" });
        const j = (await res.json()) as { data?: Insight[]; paging?: { next?: string }; error?: { message: string } };
        if (!res.ok || j.error) throw new Error(`Meta ${acct}: ${j.error?.message ?? res.status}`);
        for (const r of j.data ?? []) rows.push({
          platform: "Meta", date: r.date_start ?? null, adId: r.ad_id, adName: r.ad_name, adsetName: r.adset_name, campaignId: r.campaign_id, campaignName: r.campaign_name,
          spend: Number(r.spend) || 0, impressions: Number(r.impressions) || 0, clicks: Number(r.clicks) || 0, reach: r.reach ? Number(r.reach) : null,
          platformLeads: pick(r.actions, LEAD_ACTIONS), platformConversions: pick(r.actions, CONV_ACTIONS),
        });
        url = j.paging?.next ?? null;
      }
    } catch (e) { errors.push((e as Error).message); }
  }
  const v = { configured: true, rows, errors };
  if (!errors.length) memo.set(key, { at: Date.now(), v });
  return v;
}

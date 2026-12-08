import type { Lead } from "./types";
import type { PlatformAdRow } from "./ads/meta";
import type { Submission } from "./ads/backend";
import { phone10 } from "./ads/backend";
import { inScope } from "./filters";
import { adKey, STUDIO_ORDER, studioFromCenter } from "./scope";
import { studioStageSummary, type StudioStageRow } from "./metrics";

type Utm = { utmSource: string; utmMedium: string; utmCampaign: string; utmContent: string; utmTerm: string };
export type Platform = "Meta" | "Google" | "Other";

export type MissingRow = {
  submissionId: string; date: string; name: string; phone: string; email: string; location: string;
  platform: Platform; adId: string | null; campaign: string;
  reason: string; reasonKey: "duplicate" | "existing" | "later" | "otherSource" | "notWebsiteScope" | "syncError" | "incomplete" | "notFound";
  matchedLeadId: string | null; matchedBy: string | null;
};

export type AdPerf = {
  platform: "Meta" | "Google"; adId: string; adName: string; adsetName: string; campaignId: string; campaignName: string; studio: string;
  spend: number; impressions: number; clicks: number; ctr: number; cpc: number;
  platformLeads: number; platformConversions: number; cplPlatform: number | null;
  submissions: number; momenceLeads: number; trials: number; converted: number; sales: number;
  costPerMomenceLead: number | null; costPerConversion: number | null; trialRate: number; conversionRate: number; roas: number | null;
  missing: number; reasons: Record<string, number>; momenceIds: string[];
};

export type LocationRow = StudioStageRow & {
  submissions: number; missing: number;
  metaLeads: number; metaSpend: number; googleLeads: number; googleSpend: number;
  momenceMeta: number; momenceGoogle: number;
};

const pct = (n: number, d: number) => (d ? (n / d) * 100 : 0);
const norm = (s: string) => s.trim().toLowerCase();

export function platformOf(u: Utm): Platform {
  const s = `${u.utmSource} ${u.utmMedium}`.toLowerCase();
  if (/(facebook|instagram|\bfb\b|\big\b|meta)/.test(s)) return "Meta";
  if (/(google|adwords|gads|\bcpc\b.*google|youtube)/.test(s)) return "Google";
  return "Other";
}

/** Studio a campaign targets, from its name (e.g. "Kwality | Leads | Dec"). */
export function studioFromCampaign(name: string): string {
  return studioFromCenter(name) ?? "Unattributed";
}

export function buildPmWeekReport(input: {
  leads: Lead[]; from: string; to: string;
  meta: PlatformAdRow[]; google: PlatformAdRow[]; submissions: Submission[];
}) {
  const { from, to } = input;
  const inWeek = (d: string | null) => !!d && d >= from && d <= to;

  // Distinct leads, all sources (needed to explain "different source"/"different period").
  const seen = new Set<string>();
  const all = input.leads.filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)));
  const weekLeads = all.filter((l) => inScope(l) && inWeek(l.createdAt));
  const weekIds = new Set(weekLeads.map((l) => l.id));

  // Platform ad lookups.
  const platformAds = [...input.meta, ...input.google];
  const adById = new Map(platformAds.map((a) => [a.adId, a]));
  const googleCampaign = new Map<string, PlatformAdRow>();
  for (const a of input.google) { googleCampaign.set(a.campaignId, a); googleCampaign.set(norm(a.campaignName), a); }
  const metaCampaign = new Map<string, PlatformAdRow>();
  for (const a of input.meta) { metaCampaign.set(a.campaignId, a); metaCampaign.set(norm(a.campaignName), a); }

  /** Resolve UTMs to a platform ad (exact ad id) or a campaign-level stand-in. */
  const resolveAd = (u: Utm): { ad: PlatformAdRow | null; adLevel: boolean } => {
    const k = adKey(u);
    if (k.adId && adById.has(k.adId)) return { ad: adById.get(k.adId)!, adLevel: true };
    for (const v of [u.utmContent, u.utmTerm]) {
      const id = v.match(/\d{8,20}/)?.[0];
      if (id && adById.has(id)) return { ad: adById.get(id)!, adLevel: true };
    }
    const byCampaign = googleCampaign.get(u.utmCampaign) ?? googleCampaign.get(norm(u.utmCampaign)) ?? metaCampaign.get(u.utmCampaign) ?? metaCampaign.get(norm(u.utmCampaign));
    return { ad: byCampaign ?? null, adLevel: false };
  };

  // Indexes for matching submissions → Momence leads.
  const byId = new Map(all.map((l) => [l.id, l]));
  const byPhone = new Map<string, Lead[]>();
  const byEmail = new Map<string, Lead[]>();
  for (const l of all) {
    const p = phone10(l.phone);
    if (p.length === 10) (byPhone.get(p) ?? byPhone.set(p, []).get(p)!).push(l);
    const e = norm(l.email);
    if (e.includes("@")) (byEmail.get(e) ?? byEmail.set(e, []).get(e)!).push(l);
  }
  const closest = (ls: Lead[], date: string) =>
    [...ls].sort((a, b) => Math.abs(+new Date(a.createdAt ?? "1970-01-01") - +new Date(date)) - Math.abs(+new Date(b.createdAt ?? "1970-01-01") - +new Date(date)))[0];

  const matchSubmission = (s: Submission): { lead: Lead | null; by: string | null } => {
    if (s.momenceId && byId.has(s.momenceId)) return { lead: byId.get(s.momenceId)!, by: "Momence ID" };
    const candidates = [...(byPhone.get(s.phone10) ?? []), ...(byEmail.get(s.email) ?? [])];
    if (!candidates.length) return { lead: null, by: null };
    const inWk = candidates.filter((l) => weekIds.has(l.id));
    const lead = closest(inWk.length ? inWk : candidates, s.date);
    return { lead, by: s.phone10 && phone10(lead.phone) === s.phone10 ? "phone" : "email" };
  };

  // Walk submissions in time order so the first of a duplicate pair "owns" the Momence lead.
  const subs = [...input.submissions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const firstByPerson = new Map<string, Submission>();
  const missing: MissingRow[] = [];
  const subAd = new Map<string, PlatformAdRow | null>();
  const subStudio = (s: Submission, lead: Lead | null) => studioFromCenter(s.location) ?? lead?.studio ?? "Unattributed";
  const subsByStudio = new Map<string, number>();
  const missingByStudio = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

  for (const s of subs) {
    const { lead, by } = matchSubmission(s);
    const { ad } = resolveAd(s);
    subAd.set(s.rowId, ad);
    const studio = subStudio(s, lead);
    bump(subsByStudio, studio);
    const person = s.phone10 || s.email || s.momenceId;
    const prior = person ? firstByPerson.get(person) : undefined;
    if (person && !prior) firstByPerson.set(person, s);
    if (lead && weekIds.has(lead.id) && !prior) continue; // present in Momence for this week
    const fmt = (d: string | null) => (d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "unknown date");
    let reasonKey: MissingRow["reasonKey"];
    let reason: string;
    if (!s.phone10 && !s.email && !s.momenceId) { reasonKey = "incomplete"; reason = "Incomplete submission — no phone, email or Momence ID, so Momence could not create or match a lead."; }
    else if (prior) { reasonKey = "duplicate"; reason = `Duplicate — same person already submitted on ${fmt(prior.date)}; Momence keeps a single lead${lead ? ` (#${lead.id})` : ""}.`; }
    else if (lead && lead.createdAt && lead.createdAt < from) { reasonKey = "existing"; reason = `Already in Momence since ${fmt(lead.createdAt)} (${lead.sourceName || "unknown source"}) — repeat enquiry, no new lead created this week.`; }
    else if (lead && lead.createdAt && lead.createdAt > to) { reasonKey = "later"; reason = `Reached Momence on ${fmt(lead.createdAt)}, after this PM week — counted in a later week.`; }
    else if (lead && !lead.website) { reasonKey = "otherSource"; reason = `In Momence under source “${lead.sourceName || "blank"}” — not a Website source, so outside report scope.`; }
    else if (lead) { reasonKey = "notWebsiteScope"; reason = `In Momence (#${lead.id}) but excluded from scope (${lead.momenceMissing ? "not returned by the Momence API" : "source rule"}).`; }
    else if (s.syncError || /fail|error/i.test(s.syncStatus)) { reasonKey = "syncError"; reason = `Website → Momence sync failed: ${s.syncError || s.syncStatus}.`; }
    else { reasonKey = "notFound"; reason = "No Momence lead with this phone, email or ID — the submission never reached Momence (check the website → Momence integration)."; }
    bump(missingByStudio, studio);
    missing.push({
      submissionId: s.rowId, date: s.date, name: s.name, phone: s.phone10, email: s.email, location: studio,
      platform: ad?.platform ?? platformOf(s), adId: ad?.adId ?? null, campaign: ad?.campaignName ?? s.utmCampaign,
      reason, reasonKey, matchedLeadId: lead?.id ?? null, matchedBy: by,
    });
  }

  // Ad performance: platform rows + backend submissions + Momence leads/outcomes.
  const perf = new Map<string, AdPerf>();
  const blank = (a: PlatformAdRow): AdPerf => ({
    platform: a.platform, adId: a.adId, adName: a.adName, adsetName: a.adsetName, campaignId: a.campaignId, campaignName: a.campaignName, studio: studioFromCampaign(a.campaignName),
    spend: 0, impressions: 0, clicks: 0, ctr: 0, cpc: 0, platformLeads: 0, platformConversions: 0, cplPlatform: null,
    submissions: 0, momenceLeads: 0, trials: 0, converted: 0, sales: 0, costPerMomenceLead: null, costPerConversion: null, trialRate: 0, conversionRate: 0, roas: null,
    missing: 0, reasons: {}, momenceIds: [],
  });
  const keyOf = (a: PlatformAdRow) => `${a.platform}|${a.adId}`;
  for (const a of platformAds) {
    const p = perf.get(keyOf(a)) ?? blank(a);
    p.spend += a.spend; p.impressions += a.impressions; p.clicks += a.clicks; p.platformLeads += a.platformLeads; p.platformConversions += a.platformConversions;
    perf.set(keyOf(a), p);
  }
  const unmatchedMomence: { platform: Platform; key: string; leads: number; ids: string[] }[] = [];
  const unmatched = new Map<string, { platform: Platform; key: string; ids: string[] }>();
  const momenceByStudioPlatform = new Map<string, number>();
  for (const l of weekLeads) {
    const { ad, adLevel } = resolveAd(l);
    const plat = ad?.platform ?? platformOf(l);
    if (plat !== "Other") bump(momenceByStudioPlatform, `${l.studio}|${plat}`);
    if (!ad) {
      if (plat !== "Other") {
        const k = adKey(l).key;
        const u = unmatched.get(`${plat}|${k}`) ?? { platform: plat, key: k, ids: [] };
        u.ids.push(l.id); unmatched.set(`${plat}|${k}`, u);
      }
      continue;
    }
    // Campaign-only match (no ad ID in UTMs): keep it at campaign level, not on an arbitrary ad.
    const k = adLevel ? keyOf(ad) : `${ad.platform}|campaign:${ad.campaignId}`;
    if (!perf.has(k)) perf.set(k, { ...blank(ad), adId: "", adName: "Campaign-level (no ad ID in UTMs)", adsetName: "—" });
    const p = perf.get(k)!;
    p.momenceLeads++; p.momenceIds.push(l.id);
    if (l.tried) p.trials++;
    if (l.converted) p.converted++;
    p.sales += l.ltv ?? 0;
  }
  for (const u of unmatched.values()) unmatchedMomence.push({ ...u, leads: u.ids.length });
  for (const s of subs) {
    const ad = subAd.get(s.rowId);
    if (!ad) continue;
    const k = resolveAd(s).adLevel ? keyOf(ad) : `${ad.platform}|campaign:${ad.campaignId}`;
    if (!perf.has(k)) perf.set(k, { ...blank(ad), adId: "", adName: "Campaign-level (no ad ID in UTMs)", adsetName: "—" });
    perf.get(k)!.submissions++;
  }
  for (const m of missing) {
    if (!m.adId) continue;
    const p = [...perf.values()].find((x) => x.adId === m.adId);
    if (p) { p.missing++; p.reasons[m.reasonKey] = (p.reasons[m.reasonKey] ?? 0) + 1; }
  }
  const finish = (p: AdPerf) => {
    p.ctr = pct(p.clicks, p.impressions); p.cpc = p.clicks ? p.spend / p.clicks : 0;
    p.cplPlatform = p.platformLeads ? p.spend / p.platformLeads : null;
    p.costPerMomenceLead = p.momenceLeads ? p.spend / p.momenceLeads : null;
    p.costPerConversion = p.converted ? p.spend / p.converted : null;
    p.trialRate = pct(p.trials, p.momenceLeads); p.conversionRate = pct(p.converted, p.momenceLeads);
    p.roas = p.spend ? p.sales / p.spend : null;
    return p;
  };
  const ads = [...perf.values()].map(finish).sort((a, b) => b.spend - a.spend || b.momenceLeads - a.momenceLeads);

  // Campaign roll-up.
  const camp = new Map<string, AdPerf>();
  for (const a of ads) {
    const k = `${a.platform}|${a.campaignId || a.campaignName}`;
    const c = camp.get(k) ?? { ...blank({ platform: a.platform, adId: "", adName: "", adsetName: "", campaignId: a.campaignId, campaignName: a.campaignName, spend: 0, impressions: 0, clicks: 0, reach: null, platformLeads: 0, platformConversions: 0 }), reasons: {} };
    for (const f of ["spend", "impressions", "clicks", "platformLeads", "platformConversions", "submissions", "momenceLeads", "trials", "converted", "sales", "missing"] as const) c[f] += a[f];
    for (const [r, n] of Object.entries(a.reasons)) c.reasons[r] = (c.reasons[r] ?? 0) + n;
    c.momenceIds.push(...a.momenceIds);
    camp.set(k, c);
  }
  const campaigns = [...camp.values()].map(finish).sort((a, b) => b.spend - a.spend);

  // Locations: Momence stage table + backend + platform (platform split by campaign-name studio).
  const summary = studioStageSummary(weekLeads);
  const platformByStudio = new Map<string, { metaLeads: number; metaSpend: number; googleLeads: number; googleSpend: number }>();
  for (const a of ads) {
    const s = platformByStudio.get(a.studio) ?? { metaLeads: 0, metaSpend: 0, googleLeads: 0, googleSpend: 0 };
    if (a.platform === "Meta") { s.metaLeads += a.platformLeads; s.metaSpend += a.spend; } else { s.googleLeads += a.platformLeads; s.googleSpend += a.spend; }
    platformByStudio.set(a.studio, s);
  }
  const studios = new Set([...summary.rows.map((r) => r.studio), ...platformByStudio.keys(), ...subsByStudio.keys()]);
  const emptyRow = (studio: string): StudioStageRow => ({ studio, leads: 0, momenceVerified: 0, stages: {}, trials: 0, converted: 0, conversionRate: 0, won: 0 });
  const order = (s: string) => { const i = STUDIO_ORDER.indexOf(s); return i < 0 ? 99 : i; };
  const extend = (r: StudioStageRow, keys: string[]): LocationRow => {
    const sum = (f: (k: string) => number) => keys.reduce((n, k) => n + f(k), 0);
    return {
      ...r,
      submissions: sum((k) => subsByStudio.get(k) ?? 0), missing: sum((k) => missingByStudio.get(k) ?? 0),
      metaLeads: sum((k) => platformByStudio.get(k)?.metaLeads ?? 0), metaSpend: sum((k) => platformByStudio.get(k)?.metaSpend ?? 0),
      googleLeads: sum((k) => platformByStudio.get(k)?.googleLeads ?? 0), googleSpend: sum((k) => platformByStudio.get(k)?.googleSpend ?? 0),
      momenceMeta: sum((k) => momenceByStudioPlatform.get(`${k}|Meta`) ?? 0), momenceGoogle: sum((k) => momenceByStudioPlatform.get(`${k}|Google`) ?? 0),
    };
  };
  const locations = [...studios].sort((a, b) => order(a) - order(b) || a.localeCompare(b))
    .map((s) => extend(summary.rows.find((r) => r.studio === s) ?? emptyRow(s), [s]));
  const total = extend(summary.total, [...studios]);

  const reasonCounts = missing.reduce<Record<string, number>>((m, r) => ((m[r.reasonKey] = (m[r.reasonKey] ?? 0) + 1), m), {});
  return { locations, total, missing, reasonCounts, ads, campaigns, unmatchedMomence: unmatchedMomence.sort((a, b) => b.leads - a.leads), weekLeadCount: weekLeads.length };
}

export type PmWeekReport = ReturnType<typeof buildPmWeekReport>;

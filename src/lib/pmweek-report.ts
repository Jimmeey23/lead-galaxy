import type { Lead } from "./types";
import type { PlatformAdRow } from "./ads/meta";
import type { Submission } from "./ads/backend";
import { phone10 } from "./ads/backend";
import { inWebsiteScope } from "./filters";
import { adKey, STUDIO_ORDER, studioFromCenter } from "./scope";
import { studioStageSummary, type StudioStageRow } from "./metrics";

type Utm = { utmSource: string; utmMedium: string; utmCampaign: string; utmContent: string; utmTerm: string };
export type Platform = "Meta" | "Google" | "Other";

export type MissingRow = {
  submissionId: string; date: string; name: string; phone: string; email: string; location: string;
  platform: Platform; adId: string | null; campaign: string;
  reason: string; reasonKey: "duplicate" | "existing" | "later" | "otherSource" | "notWebsiteScope" | "syncError" | "incomplete" | "notFound";
  matchedLeadId: string | null; matchedBy: string | null;
  /** Evidence: each lookup that was run and what it found. */
  checks: string[];
  /** What to do about it. */
  action: string;
};

export type AdPerf = {
  platform: "Meta" | "Google"; adId: string; adName: string; adsetName: string; campaignId: string; campaignName: string; studio: string;
  spend: number; impressions: number; clicks: number; ctr: number; cpc: number;
  platformLeads: number; platformConversions: number; cplPlatform: number | null;
  submissions: number; momenceLeads: number; trials: number; converted: number; sales: number;
  costPerMomenceLead: number | null; costPerConversion: number | null; trialRate: number; conversionRate: number; roas: number | null;
  missing: number; reasons: Record<string, number>; momenceIds: string[];
  /** Momence stage groups of the attributed leads. */
  stages: Record<string, number>;
  /** Clicks → website submissions, %. Platform leads → Momence leads, %. */
  clickToSubmit: number; platformToMomence: number;
  insights: AdInsight[];
  /** True when Momence outcomes are assigned by weighted pick rather than exact per-lead ad IDs. */
  modelled?: boolean;
};

export type AdInsight = { tone: "good" | "warn" | "bad" | "info"; text: string };
export type FunnelRow = {
  platform: "Meta" | "Google" | "Other" | "All";
  platformLeads: number; spend: number; submissions: number; unique: number; inMomence: number; notInMomence: number;
  momenceChannel: number; reasons: Record<string, number>;
};
const REASON_SHORT: Record<string, string> = { duplicate: "duplicate", existing: "already in Momence", later: "after the week", otherSource: "other source", notWebsiteScope: "out of scope", syncError: "sync error", incomplete: "incomplete", notFound: "never reached Momence" };
export const REASON_ACTION: Record<MissingRow["reasonKey"], string> = {
  duplicate: "No action — the person is already counted once. Platforms count each form fill, so this inflates platform leads.",
  existing: "No new lead expected. Treat as a returning enquiry; check whether the existing lead needs re-engaging.",
  later: "No action — it is counted in the week it reached Momence.",
  otherSource: "Momence source differs from Website. If it truly came from the website, correct the source in Momence.",
  notWebsiteScope: "Check the lead in Momence; it exists but is filtered out of the website scope.",
  syncError: "Fix the website → Momence sync and create this lead manually in Momence.",
  incomplete: "Add required-field validation on the website form (phone or email).",
  notFound: "Create the lead in Momence manually and check the website → Momence integration logs for this submission.",
};

export type LocationRow = StudioStageRow & {
  submissions: number; missing: number; matched: number; momenceOnly: number;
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
  let weekLeads = all.filter((l) => inWebsiteScope(l) && inWeek(l.createdAt));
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
  const byMember = new Map(all.filter((l) => l.memberId).map((l) => [String(l.memberId), l]));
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
    if (s.momenceId && byMember.has(s.momenceId)) return { lead: byMember.get(s.momenceId)!, by: "Momence member ID" };
    const candidates = [...(byPhone.get(s.phone10) ?? []), ...(byEmail.get(s.email) ?? [])];
    if (!candidates.length) return { lead: null, by: null };
    const inWk = candidates.filter((l) => weekIds.has(l.id));
    const lead = closest(inWk.length ? inWk : candidates, s.date);
    return { lead, by: s.phone10 && phone10(lead.phone) === s.phone10 ? "phone" : "email" };
  };

  // Walk submissions in time order so the first of a duplicate pair "owns" the Momence lead.
  const subs = [...input.submissions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const firstByPerson = new Map<string, Submission>();
  const fbclidLeads = new Set<string>();
  const gclidLeads = new Set<string>();
  const missing: MissingRow[] = [];
  const subAd = new Map<string, PlatformAdRow | null>();
  const subStudio = (s: Submission, lead: Lead | null) => studioFromCenter(s.location) ?? lead?.studio ?? "Unattributed";
  const subsByStudio = new Map<string, number>();
  const missingByStudio = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

  // Funnel by submission platform (click ID first, then resolved ad, then UTMs).
  const fun = new Map<string, { subs: number; people: Set<string>; inM: number; out: number; reasons: Record<string, number> }>();
  const funOf = (k: string) => fun.get(k) ?? fun.set(k, { subs: 0, people: new Set(), inM: 0, out: 0, reasons: {} }).get(k)!;
  const fmtD = (d: string | null) => (d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "unknown date");
  const desc = (l: Lead) => `#${l.id} (created ${fmtD(l.createdAt)}, source “${l.sourceName || "blank"}”, stage “${l.stageName || "—"}”)`;
  const evidence = (s: Submission, prior: Submission | undefined): string[] => {
    const out: string[] = [];
    if (s.momenceId) out.push(`Momence ID on submission ${s.momenceId}: ${byId.has(s.momenceId) ? `lead ${desc(byId.get(s.momenceId)!)}` : byMember.has(s.momenceId) ? `member of lead ${desc(byMember.get(s.momenceId)!)}` : "no lead or member with this ID"}.`);
    else out.push("No Momence ID was written back to the submission.");
    if (s.phone10) { const ls = byPhone.get(s.phone10) ?? []; out.push(`Phone ••••${s.phone10.slice(-4)}: ${ls.length ? ls.map(desc).join("; ") : "no Momence lead"}.`); }
    else out.push("No phone on submission.");
    if (s.email) { const ls = byEmail.get(s.email) ?? []; out.push(`Email ${s.email}: ${ls.length ? ls.map(desc).join("; ") : "no Momence lead"}.`); }
    else out.push("No email on submission.");
    if (prior) out.push(`Earlier submission by the same person on ${fmtD(prior.date)}${prior.location ? ` (${prior.location})` : ""}.`);
    out.push(`Click ID: ${s.fbclid ? "fbclid (Meta)" : s.gclid ? "gclid (Google)" : "none"}${s.utmCampaign ? ` · utm_campaign “${s.utmCampaign}”` : ""}.`);
    if (s.syncStatus || s.syncError) out.push(`Website → Momence sync: ${s.syncError || s.syncStatus}.`);
    return out;
  };

  let matchedSubs = 0;
  const leadOwner = new Map<string, Submission>();
  const matchedLeadIds = new Set<string>();
  for (const s of subs) {
    const { lead, by } = matchSubmission(s);
    if (lead && s.fbclid) fbclidLeads.add(lead.id);
    if (lead && s.gclid) gclidLeads.add(lead.id);
    const { ad } = resolveAd(s);
    subAd.set(s.rowId, ad);
    const studio = subStudio(s, lead);
    bump(subsByStudio, studio);
    const person = s.phone10 || s.email || s.momenceId;
    const sp: Platform = s.fbclid ? "Meta" : s.gclid ? "Google" : ad?.platform ?? platformOf(s);
    const fr = funOf(sp); fr.subs++; fr.people.add(person || s.rowId);
    const claimed = lead ? leadOwner.get(lead.id) : undefined;
    const prior = (person ? firstByPerson.get(person) : undefined) ?? claimed;
    if (person && !firstByPerson.has(person)) firstByPerson.set(person, s);
    if (lead && !claimed) leadOwner.set(lead.id, s);
    if (lead && weekIds.has(lead.id) && !prior) { fr.inM++; matchedSubs++; matchedLeadIds.add(lead.id); continue; } // present in Momence for this week
    const fmt = (d: string | null) => (d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "unknown date");
    let reasonKey: MissingRow["reasonKey"];
    let reason: string;
    if (!s.phone10 && !s.email && !s.momenceId) { reasonKey = "incomplete"; reason = "Incomplete submission — no phone, email or Momence ID, so Momence could not create or match a lead."; }
    else if (prior) { reasonKey = "duplicate"; reason = `Duplicate — same person already submitted on ${fmt(prior.date)}; Momence keeps a single lead${lead ? ` (#${lead.id})` : ""}.`; }
    else if (lead && lead.createdAt && lead.createdAt < from) { reasonKey = "existing"; reason = `Already in Momence since ${fmt(lead.createdAt)} (${lead.sourceName || "unknown source"}) — repeat enquiry, no new lead created this week.`; }
    else if (lead && lead.createdAt && lead.createdAt > to) { reasonKey = "later"; reason = `Reached Momence on ${fmt(lead.createdAt)}, after this PM week — counted in a later week.`; }
    else if (lead && !lead.website) { reasonKey = "otherSource"; reason = `In Momence under source “${lead.sourceName || "blank"}” — not a Website source, so outside report scope.`; }
    else if (lead) { reasonKey = "notWebsiteScope"; reason = `In Momence (#${lead.id}) but excluded from scope (${lead.momenceMissing ? "not returned by the Momence API" : "source rule"}).`; }
    else if (s.syncError || /fail|error|^false$/i.test(s.syncStatus)) { reasonKey = "syncError"; reason = `Website → Momence sync failed: ${s.syncError || s.syncStatus}.`; }
    else { reasonKey = "notFound"; reason = "No Momence lead with this phone, email or ID — the submission never reached Momence (check the website → Momence integration)."; }
    bump(missingByStudio, studio);
    fr.out++; fr.reasons[reasonKey] = (fr.reasons[reasonKey] ?? 0) + 1;
    missing.push({
      submissionId: s.rowId, date: s.date, name: s.name, phone: s.phone10, email: s.email, location: studio,
      platform: ad?.platform ?? (s.fbclid ? "Meta" : s.gclid ? "Google" : platformOf(s)), adId: ad?.adId ?? null, campaign: ad?.campaignName ?? s.utmCampaign,
      reason, reasonKey, matchedLeadId: lead?.id ?? null, matchedBy: by,
      checks: evidence(s, prior), action: REASON_ACTION[reasonKey],
    });
  }

  // Ad performance: platform rows + backend submissions + Momence leads/outcomes.
  const perf = new Map<string, AdPerf>();
  const blank = (a: PlatformAdRow): AdPerf => ({
    platform: a.platform, adId: a.adId, adName: a.adName, adsetName: a.adsetName, campaignId: a.campaignId, campaignName: a.campaignName, studio: studioFromCampaign(a.campaignName),
    spend: 0, impressions: 0, clicks: 0, ctr: 0, cpc: 0, platformLeads: 0, platformConversions: 0, cplPlatform: null,
    submissions: 0, momenceLeads: 0, trials: 0, converted: 0, sales: 0, costPerMomenceLead: null, costPerConversion: null, trialRate: 0, conversionRate: 0, roas: null,
    missing: 0, reasons: {}, momenceIds: [], stages: {}, clickToSubmit: 0, platformToMomence: 0, insights: [],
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
  const channelIds: Record<string, string[]> = {};

  /*
   * Meta attribution without UTMs (website-conversion ads expose no per-person ad ID):
   *  1. Channel — backend connected: a lead is Meta when its website submission carried an fbclid
   *     (gclid → Google). Backend not connected: every website lead at a studio with live Meta ads.
   *  2. Campaign — the studio's campaign(s), from campaign name ↔ Momence studio (city-wide ads for
   *     "studio unknown" leads).
   *  3. Ad — each lead goes wholly to one of those ads, picked with weight = each ad's share of Meta-reported pixel leads on the lead's
   *     creation day (then week share, then spend share). An exact ad ID in UTMs, if present, wins.
   */
  const cityOf = (studio: string) => (/bengaluru|kenkere|copper|indiranagar|plash|sadashivnagar/i.test(studio) ? "Bengaluru" : /mumbai|supreme|bandra|kwality|kemps/i.test(studio) ? "Mumbai" : null);
  const cityOfCampaign = (name: string) => (/^\s*blr|bengaluru|bangalore/i.test(name) ? "Bengaluru" : /^\s*mum|mumbai|bombay/i.test(name) ? "Mumbai" : cityOf(studioFromCampaign(name)));
  const metaDaily = input.meta;
  const adWeight = (rows: PlatformAdRow[], studio: string, day: string | null) => {
    const known = studioFromCampaign("") !== studio && !/studio unknown|Unattributed/.test(studio);
    const pool = rows.filter((a) => (known ? studioFromCampaign(a.campaignName) === studio : cityOfCampaign(a.campaignName) === cityOf(studio)));
    const sum = (list: PlatformAdRow[], f: (a: PlatformAdRow) => number) => {
      const m = new Map<string, { ad: PlatformAdRow; w: number }>();
      for (const a of list) { const e = m.get(a.adId) ?? { ad: a, w: 0 }; e.w += f(a); m.set(a.adId, e); }
      return [...m.values()].filter((e) => e.w > 0);
    };
    for (const cand of [sum(pool.filter((a) => a.date === day), (a) => a.platformLeads), sum(pool, (a) => a.platformLeads), sum(pool, (a) => a.spend)]) {
      const total = cand.reduce((n, e) => n + e.w, 0);
      if (total > 0) return cand.map((e) => ({ ad: e.ad, w: e.w / total }));
    }
    return [];
  };
  const backendOn = input.submissions.length > 0;
  /** Give the whole person to one ad: a stable weighted pick by ID, so counts stay whole numbers
   *  and, across many leads, each ad's total tracks its share. Flags the ad as modelled. */
  const pick = (shares: { ad: PlatformAdRow; w: number }[], id: string): { ad: PlatformAdRow; w: number; modelled: boolean }[] => {
    if (shares.length <= 1) return shares.map((x) => ({ ...x, w: 1, modelled: false }));
    let h = 2166136261;
    for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    let u = (h >>> 0) / 4294967296;
    for (const x of shares) { if ((u -= x.w) < 0) return [{ ad: x.ad, w: 1, modelled: true }]; }
    return [{ ad: shares[shares.length - 1].ad, w: 1, modelled: true }];
  };
  const credit = (ad: PlatformAdRow, w: number, l: Lead) => {
    const k = keyOf(ad);
    if (!perf.has(k)) perf.set(k, blank(ad));
    const p = perf.get(k)!;
    p.momenceLeads += w; p.momenceIds.push(l.id);
    if (l.tried) p.trials += w;
    if (l.converted) p.converted += w;
    p.sales += (l.ltv ?? 0) * w;
    if (l.stageGroup) p.stages[l.stageGroup] = (p.stages[l.stageGroup] ?? 0) + w;
  };
  /*
   * Studio for leads Momence knows only by city (created in Momence but not yet in the leads sheet, so no centre):
   * take the location the person picked on the website form (backend used for mapping only), else the campaign city.
   */
  const relocated: Record<string, string> = {};
  weekLeads = weekLeads.map((l) => {
    if (!/studio unknown/.test(l.studio)) return l;
    const sub = leadOwner.get(l.id);
    const studio = (sub && studioFromCenter(sub.location)) || null;
    if (!studio) return l;
    relocated[l.id] = studio;
    return { ...l, studio };
  });
  const untrackedIds: string[] = [];
  for (const l of weekLeads) {
    const exact = resolveAd(l);
    const owner = leadOwner.get(l.id);
    let plat: Platform;
    if (exact.ad && exact.adLevel) plat = exact.ad.platform;
    else if (backendOn) plat = fbclidLeads.has(l.id) ? "Meta" : gclidLeads.has(l.id) ? "Google" : owner && platformOf(owner) !== "Other" ? platformOf(owner) : platformOf(l);
    else plat = adWeight(metaDaily, l.studio, l.createdAt).length ? "Meta" : platformOf(l);
    if (plat !== "Other") { bump(momenceByStudioPlatform, `${l.studio}|${plat}`); (channelIds[`${l.studio}|${plat}`] ??= []).push(l.id); }
    else untrackedIds.push(l.id);
    if (exact.ad && exact.adLevel) { credit(exact.ad, 1, l); continue; }
    const shares = plat === "Meta" ? adWeight(metaDaily, l.studio, l.createdAt) : plat === "Google" ? adWeight(input.google, l.studio, l.createdAt) : [];
    if (!shares.length) {
      if (plat !== "Other") {
        const k = l.studio;
        const u = unmatched.get(`${plat}|${k}`) ?? { platform: plat, key: k, ids: [] };
        u.ids.push(l.id); unmatched.set(`${plat}|${k}`, u);
      }
      continue;
    }
    for (const { ad, w, modelled } of pick(shares, l.id)) { credit(ad, w, l); if (modelled) perf.get(keyOf(ad))!.modelled = true; }
  }
  for (const u of unmatched.values()) unmatchedMomence.push({ ...u, leads: u.ids.length });
  const missingBySub = new Map(missing.map((m) => [m.submissionId, m]));
  for (const sub of subs) {
    const exact = resolveAd(sub);
    const studio = subStudio(sub, matchSubmission(sub).lead);
    const shares = exact.ad && exact.adLevel ? [{ ad: exact.ad, w: 1 }] : sub.fbclid ? adWeight(metaDaily, studio, sub.date) : sub.gclid ? adWeight(input.google, studio, sub.date) : [];
    const picked = pick(shares, sub.rowId);
    for (const { ad, w } of picked) { const k = keyOf(ad); if (!perf.has(k)) perf.set(k, blank(ad)); perf.get(k)!.submissions += w; }
    // Not-counted submissions without an exact ad ID: allocate to ads by the same click-ID share.
    const m = missingBySub.get(sub.rowId);
    if (m && !m.adId && shares.length) {
      const { ad } = picked[0];
      m.platform = ad.platform; m.campaign = ad.campaignName;
      const p = perf.get(keyOf(ad))!;
      p.missing += 1; p.reasons[m.reasonKey] = (p.reasons[m.reasonKey] ?? 0) + 1;
    }
  }
  for (const m of missing) {
    if (!m.adId || missingBySub.get(m.submissionId) !== m) continue;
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
    p.clickToSubmit = pct(p.submissions, p.clicks); p.platformToMomence = pct(p.momenceLeads, p.platformLeads);
    return p;
  };
  const ads = [...perf.values()].map(finish).sort((a, b) => b.spend - a.spend || b.momenceLeads - a.momenceLeads);

  // Campaign roll-up.
  const camp = new Map<string, AdPerf>();
  for (const a of ads) {
    const k = `${a.platform}|${a.campaignId || a.campaignName}`;
    const c = camp.get(k) ?? { ...blank({ platform: a.platform, adId: "", adName: "", adsetName: "", campaignId: a.campaignId, campaignName: a.campaignName, spend: 0, impressions: 0, clicks: 0, reach: null, platformLeads: 0, platformConversions: 0 }), reasons: {}, stages: {} };
    for (const f of ["spend", "impressions", "clicks", "platformLeads", "platformConversions", "submissions", "momenceLeads", "trials", "converted", "sales", "missing"] as const) c[f] += a[f];
    for (const [r, n] of Object.entries(a.reasons)) c.reasons[r] = (c.reasons[r] ?? 0) + n;
    for (const [r, n] of Object.entries(a.stages)) c.stages[r] = (c.stages[r] ?? 0) + n;
    c.momenceIds.push(...a.momenceIds);
    if (a.modelled) c.modelled = true;
    camp.set(k, c);
  }
  for (const c of camp.values()) c.momenceIds = [...new Set(c.momenceIds)];
  const campaigns = [...camp.values()].map(finish).sort((a, b) => b.spend - a.spend);
  annotate(ads); annotate(campaigns);

  // Locations: Momence stage table + backend + platform (platform split by campaign-name studio).
  const summary = studioStageSummary(weekLeads);
  const matchedByStudio = new Map<string, number>();
  for (const l of weekLeads) if (matchedLeadIds.has(l.id)) bump(matchedByStudio, l.studio);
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
      submissions: sum((k) => subsByStudio.get(k) ?? 0),
      matched: sum((k) => matchedByStudio.get(k) ?? 0), momenceOnly: backendOn ? r.leads - sum((k) => matchedByStudio.get(k) ?? 0) : 0, missing: sum((k) => missingByStudio.get(k) ?? 0),
      metaLeads: sum((k) => platformByStudio.get(k)?.metaLeads ?? 0), metaSpend: sum((k) => platformByStudio.get(k)?.metaSpend ?? 0),
      googleLeads: sum((k) => platformByStudio.get(k)?.googleLeads ?? 0), googleSpend: sum((k) => platformByStudio.get(k)?.googleSpend ?? 0),
      momenceMeta: sum((k) => momenceByStudioPlatform.get(`${k}|Meta`) ?? 0), momenceGoogle: sum((k) => momenceByStudioPlatform.get(`${k}|Google`) ?? 0),
    };
  };
  const locations = [...studios].sort((a, b) => order(a) - order(b) || a.localeCompare(b))
    .map((s) => extend(summary.rows.find((r) => r.studio === s) ?? emptyRow(s), [s]));
  const total = extend(summary.total, [...studios]);

  const reasonCounts = missing.reduce<Record<string, number>>((m, r) => ((m[r.reasonKey] = (m[r.reasonKey] ?? 0) + 1), m), {});
  // Reconciliation: submissions = matched + every justified miss; Momence = matched leads + Momence-only leads.
  const momenceOnlyLeads = backendOn ? weekLeads.filter((l) => !matchedLeadIds.has(l.id)) : [];
  const momenceOnlyIds = momenceOnlyLeads.map((l) => l.id);
  const momenceOnlyByStudio: Record<string, string[]> = {};
  for (const l of momenceOnlyLeads) (momenceOnlyByStudio[l.studio] ??= []).push(l.id);
  const reconciliation = {
    submissions: subs.length, matchedSubmissions: matchedSubs, matchedLeads: matchedLeadIds.size,
    notCounted: missing.length, momenceLeads: weekLeads.length, momenceOnly: momenceOnlyIds.length, momenceOnlyIds, momenceOnlyByStudio,
    uniquePeople: new Set(subs.map((s) => s.phone10 || s.email || s.momenceId || s.rowId)).size,
  };
  const platAds = (pl: string) => ads.filter((a) => pl === "All" || a.platform === pl);
  const chan = (pl: string) => [...momenceByStudioPlatform.entries()].filter(([k]) => pl === "All" ? !k.endsWith("|Other") : k.endsWith(`|${pl}`)).reduce((n, [, v]) => n + v, 0);
  const funnel: FunnelRow[] = (["Meta", "Google", "Other", "All"] as const).map((pl) => {
    const rows = pl === "All" ? [...fun.values()] : fun.has(pl) ? [fun.get(pl)!] : [];
    const reasons: Record<string, number> = {};
    for (const r of rows) for (const [k, n] of Object.entries(r.reasons)) reasons[k] = (reasons[k] ?? 0) + n;
    return {
      platform: pl, platformLeads: pl === "Other" ? 0 : platAds(pl).reduce((n, a) => n + a.platformLeads, 0), spend: pl === "Other" ? 0 : platAds(pl).reduce((n, a) => n + a.spend, 0),
      // After de-duplication = form fills minus repeat fills by the same person / for the same Momence lead.
      submissions: rows.reduce((n, r) => n + r.subs, 0), unique: rows.reduce((n, r) => n + r.subs, 0) - (reasons.duplicate ?? 0),
      inMomence: rows.reduce((n, r) => n + r.inM, 0), notInMomence: rows.reduce((n, r) => n + r.out, 0) - (reasons.duplicate ?? 0),
      momenceChannel: pl === "Other" ? weekLeads.length - chan("All") : pl === "All" ? weekLeads.length : chan(pl), reasons,
    };
  });
  return { funnel, untrackedIds, relocated, channelIds, reconciliation, locations, total, missing, reasonCounts, ads, campaigns, unmatchedMomence: unmatchedMomence.sort((a, b) => b.leads - a.leads), weekLeadCount: weekLeads.length };
}

/** Per-row observations against the set's own benchmarks (medians / quartiles). */
function annotate(rows: AdPerf[]) {
  const med = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; };
  const ctrMed = med(rows.filter((r) => r.impressions >= 1000).map((r) => r.ctr));
  const cpls = rows.filter((r) => r.momenceLeads > 0 && r.spend > 0).map((r) => r.spend / r.momenceLeads).sort((a, b) => a - b);
  const q1 = cpls[Math.floor(cpls.length * 0.25)] ?? 0, cplMed = med(cpls);
  const rs = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
  for (const r of rows) {
    const out: AdInsight[] = [];
    if (r.spend >= 500 && r.momenceLeads === 0) out.push({ tone: "bad", text: `Spent ${rs(r.spend)} with no Momence lead${r.platformLeads ? ` (platform reports ${r.platformLeads})` : ""}. Pause or refresh the creative.` });
    if (r.costPerMomenceLead != null && cpls.length >= 4 && r.costPerMomenceLead <= q1) out.push({ tone: "good", text: `Cost per Momence lead ${rs(r.costPerMomenceLead)} — best quarter (median ${rs(cplMed)}). Candidate for more budget.` });
    else if (r.costPerMomenceLead != null && cplMed && r.costPerMomenceLead >= 2 * cplMed) out.push({ tone: "bad", text: `Cost per Momence lead ${rs(r.costPerMomenceLead)} is ${(r.costPerMomenceLead / cplMed).toFixed(1)}× the median.` });
    if (r.impressions >= 1000 && ctrMed) {
      if (r.ctr >= 1.5 * ctrMed) out.push({ tone: "good", text: `CTR ${r.ctr.toFixed(2)}% vs ${ctrMed.toFixed(2)}% median — the creative is getting attention.` });
      else if (r.ctr <= 0.5 * ctrMed) out.push({ tone: "warn", text: `CTR ${r.ctr.toFixed(2)}% is under half the ${ctrMed.toFixed(2)}% median — creative may be fatigued or poorly targeted.` });
    }
    if (r.platformLeads >= 3 && r.momenceLeads / r.platformLeads < 0.5) out.push({ tone: "warn", text: `Only ${r.momenceLeads} of ${r.platformLeads} platform leads reached Momence — check for duplicate or view-through conversions.` });
    if (r.momenceLeads >= 3 && r.trials === 0) out.push({ tone: "warn", text: `${r.momenceLeads} leads, no trial yet — follow-up is not converting to trials.` });
    else if (r.momenceLeads >= 3 && r.trialRate >= 40) out.push({ tone: "good", text: `${r.trialRate.toFixed(0)}% of leads took a trial.` });
    if (r.converted > 0) out.push({ tone: "good", text: `${r.converted} converted${r.costPerConversion != null ? ` at ${rs(r.costPerConversion)} each` : ""}${r.roas ? `, ROAS ${r.roas.toFixed(2)}×` : ""}.` });
    const unr = (r.stages["Unresponsive"] ?? 0) + (r.stages["Lost / Not Interested"] ?? 0);
    if (r.momenceLeads >= 4 && unr / r.momenceLeads >= 0.4) out.push({ tone: "warn", text: `${unr} of ${r.momenceLeads} leads are lost or unresponsive — lead quality or follow-up speed.` });
    if (r.missing) out.push({ tone: "info", text: `${r.missing} submission${r.missing > 1 ? "s" : ""} not counted in Momence (${Object.entries(r.reasons).map(([k, n]) => `${n} ${REASON_SHORT[k] ?? k}`).join(", ")}).` });
    if (r.modelled) out.push({ tone: "info", text: "Momence outcomes are modelled (≈): Meta passes no per-person ad ID, so leads are assigned by daily lead share." });
    r.insights = out;
  }
}

export type PmWeekReport = ReturnType<typeof buildPmWeekReport>;

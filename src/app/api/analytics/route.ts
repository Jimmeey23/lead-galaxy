import { CONVERSION_RULE_VERSION, CONVERSION_DEFINITION } from "@/lib/conversion";
import { NextResponse } from "next/server";
import { getLeads } from "@/lib/sheet";
import { applyFilters, comparisonRange, inScope, resolveRange, todayIST } from "@/lib/filters";
import { adKey, STAGE_GROUPS, ALL_SOURCES_SCOPE_LABEL } from "@/lib/scope";
import { reconcile } from "@/lib/reconcile";
import {
  buildInsights,
  computeKpis,
  funnelStages,
  groupBy,
  timeSeries,
  periodMetrics,
  studioStageSummary,
} from "@/lib/metrics";
import { analyze } from "@/lib/ai";
import { getCadence } from "@/lib/cadence";
import type { FilterState, Lead } from "@/lib/types";

export const dynamic = "force-dynamic";

// Recent responses keyed by request body + data version + cadence; invalidated by sync and edits.
const g = globalThis as unknown as { __analyticsMemo?: Map<string, string> };
const memo = (g.__analyticsMemo ??= new Map<string, string>());
const MEMO_MAX = 30;
let facetCache: { version: number; value: ReturnType<typeof facets> } | null = null;

function facets(leads: Lead[]) {
  const uniq = (fn: (l: Lead) => string) =>
    [...new Set(leads.map(fn).filter(Boolean))].sort();
  return {
    center: uniq((l) => l.center),
    studio: uniq((l) => l.studio),
    stageGroup: [...STAGE_GROUPS],
    associate: uniq((l) => l.associate),
    sourceName: uniq((l) => l.sourceName),
    channel: uniq((l) => l.channel),
    stageName: uniq((l) => l.stageName),
    status: uniq((l) => l.status),
    trialStatus: uniq((l) => l.trialStatus),
    conversionStatus: uniq((l) => l.conversionStatus),
    retentionStatus: uniq((l) => l.retentionStatus),
    classType: uniq((l) => l.classType),
    utmCampaign: uniq((l) => l.utmCampaign),
    utmSource: uniq((l) => l.utmSource),
    utmMedium: uniq((l) => l.utmMedium),
  };
}

function followUpAnalytics(leads: Lead[]) {
  const buckets = [0, 1, 2, 3, 4].map((n) => {
    const rows = leads.filter((l) => l.followUpCount === n);
    const conv = rows.filter((l) => l.converted).length;
    return {
      key: `${n} follow-up${n === 1 ? "" : "s"}`,
      leads: rows.length,
      converted: conv,
      conversionRate: rows.length ? (conv / rows.length) * 100 : 0,
      ltv: rows.reduce((s, l) => s + (l.ltv ?? 0), 0),
    };
  });
  const speed = [
    { key: "Same / next day", test: (d: number) => d <= 1 },
    { key: "2-3 days", test: (d: number) => d >= 2 && d <= 3 },
    { key: "4-7 days", test: (d: number) => d >= 4 && d <= 7 },
    { key: "8-30 days", test: (d: number) => d >= 8 && d <= 30 },
    { key: "30+ days", test: (d: number) => d > 30 },
  ].map((b) => {
    const rows = leads.filter(
      (l) => l.daysToFirstFollowUp != null && l.daysToFirstFollowUp >= 0 && b.test(l.daysToFirstFollowUp),
    );
    const conv = rows.filter((l) => l.converted).length;
    return {
      key: b.key,
      leads: rows.length,
      converted: conv,
      conversionRate: rows.length ? (conv / rows.length) * 100 : 0,
    };
  });
  const needsAttention = leads
    .filter((l) => !l.converted && l.followUpCount < 2)
    .sort((a, b) => (b.visits ?? 0) - (a.visits ?? 0) || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .slice(0, 50)
    .map((l) => ({
      id: l.id,
      fullName: l.fullName,
      associate: l.associate,
      center: l.center,
      createdAt: l.createdAt,
      followUpCount: l.followUpCount,
      stageName: l.stageName,
      visits: l.visits,
    }));
  const inconsistent = leads.filter((l) =>
    l.issues.some((i) => i.includes("Follow-up")),
  ).length;
  return { buckets, speed, needsAttention, inconsistent };
}

function quality(leads: Lead[]) {
  const checks = [
    { key: "Missing lead ID", test: (l: Lead) => l.issues.includes("Missing lead ID") },
    { key: "Duplicate lead ID", test: (l: Lead) => l.issues.includes("Duplicate lead ID") },
    { key: "Invalid or missing Created At", test: (l: Lead) => !l.createdAt },
    { key: "Missing associate", test: (l: Lead) => l.associate === "Unassigned" },
    { key: "Missing center", test: (l: Lead) => l.center === "Unassigned" },
    { key: "Missing attribution", test: (l: Lead) => !l.utmSource && !l.utmCampaign },
    { key: "No contact details", test: (l: Lead) => !l.phone && !l.email },
    { key: "Stage 'Membership Sold' but no eligible sale", test: (l: Lead) => l.won && !l.converted },
    { key: "Eligible sale but stage not 'Membership Sold'", test: (l: Lead) => l.converted && !l.won },
    { key: "In Momence, not yet in leads sheet", test: (l: Lead) => l.inSheet === false },
    { key: "Not verified against Momence", test: (l: Lead) => !l.momenceVerified },
    { key: "Missing Member ID on converted-stage lead", test: (l: Lead) => l.won && !l.memberId },
    { key: "Invalid numeric values", test: (l: Lead) => (l.ltv ?? 0) < 0 || (l.visits ?? 0) < 0 },
    { key: "Incomplete follow-up record", test: (l: Lead) => l.issues.includes("Follow-up comment without date") },
  ];
  return checks.map((c) => {
    const rows = leads.filter(c.test);
    return {
      key: c.key,
      count: rows.length,
      pct: leads.length ? (rows.length / leads.length) * 100 : 0,
      samples: rows.slice(0, 8).map((l) => ({ id: l.id, fullName: l.fullName })),
    };
  });
}

export async function POST(req: Request) {
 try {
  const raw = await req.text();
  const body = JSON.parse(raw) as { filters: FilterState; granularity?: "day" | "week" | "month" };
  const f = body.filters;
  const cache = await getLeads();
  if (cache.error && !cache.leads.length)
    return NextResponse.json({ error: cache.error }, { status: 502 });

  const cadenceConfig = await getCadence();
  // Relative presets ("Today", "This Month") depend on the date, so include it.
  const memoKey = `${cache.version}|${todayIST()}|${JSON.stringify(cadenceConfig)}|${raw}`;
  const hit = memo.get(memoKey);
  if (hit) {
    memo.delete(memoKey);
    memo.set(memoKey, hit);
    return new NextResponse(hit, { headers: { "content-type": "application/json" } });
  }

  const range = resolveRange(f.preset, f.from, f.to);
  const rows = applyFilters(cache.leads, f);
  const kpis = computeKpis(rows);

  const cmpRange = comparisonRange(f.compare ?? "none", range);
  const compare = cmpRange
    ? { range: cmpRange, kpis: computeKpis(applyFilters(cache.leads, f, cmpRange)) }
    : null;

  const g = body.granularity ?? "month";
  const ltvBands = [
    { key: "No LTV", min: -1, max: 0 },
    { key: "₹1 – 10k", min: 0.01, max: 10000 },
    { key: "₹10k – 25k", min: 10000.01, max: 25000 },
    { key: "₹25k – 50k", min: 25000.01, max: 50000 },
    { key: "₹50k – 1L", min: 50000.01, max: 100000 },
    { key: "₹1L+", min: 100000.01, max: Infinity },
  ].map((b) => ({
    key: b.key,
    leads: rows.filter((l) => (l.ltv ?? 0) >= b.min && (l.ltv ?? 0) <= b.max).length,
  }));

  const timeToConv = [
    { key: "0-7 days", lo: 0, hi: 7 },
    { key: "8-30 days", lo: 8, hi: 30 },
    { key: "31-60 days", lo: 31, hi: 60 },
    { key: "61-90 days", lo: 61, hi: 90 },
    { key: "90+ days", lo: 91, hi: Infinity },
  ].map((b) => ({
    key: b.key,
    leads: rows.filter(
      (l) => l.daysToConversion != null && l.daysToConversion >= b.lo && l.daysToConversion <= b.hi,
    ).length,
  }));

  const ai = analyze(rows, cadenceConfig);
  if (facetCache?.version !== cache.version) facetCache = { version: cache.version, value: facets(cache.leads.filter(inScope)) };
  const mom = cache.momence;
  const recon = mom?.hosts.length ? reconcile(cache.leads, mom.rows, range, f.studio) : null;
  const adGroups = groupBy(rows, (l) => adKey(l).key).map((g) => {
    const sample = rows.find((l) => adKey(l).key === g.key);
    return { ...g, adId: sample ? adKey(sample).adId : null, campaign: sample?.utmCampaign ?? "" };
  });
  const json = JSON.stringify({
    meta: {
      conversionRuleVersion: CONVERSION_RULE_VERSION,
      conversionDefinition: CONVERSION_DEFINITION,
      syncedAt: cache.syncedAt,
      totalRows: cache.leads.filter(inScope).length,
      filteredRows: rows.length,
      range,
      error: cache.error,
      crossSheet: cache.crossSheet ?? null,
      cadence: cadenceConfig,
      scope: ALL_SOURCES_SCOPE_LABEL,
      momence: mom ? { hosts: mom.hosts, missing: mom.missing, errors: mom.errors, fetchedAt: mom.fetchedAt } : null,
    },
    studioSummary: studioStageSummary(rows),
    reconciliation: recon,
    ads: adGroups,
    kpis,
    compare,
    series: timeSeries(rows, g),
    periods: { month: periodMetrics(rows, "month"), week: periodMetrics(rows, "week") },
    funnel: funnelStages(rows),
    groups: {
      studio: groupBy(rows, (l) => l.studio),
      center: groupBy(rows, (l) => l.center),
      stageGroup: groupBy(rows, (l) => l.stageGroup),
      associate: groupBy(rows, (l) => l.associate),
      sourceName: groupBy(rows, (l) => l.sourceName),
      sourceId: groupBy(rows, (l) => l.sourceId || "Unknown"),
      channel: groupBy(rows, (l) => l.channel),
      stageName: groupBy(rows, (l) => l.stageName),
      status: groupBy(rows, (l) => l.status),
      classType: groupBy(rows, (l) => l.classType),
      trialStatus: groupBy(rows, (l) => l.trialStatus),
      retentionStatus: groupBy(rows, (l) => l.retentionStatus),
      conversionStatus: groupBy(rows, (l) => l.conversionStatus),
      utmSource: groupBy(rows, (l) => l.utmSource || "(none)"),
      utmMedium: groupBy(rows, (l) => l.utmMedium || "(none)"),
      utmCampaign: groupBy(rows, (l) => l.utmCampaign || "(none)"),
      utmContent: groupBy(rows, (l) => l.utmContent || "(none)"),
      utmTerm: groupBy(rows, (l) => l.utmTerm || "(none)"),
    },
    ltvBands,
    timeToConv,
    followUp: followUpAnalytics(rows),
    quality: quality(rows),
    insights: buildInsights(rows),
    ai,
    facets: facetCache.value,
  });
  memo.set(memoKey, json);
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
  return new NextResponse(json, { headers: { "content-type": "application/json" } });
 } catch (e) {
    const msg = (e as Error).message + "\n" + (e as Error).stack;
    console.error("analytics error", msg);
    return NextResponse.json({ error: msg.slice(0,2000) }, { status: 500 });
 }
}

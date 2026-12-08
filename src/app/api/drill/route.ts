import { NextResponse } from "next/server";
import { getLeads } from "@/lib/sheet";
import { applyFilters, comparisonRange, resolveRange } from "@/lib/filters";
import { computeKpis, groupBy, type Kpis } from "@/lib/metrics";
import { drillMetric } from "@/lib/drill-metrics";
import { adKey } from "@/lib/scope";
import type { FilterState, Lead } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Extra row context that FilterState cannot express. */
export type DrillExtra = {
  adKey?: string;
  /** Only leads carrying a Meta ad tag. */
  adTagged?: boolean;
  utmContent?: string;
  utmTerm?: string;
  /** Explicit date window (e.g. a month/week row). Replaces the global range. */
  range?: { from: string | null; to: string | null };
  ids?: string[];
  followUpCount?: number;
};

type Body = { filters: FilterState; where?: Partial<FilterState>; extra?: DrillExtra; metric?: string };

const KPI_KEY: Record<string, keyof Kpis> = {
  leads: "totalLeads", ltv: "totalLtv", avgLtv: "avgLtvPerLead",
};

function metricValue(metric: string, k: Kpis, subsetCount: number): number | null {
  if (metric.startsWith("stage:")) return subsetCount;
  const key = (KPI_KEY[metric] ?? metric) as keyof Kpis;
  return key in k ? (k[key] as number | null) : subsetCount;
}

function narrow(rows: Lead[], x: DrillExtra | undefined): Lead[] {
  if (!x) return rows;
  const ids = x.ids ? new Set(x.ids) : null;
  return rows.filter((l) =>
    (!ids || ids.has(l.id)) &&
    (x.adKey == null || adKey(l).key === x.adKey) &&
    (!x.adTagged || adKey(l).key !== "(no ad tag)") &&
    (x.utmContent == null || (l.utmContent || "(none)") === x.utmContent) &&
    (x.utmTerm == null || (l.utmTerm || "(none)") === x.utmTerm) &&
    (x.followUpCount == null || l.followUpCount === x.followUpCount));
}

/** Whole calendar month(s) → same number of preceding calendar months; otherwise equal-length window before. */
function previousWindow(r: { from: string | null; to: string | null }) {
  if (!r.from || !r.to) return null;
  const f = new Date(r.from + "T00:00:00Z");
  const t = new Date(r.to + "T00:00:00Z");
  const endOfMonth = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate() === t.getUTCDate();
  if (f.getUTCDate() === 1 && endOfMonth) {
    const months = (t.getUTCFullYear() - f.getUTCFullYear()) * 12 + t.getUTCMonth() - f.getUTCMonth() + 1;
    const pf = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() - months, 1));
    const pt = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), 0));
    return { from: pf.toISOString().slice(0, 10), to: pt.toISOString().slice(0, 10) };
  }
  return comparisonRange("previous", r);
}

const weekStart = (d: string) => {
  const x = new Date(d + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
};

const brk = (rows: Lead[], fn: (l: Lead) => string) =>
  groupBy(rows, fn).slice(0, 8).map((g) => ({ key: g.key, leads: g.leads, converted: g.converted, conversionRate: g.conversionRate, ltv: g.ltv }));

export async function POST(req: Request) {
  try {
    const { filters, where = {}, extra, metric = "leads" } = (await req.json()) as Body;
    const cache = await getLeads();
    if (cache.error && !cache.leads.length) return NextResponse.json({ error: cache.error }, { status: 502 });
    const m = drillMetric(metric);
    // Group tables label blank values "Unknown"; match those as blank-or-Unknown.
    const blanks: string[] = [];
    const cleanWhere: Record<string, unknown> = { ...where };
    for (const [k, v] of Object.entries(where)) {
      if (Array.isArray(v) && v.length === 1 && (v[0] === "Unknown" || v[0] === "(none)" || v[0] === "(blank)")) { blanks.push(k); delete cleanWhere[k]; }
    }
    const isBlank = (l: Lead) => blanks.every((k) => { const v = (l as unknown as Record<string, unknown>)[k]; return v == null || v === "" || v === "Unknown" || v === "(none)" || v === "(blank)"; });
    const sliceFilters: FilterState = { ...filters, ...(cleanWhere as Partial<FilterState>) };
    const range = extra?.range ?? resolveRange(filters.preset, filters.from, filters.to);

    const slice = narrow(applyFilters(cache.leads, sliceFilters, range), extra).filter(isBlank);
    // "Overall" uses the same date window as the slice (e.g. the PM week or period row).
    const total = applyFilters(cache.leads, { ...filters, dateDimension: sliceFilters.dateDimension }, range);
    const subset = slice.filter(m.subset);
    const denom = m.denominator ? slice.filter(m.denominator) : null;

    // Previous comparable window: user's compare mode, else the immediately preceding period.
    const prevRange = filters.compare && filters.compare !== "none" ? comparisonRange(filters.compare, range) : previousWindow(range);
    const prev = prevRange ? narrow(applyFilters(cache.leads, sliceFilters, prevRange), extra).filter(isBlank) : null;

    const sk = computeKpis(slice);
    const tk = computeKpis(total);
    const pk = prev ? computeKpis(prev) : null;

    const lead = (l: Lead) => ({
      id: l.id, fullName: l.fullName, createdAt: l.createdAt, studio: l.studio, stageGroup: l.stageGroup, stageName: l.stageName,
      sourceName: l.sourceName, associate: l.associate, converted: l.converted, tried: l.tried, visits: l.visits ?? 0,
      purchases: l.purchases ?? 0, ltv: l.ltv ?? 0, followUpCount: l.followUpCount,
    });

    const weekly = groupBy(subset.filter((l) => l.createdAt), (l) => weekStart(l.createdAt!))
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((g) => ({ key: g.key, leads: g.leads, converted: g.converted }));

    return NextResponse.json({
      metric: { key: metric, label: m.label, formula: m.formula, kind: m.kind, denominatorLabel: m.denominatorLabel ?? null },
      range, prevRange,
      value: metricValue(metric, sk, subset.length),
      totalValue: metricValue(metric, tk, total.filter(m.subset).length),
      prevValue: pk ? metricValue(metric, pk, prev!.filter(m.subset).length) : null,
      counts: { slice: slice.length, subset: subset.length, denominator: denom?.length ?? null, total: total.length, prevSlice: prev?.length ?? null },
      kpis: { slice: sk, total: tk, prev: pk },
      breakdown: {
        stageGroup: brk(subset, (l) => l.stageGroup),
        studio: brk(subset, (l) => l.studio),
        sourceName: brk(subset, (l) => l.sourceName),
        associate: brk(subset, (l) => l.associate),
        utmCampaign: brk(subset, (l) => l.utmCampaign || "(none)"),
        week: weekly,
      },
      leads: [...subset].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")).slice(0, 300).map(lead),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

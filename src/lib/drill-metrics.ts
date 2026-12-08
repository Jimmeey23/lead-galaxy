import type { Lead } from "./types";

/**
 * Cell-level drill definitions. A metric says which leads sit "behind" a number
 * (the subset) and how the number is formed (numerator / denominator).
 * Client-safe: used by the /api/drill route and by hover tooltips.
 */
export type DrillMetric = {
  label: string;
  /** Leads behind the number. */
  subset: (l: Lead) => boolean;
  /** Plain-language formula. */
  formula: string;
  /** Denominator population, when the metric is a rate/average. */
  denominator?: (l: Lead) => boolean;
  denominatorLabel?: string;
  kind: "count" | "rate" | "money" | "avgMoney" | "days" | "average";
};

const all = () => true;

export const DRILL_METRICS: Record<string, DrillMetric> = {
  leads: { label: "Leads", subset: all, formula: "Count of distinct website leads (Momence truth) in this slice", kind: "count" },
  converted: { label: "Converted", subset: (l) => l.converted, formula: "Leads with an eligible paid membership sale on/after lead date (Sales truth)", kind: "count" },
  conversionRate: { label: "Conversion rate", subset: (l) => l.converted, denominator: all, denominatorLabel: "leads", formula: "Converted ÷ Leads", kind: "rate" },
  won: { label: "Membership Sold (stage)", subset: (l) => l.won, formula: "Leads whose Momence stage is Membership Sold", kind: "count" },
  trials: { label: "Trials", subset: (l) => l.tried, formula: "Leads with a check-in on/after lead date (Check-ins truth)", kind: "count" },
  trialRate: { label: "Trial rate", subset: (l) => l.tried, denominator: all, denominatorLabel: "leads", formula: "Trials ÷ Leads", kind: "rate" },
  retained: { label: "Retained", subset: (l) => l.retained, formula: "Trial completers with a further visit after the trial", kind: "count" },
  retentionRate: { label: "Retention rate", subset: (l) => l.retained, denominator: (l) => l.tried, denominatorLabel: "trials", formula: "Retained ÷ Trials", kind: "rate" },
  purchases: { label: "Purchases", subset: (l) => (l.purchases ?? 0) > 0, formula: "Succeeded, non-voided sales since lead date; leads shown are those with ≥1 purchase", kind: "count" },
  ltv: { label: "Sales since lead", subset: (l) => (l.ltv ?? 0) > 0, formula: "Sum of succeeded sales on/after lead date; leads shown are those with sales", kind: "money" },
  avgLtv: { label: "Avg LTV / lead", subset: (l) => (l.ltv ?? 0) > 0, denominator: all, denominatorLabel: "leads", formula: "Total sales ÷ Leads", kind: "avgMoney" },
  avgLtvPerConverted: { label: "Avg LTV / converted", subset: (l) => l.converted, denominator: (l) => l.converted, denominatorLabel: "converted", formula: "Sales of converted leads ÷ Converted", kind: "avgMoney" },
  visits: { label: "Visits", subset: (l) => (l.visits ?? 0) > 0, formula: "Checked-in visits (Check-ins truth); leads shown are those with ≥1 visit", kind: "count" },
  followUpCoverage: { label: "Follow-up coverage", subset: (l) => l.followUpCount > 0, denominator: all, denominatorLabel: "leads", formula: "Leads with ≥1 recorded follow-up ÷ Leads", kind: "rate" },
  avgFollowUps: { label: "Avg follow-ups", subset: (l) => l.followUpCount > 0, denominator: all, denominatorLabel: "leads", formula: "Recorded follow-ups ÷ Leads", kind: "average" },
  avgDaysToFirstFollowUp: { label: "Avg first follow-up delay", subset: (l) => l.daysToFirstFollowUp != null && l.daysToFirstFollowUp >= 0 && l.daysToFirstFollowUp <= 365, formula: "Mean days from lead to first follow-up (gaps > 1 year excluded)", kind: "days" },
  avgTimeToConversion: { label: "Avg time to conversion", subset: (l) => l.converted && l.daysToConversion != null, formula: "Mean days from lead to converting sale", kind: "days" },
};

/** `stage:<group>` metrics for the studio × stage table. */
export function drillMetric(key: string): DrillMetric {
  if (key.startsWith("stage:")) {
    const g = key.slice(6);
    return { label: g, subset: (l) => l.stageGroup === g, denominator: () => true, denominatorLabel: "leads", formula: `Leads whose Momence stage maps to “${g}”`, kind: "count" };
  }
  if (key === "totalLeads") return DRILL_METRICS.leads;
  if (key === "totalLtv") return DRILL_METRICS.ltv;
  if (key === "avgLtvPerLead") return DRILL_METRICS.avgLtv;
  return DRILL_METRICS[key] ?? DRILL_METRICS.leads;
}

/**
 * Hover text for a cell: formula plus numerator/denominator and share of total,
 * from the row/total aggregates the table already has (no request).
 */
export function cellTip(metric: string, row: Record<string, unknown>, total?: Record<string, unknown> | null): string {
  const m = drillMetric(metric);
  const n = (k: string) => Number(row[k] ?? 0);
  const t = (k: string) => Number(total?.[k] ?? 0);
  const leads = n("leads") || n("totalLeads");
  const lines = [`${m.label}: ${m.formula}`];
  const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "—");
  switch (metric) {
    case "conversionRate": lines.push(`${n("converted")} converted ÷ ${leads} leads`); break;
    case "trialRate": lines.push(`${n("trials")} trials ÷ ${leads} leads`); break;
    case "retentionRate": lines.push(`${n("retained")} retained ÷ ${n("trials")} trials`); break;
    case "followUpCoverage": lines.push(`≈${Math.round((n("followUpCoverage") / 100) * leads)} of ${leads} leads`); break;
    case "avgLtv": case "avgLtvPerLead": lines.push(`₹${Math.round(n("ltv") || n("totalLtv")).toLocaleString("en-IN")} ÷ ${leads} leads`); break;
    case "avgLtvPerConverted": lines.push(`÷ ${n("converted")} converted`); break;
  }
  if (total && total !== row && m.kind !== "rate" && m.kind !== "days" && m.kind !== "avgMoney" && m.kind !== "average") {
    const key = metric.startsWith("stage:") ? null : metric;
    const v = key ? n(key) : NaN;
    const tv = key ? t(key) : NaN;
    if (Number.isFinite(v) && tv) lines.push(`${pct(v, tv)} of total (${tv.toLocaleString("en-IN")})`);
  }
  if (total && total !== row && (m.kind === "rate" || m.kind === "avgMoney")) {
    const tv = t(metric);
    if (Number.isFinite(tv)) lines.push(`Overall: ${m.kind === "rate" ? tv.toFixed(1) + "%" : "₹" + Math.round(tv).toLocaleString("en-IN")}`);
  }
  lines.push("Click for leads, breakdown and comparison");
  return lines.join("\n");
}

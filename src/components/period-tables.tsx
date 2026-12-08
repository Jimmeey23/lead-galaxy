"use client";

import { useState } from "react";
import { sumKpis, type Kpis, type PeriodMetrics } from "@/lib/metrics";
import { days, fmtDate, inr, num, pctStr } from "@/lib/format";
import { Card } from "./ui";
import { DrillCell } from "./drill";
import { cellTip } from "@/lib/drill-metrics";

const metrics: { key: keyof Kpis; label: string; kind: "count" | "rate" | "money" | "days" | "average" }[] = [
  { key: "totalLeads", label: "Leads", kind: "count" },
  { key: "won", label: "Won", kind: "count" },
  { key: "trials", label: "Trials completed", kind: "count" },
  { key: "trialRate", label: "Trial rate", kind: "rate" },
  { key: "converted", label: "Eligible conversions", kind: "count" },
  { key: "conversionRate", label: "Conversion rate", kind: "rate" },
  { key: "purchases", label: "Purchases", kind: "count" },
  { key: "totalLtv", label: "Total LTV", kind: "money" },
  { key: "avgLtvPerLead", label: "Avg LTV / lead", kind: "money" },
  { key: "avgLtvPerConverted", label: "Avg LTV / converted", kind: "money" },
  { key: "visits", label: "Visits", kind: "count" },
  { key: "retained", label: "Retained", kind: "count" },
  { key: "retentionRate", label: "Retention rate", kind: "rate" },
  { key: "avgTimeToConversion", label: "Avg time to conversion", kind: "days" },
  { key: "followUpCoverage", label: "Follow-up coverage", kind: "rate" },
  { key: "avgFollowUps", label: "Avg follow-ups", kind: "average" },
  { key: "avgDaysToFirstFollowUp", label: "Avg first follow-up delay", kind: "days" },
];

const fmtMetric = (kind: (typeof metrics)[number]["kind"], value: number | null) =>
  kind === "money" ? inr(value) : kind === "rate" ? pctStr(value) : kind === "days" ? days(value) : num(value, kind === "average" ? 1 : 0);

function PeriodTable({ rows, weekly }: { rows: PeriodMetrics[]; weekly: boolean }) {
  const [changes, setChanges] = useState(true);
  const total = sumKpis(rows.map((r) => r.kpis));
  const periodEnd = (start: string) => {
    const d = new Date(start + "T00:00:00Z");
    if (weekly) d.setUTCDate(d.getUTCDate() + 6); else d.setUTCMonth(d.getUTCMonth() + 1, 0);
    return d.toISOString().slice(0, 10);
  };
  const label = (date: string) => weekly ? `Week of ${fmtDate(date)}` : new Date(date + "T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
  const spec = (date: string | null, metric: string) => ({
    title: date ? label(date) : `All ${weekly ? "weeks" : "months"}`,
    where: { dateDimension: "createdAt" as const },
    extra: date ? { range: { from: date, to: periodEnd(date) } } : rows.length ? { range: { from: rows[0].date, to: periodEnd(rows[rows.length - 1].date) } } : undefined,
    metric,
  });
  return <Card title={weekly ? "Week-on-week metrics" : "Month-on-month metrics"} subtitle={weekly ? "Monday–Sunday weeks · all active filters apply" : "Calendar months · all active filters apply"}>
    <p className="text-muted mb-3 text-xs">Grouped by lead creation date. Outcomes and lifetime values reflect the latest synced data for each cohort, rather than activity occurring in that period. Boundary periods may be partial; leads without a creation date are excluded.</p>
    <label className="mb-3 flex items-center gap-2 text-xs"><input type="checkbox" checked={changes} onChange={(event) => setChanges(event.target.checked)} />Show change from previous calendar {weekly ? "week" : "month"}</label>
    {rows.length === 0 ? <p className="text-muted py-6 text-sm">No dated leads match the current filters.</p> : <div className="max-h-[540px] overflow-auto rounded-xl border" tabIndex={0} role="region" aria-label={weekly ? "Week-on-week metrics table" : "Month-on-month metrics table"}>
      <table className="w-full whitespace-nowrap text-xs">
        <thead className="sticky top-0 z-20 bg-[var(--surface)]"><tr><th scope="col" className="sticky left-0 z-30 bg-[var(--surface)] p-3 text-left">{weekly ? "Week starting" : "Month"}</th>{metrics.map((metric) => <th scope="col" key={metric.key} className="p-3 text-right">{metric.label}</th>)}</tr></thead>
        <tbody>{[...rows].reverse().map((row, index) => {
          const previous = rows[rows.length - index - 2];
          return <tr key={row.date} className="border-t"><th scope="row" className="sticky left-0 z-10 bg-[var(--surface)] p-3 text-left font-medium"><DrillCell className="text-left" spec={spec(row.date, "totalLeads")} tip="Click for this period's leads, breakdown and comparison">{weekly ? fmtDate(row.date) : label(row.date)}</DrillCell></th>{metrics.map((metric) => {
            const value = row.kpis[metric.key];
            const prior = previous?.kpis[metric.key];
            const formatted = metric.kind === "money" ? inr(value) : metric.kind === "rate" ? pctStr(value) : metric.kind === "days" ? days(value) : num(value, metric.kind === "average" ? 1 : 0);
            let change = "—";
            if (value != null && prior != null) {
              const difference = value - prior;
              if (metric.kind === "rate") change = `${difference > 0 ? "+" : ""}${num(difference, 1)} pp`;
              else if (prior !== 0) change = `${difference > 0 ? "+" : ""}${pctStr(difference / Math.abs(prior) * 100)}`;
              else change = value === 0 ? "0.0%" : "New";
            }
            return <td key={metric.key} className="num p-3 text-right"><DrillCell spec={spec(row.date, metric.key)} tip={cellTip(metric.key, row.kpis, total)}>{formatted}</DrillCell>{changes && <span className="text-muted mt-1 block text-[10px]">{change}</span>}</td>;
          })}</tr>;
        })}</tbody>
        <tfoot><tr className="sticky bottom-0 z-20 border-t-2 font-semibold" style={{ background: "var(--surface-2)" }}><th scope="row" className="sticky left-0 z-30 p-3 text-left" style={{ background: "var(--surface-2)" }}>Total · {rows.length} {weekly ? "weeks" : "months"}</th>{metrics.map((metric) => <td key={metric.key} className="num p-3 text-right"><DrillCell spec={spec(null, metric.key)} tip={cellTip(metric.key, total)}>{fmtMetric(metric.kind, total[metric.key])}</DrillCell></td>)}</tr></tfoot>
      </table>
    </div>}
    {changes && <p className="text-muted mt-2 text-[11px]">Rates show percentage-point changes (pp); other metrics show percentage changes. New means the prior value was zero. — means no comparison is available.</p>}
  </Card>;
}

export function PeriodTables({ periods }: { periods: { month: PeriodMetrics[]; week: PeriodMetrics[] } }) {
  return <div className="space-y-4"><PeriodTable rows={periods.month} weekly={false} /><PeriodTable rows={periods.week} weekly /></div>;
}

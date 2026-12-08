"use client";

import React, { createContext, useContext, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Table2 } from "lucide-react";
import { usePost, useApp } from "@/lib/store";
import { cx, days, fmtDate, inr, inrCompact, num, pctStr } from "@/lib/format";
import type { FilterState } from "@/lib/types";
import type { DrillExtra } from "@/app/api/drill/route";
import type { Kpis } from "@/lib/metrics";
import { Button, Chip, Drawer, EmptyState, Skeleton, StatBar } from "./ui";

export type DrillSpec = {
  /** Row context, e.g. "Indiranagar" or "Nov 2026". */
  title: string;
  where?: Partial<FilterState>;
  extra?: DrillExtra;
  /** Column metric key (see lib/drill-metrics). */
  metric?: string;
};

type Ctx = { open: (s: DrillSpec) => void; toExplorer: (where: Partial<FilterState>) => void };
const DrillCtx = createContext<Ctx | null>(null);

export function useDrill() {
  return useContext(DrillCtx);
}

export function DrillProvider({ children, toExplorer }: { children: React.ReactNode; toExplorer: (where: Partial<FilterState>) => void }) {
  const [spec, setSpec] = useState<DrillSpec | null>(null);
  const ctx = useMemo(() => ({ open: setSpec, toExplorer }), [toExplorer]);
  return (
    <DrillCtx.Provider value={ctx}>
      {/* Rendered before children so a lead drawer opened from the panel stacks above it. */}
      {spec && <DrillPanel spec={spec} onClose={() => setSpec(null)} toExplorer={toExplorer} />}
      {children}
    </DrillCtx.Provider>
  );
}

/** Wrap any table value: click → drill panel, hover → tooltip. */
export function DrillCell({ spec, tip, children, className }: { spec: DrillSpec; tip?: string; children: React.ReactNode; className?: string }) {
  const d = useDrill();
  if (!d) return <>{children}</>;
  return (
    <button
      type="button"
      title={tip ?? "Click for leads, breakdown and comparison"}
      className={cx("num cursor-pointer rounded decoration-dotted underline-offset-2 hover:underline hover:text-[var(--accent)]", className)}
      onClick={(e) => { e.stopPropagation(); d.open(spec); }}
    >
      {children}
    </button>
  );
}

type DrillResponse = {
  metric: { key: string; label: string; formula: string; kind: string; denominatorLabel: string | null };
  range: { from: string | null; to: string | null };
  prevRange: { from: string | null; to: string | null } | null;
  value: number | null; totalValue: number | null; prevValue: number | null;
  counts: { slice: number; subset: number; denominator: number | null; total: number; prevSlice: number | null };
  kpis: { slice: Kpis; total: Kpis; prev: Kpis | null };
  breakdown: Record<"stageGroup" | "studio" | "sourceName" | "associate" | "utmCampaign", { key: string; leads: number; converted: number; conversionRate: number; ltv: number }[]> & { week: { key: string; leads: number; converted: number }[] };
  leads: { id: string; fullName: string; createdAt: string | null; studio: string; stageGroup: string; stageName: string; sourceName: string; associate: string; converted: boolean; tried: boolean; visits: number; purchases: number; ltv: number; followUpCount: number }[];
};

const fmtVal = (kind: string, v: number | null) =>
  v == null ? "—" : kind === "rate" ? pctStr(v) : kind === "money" || kind === "avgMoney" ? inr(v) : kind === "days" ? days(v) : num(v, kind === "average" ? 2 : 0);

function Delta({ cur, prev, kind }: { cur: number | null; prev: number | null; kind: string }) {
  if (cur == null || prev == null) return <span className="text-faint">—</span>;
  const diff = cur - prev;
  const txt = kind === "rate" ? `${diff >= 0 ? "+" : ""}${num(diff, 1)} pp` : prev ? `${diff >= 0 ? "+" : ""}${pctStr((diff / Math.abs(prev)) * 100)}` : cur ? "New" : "0";
  const good = kind === "days" ? diff < 0 : diff > 0;
  return <span className="inline-flex items-center gap-0.5" style={{ color: diff === 0 ? undefined : good ? "var(--positive)" : "var(--critical)" }}>{diff > 0 ? <ArrowUpRight size={12} /> : diff < 0 ? <ArrowDownRight size={12} /> : null}{txt}</span>;
}

const BREAKS: [keyof DrillResponse["breakdown"], string, keyof FilterState | null][] = [
  ["stageGroup", "Stage", "stageGroup"], ["studio", "Studio", "studio"], ["sourceName", "Source", "sourceName"], ["associate", "Associate", "associate"], ["utmCampaign", "Campaign", "utmCampaign"],
];

function DrillPanel({ spec, onClose, toExplorer }: { spec: DrillSpec; onClose: () => void; toExplorer: (w: Partial<FilterState>) => void }) {
  const { filters, refreshKey } = useApp();
  const d = useDrill();
  const body = useMemo(() => ({ filters, where: spec.where ?? {}, extra: spec.extra, metric: spec.metric ?? "leads" }), [filters, spec]);
  const { data, loading, error } = usePost<DrillResponse>("/api/drill", body, [refreshKey]);
  const [tab, setTab] = useState<keyof DrillResponse["breakdown"]>("stageGroup");
  const m = data?.metric;
  const subWhere = (field: keyof FilterState, key: string): DrillSpec => ({ ...spec, title: `${spec.title} › ${key}`, where: { ...(spec.where ?? {}), [field]: [key] } });
  const canExplore = !spec.extra || (!spec.extra.adKey && !spec.extra.adTagged && !spec.extra.utmContent && !spec.extra.utmTerm && !spec.extra.ids && spec.extra.followUpCount == null);

  return (
    <Drawer
      open
      onClose={onClose}
      width={720}
      title={<>{spec.title}{m ? <span className="text-muted font-normal"> · {m.label}</span> : null}</>}
      subtitle={data ? `${data.range.from ?? "start"} → ${data.range.to ?? "today"} · all active filters apply` : "Loading…"}
      footer={canExplore && <Button variant="outline" size="sm" onClick={() => { onClose(); toExplorer(spec.where ?? {}); }}><Table2 size={13} /> Open slice in Lead Explorer</Button>}
    >
      {error && <EmptyState title="Could not load drilldown" description={error} />}
      {loading && !data && <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>}
      {data && m && (
        <div className="space-y-5 text-[12.5px]">
          {/* Explain the number */}
          <section className="rounded-xl border p-3.5">
            <p className="text-faint text-[10.5px] uppercase">How this number is built</p>
            <p className="num mt-1 text-[22px] font-semibold">{fmtVal(m.kind, data.value)}</p>
            <p className="text-muted mt-1">{m.formula}</p>
            <p className="mt-1.5">
              {m.kind === "rate" && data.counts.denominator != null
                ? <>{num(data.counts.subset)} {m.label.toLowerCase().replace(" rate", "")} ÷ {num(data.counts.denominator)} {m.denominatorLabel}</>
                : <>{num(data.counts.subset)} lead{data.counts.subset === 1 ? "" : "s"} behind this number · slice has {num(data.counts.slice)} leads</>}
            </p>
          </section>

          {/* Compare */}
          <section className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border p-3"><p className="text-faint text-[10.5px] uppercase">This slice</p><p className="num text-[15px] font-semibold">{fmtVal(m.kind, data.value)}</p></div>
            <div className="rounded-xl border p-3"><p className="text-faint text-[10.5px] uppercase">Overall (all filters)</p><p className="num text-[15px] font-semibold">{fmtVal(m.kind, data.totalValue)}</p>
              <p className="text-muted text-[11px]">{["count", "money"].includes(m.kind) && data.totalValue ? `${pctStr(((data.value ?? 0) / data.totalValue) * 100)} share` : data.totalValue != null && data.value != null ? <Delta cur={data.value} prev={data.totalValue} kind={m.kind} /> : null}</p></div>
            <div className="rounded-xl border p-3"><p className="text-faint text-[10.5px] uppercase">Previous period</p><p className="num text-[15px] font-semibold">{fmtVal(m.kind, data.prevValue)}</p>
              <p className="text-muted text-[11px]"><Delta cur={data.value} prev={data.prevValue} kind={m.kind} />{data.prevRange ? ` · ${data.prevRange.from} → ${data.prevRange.to}` : " · needs a bounded date range"}</p></div>
          </section>

          {/* Slice KPIs */}
          <section className="grid grid-cols-4 gap-2">
            {([
              ["Leads", num(data.kpis.slice.totalLeads), "leads"], ["Converted", `${num(data.kpis.slice.converted)} · ${pctStr(data.kpis.slice.conversionRate)}`, "converted"],
              ["Trials", `${num(data.kpis.slice.trials)} · ${pctStr(data.kpis.slice.trialRate)}`, "trials"], ["Sales since lead", inrCompact(data.kpis.slice.totalLtv), "ltv"],
            ] as const).map(([l, v, k]) => (
              <button key={l} className="rounded-xl border p-2.5 text-left hover:bg-[var(--surface-2)]" onClick={() => d?.open({ ...spec, metric: k })}>
                <p className="text-faint text-[10px] uppercase">{l}</p><p className="num font-semibold">{v}</p>
              </button>
            ))}
          </section>

          {/* Breakdown */}
          <section>
            <div className="mb-2 flex flex-wrap gap-1">
              {[...BREAKS.map(([k, l]) => [k, l] as const), ["week", "Weekly"] as const].map(([k, l]) => (
                <button key={k} onClick={() => setTab(k)} className={cx("rounded-full border px-2.5 py-0.5 text-[11.5px]", tab === k && "font-semibold")} style={tab === k ? { background: "var(--accent-soft)", color: "var(--accent)" } : undefined}>{l}</button>
              ))}
            </div>
            {tab === "week" ? (
              <div className="space-y-1.5">
                {data.breakdown.week.map((w) => <div key={w.key} className="flex items-center gap-2"><span className="num w-24 shrink-0">{fmtDate(w.key)}</span><div className="flex-1"><StatBar value={w.leads} max={Math.max(1, ...data.breakdown.week.map((x) => x.leads))} /></div><span className="num w-20 text-right">{num(w.leads)}</span></div>)}
                {!data.breakdown.week.length && <p className="text-faint">No dated leads.</p>}
              </div>
            ) : (() => {
              const rows = data.breakdown[tab] as DrillResponse["breakdown"]["studio"];
              const field = BREAKS.find(([k]) => k === tab)?.[2];
              const max = Math.max(1, ...rows.map((r) => r.leads));
              return (
                <table className="w-full">
                  <thead><tr className="text-faint text-[10.5px] uppercase"><th className="py-1 text-left">{tab}</th><th className="py-1 text-right">Leads</th><th className="py-1 text-right">Converted</th><th className="py-1 text-right">Conv. %</th><th className="py-1 text-right">Sales</th></tr></thead>
                  <tbody>{rows.map((r) => (
                    <tr key={r.key} className="cursor-pointer border-t hover:bg-[var(--surface-2)]" title="Drill into this sub-slice" onClick={() => field && d?.open(subWhere(field, r.key))}>
                      <td className="py-1.5 pr-2"><div className="max-w-[260px] truncate">{r.key}</div><StatBar value={r.leads} max={max} /></td>
                      <td className="num py-1.5 text-right">{num(r.leads)}</td><td className="num py-1.5 text-right">{num(r.converted)}</td><td className="num py-1.5 text-right">{pctStr(r.conversionRate)}</td><td className="num py-1.5 text-right">{inrCompact(r.ltv)}</td>
                    </tr>))}</tbody>
                  <tfoot><tr className="border-t-2 font-semibold"><td className="py-1.5">Total (top {rows.length})</td><td className="num py-1.5 text-right">{num(rows.reduce((n, r) => n + r.leads, 0))}</td><td className="num py-1.5 text-right">{num(rows.reduce((n, r) => n + r.converted, 0))}</td><td /><td className="num py-1.5 text-right">{inrCompact(rows.reduce((n, r) => n + r.ltv, 0))}</td></tr></tfoot>
                </table>
              );
            })()}
          </section>

          {/* Leads */}
          <section>
            <p className="text-faint mb-1.5 text-[10.5px] uppercase">Leads behind this number ({num(data.counts.subset)}{data.counts.subset > data.leads.length ? `, newest ${data.leads.length} shown` : ""})</p>
            <div className="max-h-[360px] overflow-auto rounded-xl border">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0" style={{ background: "var(--surface-2)" }}><tr className="text-faint text-[10.5px] uppercase">{["Lead", "Created", "Studio", "Stage", "Trial", "Conv.", "Visits", "Sales"].map((h) => <th key={h} className="px-2 py-1.5 text-left">{h}</th>)}</tr></thead>
                <tbody>{data.leads.map((l) => (
                  <tr key={l.id} className="cursor-pointer border-t hover:bg-[var(--surface-2)]" onClick={() => window.dispatchEvent(new CustomEvent("openLeadId", { detail: l.id }))}>
                    <td className="px-2 py-1.5"><div className="font-medium">{l.fullName || l.id}</div><div className="text-faint text-[10.5px]">{l.sourceName} · {l.associate}</div></td>
                    <td className="num px-2 py-1.5">{fmtDate(l.createdAt)}</td><td className="px-2 py-1.5">{l.studio}</td><td className="px-2 py-1.5">{l.stageGroup}</td>
                    <td className="px-2 py-1.5">{l.tried ? "✓" : ""}</td><td className="px-2 py-1.5">{l.converted ? <Chip tone="positive">✓</Chip> : ""}</td>
                    <td className="num px-2 py-1.5">{num(l.visits)}</td><td className="num px-2 py-1.5">{inr(l.ltv)}</td>
                  </tr>))}</tbody>
                <tfoot><tr className="sticky bottom-0 border-t-2 font-semibold" style={{ background: "var(--surface-2)" }}><td className="px-2 py-1.5" colSpan={4}>Total · {num(data.counts.subset)} leads{data.counts.subset > data.leads.length ? ` (sums of ${data.leads.length} shown)` : ""}</td><td className="px-2 py-1.5">{num(data.leads.filter((l) => l.tried).length)}</td><td className="px-2 py-1.5">{num(data.leads.filter((l) => l.converted).length)}</td><td className="num px-2 py-1.5">{num(data.leads.reduce((n, l) => n + l.visits, 0))}</td><td className="num px-2 py-1.5">{inr(data.leads.reduce((n, l) => n + l.ltv, 0))}</td></tr></tfoot>
              </table>
              {!data.leads.length && <EmptyState title="No leads behind this number" />}
            </div>
          </section>
        </div>
      )}
    </Drawer>
  );
}

/** Signature of the page-level drill function passed to modules. */
export type DrillFn = (p: Partial<FilterState>, ctx?: { metric?: string; title?: string; extra?: DrillExtra }) => void;

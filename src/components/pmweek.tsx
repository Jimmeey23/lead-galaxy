"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleSlash, Download } from "lucide-react";
import { Card, Chip, EmptyState, Select, Skeleton } from "./ui";
import { DrillCell, type DrillSpec } from "./drill";
import { CreativeThumb, useCreatives } from "./creative";
import { useApp } from "@/lib/store";
import { cx, fmtDate, inr, inrCompact, num, pctStr } from "@/lib/format";
import type { PmWeekReport, AdPerf, LocationRow, MissingRow, FunnelRow } from "@/lib/pmweek-report";
import type { PmWeek } from "@/lib/pmweek";

type Src = { configured?: boolean; connected?: boolean; errors?: string[] };
type Resp = PmWeekReport & {
  week: PmWeek; prevWeek: PmWeek; weeks: PmWeek[]; prevTotal: LocationRow;
  sources: { momence: Src & { syncedAt: string | null }; meta: Src & { ads: number }; google: Src & { ads: number }; backend: Src & { rows: number; columns: string[] } };
  error?: string;
};

const STAGES = ["New / Contacted", "Trial Scheduled", "Trial Completed", "Membership Sold", "Lost / Not Interested", "Unresponsive"];
const REASON_LABEL: Record<string, string> = {
  duplicate: "Duplicate submission", existing: "Already in Momence earlier", later: "Reached Momence after the week",
  otherSource: "Different source in Momence", notWebsiteScope: "Excluded from scope", syncError: "Sync error", incomplete: "Incomplete submission", notFound: "Never reached Momence",
};
const FOOT = "sticky bottom-0 z-10 border-t-2 font-semibold";
const th = "px-3 py-2 text-right whitespace-nowrap";
const td = "num px-3 py-2 text-right whitespace-nowrap";

function SourceChip({ label, s, extra }: { label: string; s: Src; extra?: string }) {
  const ok = (s.configured ?? s.connected) && !s.errors?.length;
  const off = !(s.configured ?? s.connected);
  return (
    <span title={s.errors?.join("\n") || (off ? `${label} not connected — add its env vars` : extra)}>
      <Chip tone={ok ? "positive" : off ? "neutral" : "warning"}>
        {ok ? <CheckCircle2 size={11} /> : off ? <CircleSlash size={11} /> : <AlertTriangle size={11} />} {label}{extra && ok ? ` · ${extra}` : off ? " · not connected" : s.errors?.length ? " · error" : ""}
      </Chip>
    </span>
  );
}

export function PmWeekModule() {
  const { refreshKey } = useApp();
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missingFilter, setMissingFilter] = useState<{ label: string; fn: (m: MissingRow) => boolean } | null>(null);
  const [adLevel, setAdLevel] = useState<"cards" | "ad" | "campaign">("cards");
  const [adPlat, setAdPlat] = useState<"All" | "Meta" | "Google">("All");

  useEffect(() => {
    let cancelled = false;
    fetch(new URL(`/api/pmweek?offset=${offset}`, window.location.origin).href)
      .then((r) => r.json())
      .then((j: Resp) => { if (cancelled) return; if (j.error) setError(j.error); else { setData(j); setError(null); } })
      .catch((e) => !cancelled && setError(String(e)));
    return () => { cancelled = true; };
  }, [offset, refreshKey]);

  const loading = !data || data.week.offset !== offset;
  if (error) return <Card><EmptyState title="Could not load PM week" description={error} /></Card>;
  if (!data) return <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-32 w-full" />)}</div>;

  const range = { from: data.week.from, to: data.week.to };
  const spec = (title: string, metric: string, studio?: string | null, ids?: string[]): DrillSpec => ({
    title: `${title} · PM week ${data.week.label}`,
    where: { dateDimension: "createdAt", ...(studio ? { studio: [studio] } : {}) },
    extra: ids ? { ids, range } : { range },
    metric,
  });
  const showMissing = (label: string, fn: (m: MissingRow) => boolean) => {
    setMissingFilter({ label, fn });
    document.getElementById("pm-missing")?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className={cx("space-y-4", loading && "opacity-60")}>
      <div className="card flex flex-wrap items-center gap-2 p-3">
        <span className="text-[12.5px] font-semibold">PM week (Wed → Tue, IST)</span>
        <Select className="w-[240px]" value={String(offset)} onChange={(v) => { setOffset(Number(v)); setMissingFilter(null); }}
          options={data.weeks.map((w) => ({ value: String(w.offset), label: `${w.label}${w.offset === 0 ? " (last completed)" : ""}` }))} />
        <span className="text-faint text-[11px]">Website leads only · Momence created date · previous week {data.prevWeek.label}</span>
        <div className="ml-auto flex flex-wrap gap-1.5">
          <SourceChip label="Momence" s={data.sources.momence} />
          <SourceChip label="Meta Ads" s={data.sources.meta} extra={`${data.sources.meta.ads} ads`} />
          <SourceChip label="Google Ads" s={data.sources.google} extra={`${data.sources.google.ads} ads`} />
          <SourceChip label="Website backend" s={data.sources.backend} extra={`${data.sources.backend.rows} submissions`} />
        </div>
        <ExportMenu offset={offset} />
      </div>

      <Funnel data={data} spec={spec} showMissing={showMissing} />

      <LocationTable data={data} spec={spec} showMissing={showMissing} />

      <Card
        title={`Ad performance · ${data.week.label}`}
        subtitle={`Meta delivery joined to Momence outcomes without relying on UTMs: lead channel from the website backend fbclid${data.sources.backend.configured ? "" : " (backend not connected — all website leads at studios with live Meta ads count as Meta)"}, campaign from campaign name ↔ studio, each lead then assigned wholly to one ad, weighted by that ad's share of Meta-reported leads on the lead's day. ≈ = modelled assignment. Conversions & sales from Sales data.`}
        actions={<div className="flex gap-1.5">
          <Select className="w-[110px]" value={adPlat} onChange={(v) => setAdPlat(v as "All" | "Meta" | "Google")} options={["All", "Meta", "Google"].map((v) => ({ value: v, label: v === "All" ? "All platforms" : v }))} />
          <Select className="w-[150px]" value={adLevel} onChange={(v) => setAdLevel(v as "cards" | "ad" | "campaign")} options={[{ value: "cards", label: "Ad cards" }, { value: "ad", label: "Table · by ad" }, { value: "campaign", label: "Table · by campaign" }]} />
        </div>}
        padded={false}
      >
        {adLevel === "cards"
          ? <AdCards rows={data.ads.filter((a) => adPlat === "All" || a.platform === adPlat)} spec={spec} showMissing={showMissing} />
          : <AdTable rows={(adLevel === "ad" ? data.ads : data.campaigns).filter((a) => adPlat === "All" || a.platform === adPlat)} level={adLevel} spec={spec} showMissing={showMissing} />}
        {data.unmatchedMomence.length > 0 && (
          <p className="text-muted border-t px-4 py-2 text-[11px]">
            Meta/Google-channel Momence leads at locations with no live ads that week:{" "}
            {data.unmatchedMomence.slice(0, 8).map((u) => (
              <DrillCell key={u.platform + u.key} spec={spec(`${u.platform} · ${u.key}`, "leads", null, u.ids)} tip="No campaign for this location delivered that week, so these leads can't be allocated to an ad.">{u.platform} “{u.key}” ({u.leads})</DrillCell>
            )).reduce<React.ReactNode[]>((a, n, i) => (i ? [...a, " · ", n] : [n]), [])}
          </p>
        )}
      </Card>

      <MissingTable id="pm-missing" rows={missingFilter ? data.missing.filter(missingFilter.fn) : data.missing} counts={data.reasonCounts} filterLabel={missingFilter?.label ?? null}
        onClear={() => setMissingFilter(null)} onReason={(k) => showMissing(REASON_LABEL[k] ?? k, (m) => m.reasonKey === k)} backend={data.sources.backend} />
    </div>
  );
}

function LocationTable({ data, spec, showMissing }: { data: Resp; spec: (t: string, m: string, s?: string | null, ids?: string[]) => DrillSpec; showMissing: (l: string, fn: (m: MissingRow) => boolean) => void }) {
  const p = data.prevTotal;
  const row = (r: LocationRow, total = false) => {
    const studio = total ? null : r.studio;
    const name = total ? "All locations" : r.studio;
    const tip = (label: string, v: number, extra = "") => `${label}: ${num(v)}${r.leads && label !== "Leads" ? ` · ${pctStr((v / r.leads) * 100)} of leads` : ""}${extra}\nClick for leads, breakdown and comparison`;
    return (
      <tr key={r.studio} className={total ? FOOT : "border-t hover:bg-[var(--surface-2)]"} style={total ? { background: "var(--surface-2)" } : undefined}>
        <td className="px-3 py-2 text-left"><DrillCell className="text-left" spec={spec(name, "leads", studio)} tip={tip("Leads", r.leads)}>{total ? "Total" : r.studio}</DrillCell></td>
        <td className={td + " font-semibold"}><DrillCell spec={spec(name, "leads", studio)} tip={tip("Leads", r.leads, total ? ` · previous week ${num(p.leads)}` : "")}>{num(r.leads)}</DrillCell></td>
        {STAGES.map((s) => <td key={s} className={td}><DrillCell spec={spec(name, `stage:${s}`, studio)} tip={tip(s, r.stages[s] ?? 0)}>{num(r.stages[s] ?? 0)}</DrillCell></td>)}
        <td className={td}><DrillCell spec={spec(name, "trials", studio)} tip={tip("Trials (check-in after lead)", r.trials)}>{num(r.trials)}</DrillCell></td>
        <td className={td} style={{ color: "var(--positive)" }}><DrillCell spec={spec(name, "converted", studio)} tip={tip("Converted (Sales truth)", r.converted)}>{num(r.converted)}</DrillCell><span className="text-faint block text-[10px]">{pctStr(r.conversionRate)}</span></td>
        <td className={td + " border-l"}><DrillCell spec={spec(`${name} · Meta channel`, "leads", null, chIds(data, "Meta", total ? null : r.studio))} tip={`Momence leads attributed to Meta (backend click ID, else studio with live ads): ${num(r.momenceMeta)}. Click for exactly these leads.`}>{num(r.momenceMeta)}</DrillCell></td>
        <td className={td} title={`Meta-reported leads for campaigns attributed to ${name} by campaign name · spend ${inr(r.metaSpend)}`}>{num(r.metaLeads)}<span className="text-faint block text-[10px]">{inrCompact(r.metaSpend)}</span></td>
        <td className={td}><DrillCell spec={spec(`${name} · Google channel`, "leads", null, chIds(data, "Google", total ? null : r.studio))} tip={`Momence leads attributed to Google (backend click ID, else studio with live ads): ${num(r.momenceGoogle)}. Click for exactly these leads.`}>{num(r.momenceGoogle)}</DrillCell></td>
        <td className={td} title={`Google-reported conversions for campaigns attributed to ${name} · spend ${inr(r.googleSpend)}`}>{num(r.googleLeads)}<span className="text-faint block text-[10px]">{inrCompact(r.googleSpend)}</span></td>
        <td className={td + " border-l"} title="Website backend submissions in the week (every form fill, before de-duplication)">{num(r.submissions)}</td>
        <td className={td} title="Momence leads of this week that have a matching website submission (one per person)">{num(r.matched)}</td>
        <td className={td}><DrillCell spec={spec(name + " · in Momence, no website submission", "leads", null, total ? (data.reconciliation?.momenceOnlyIds ?? []) : (data.reconciliation?.momenceOnlyByStudio[r.studio] ?? []))} tip="Momence website leads with no matching backend submission (other form, manual entry, or phone/email changed). Click for leads.">{num(r.momenceOnly)}</DrillCell></td>
        <td className={td}>
          <button className="num hover:underline" style={{ color: r.missing ? "var(--warning)" : undefined }} title="Submissions not counted as a Momence lead this week — click to see each with its reason"
            onClick={() => showMissing(name, (m) => total || m.location === r.studio)}>{num(r.missing)}</button>
        </td>
      </tr>
    );
  };
  return (
    <Card title={`Leads by location · ${data.week.label}`} subtitle={`Momence (source of truth) stages, trials and conversions; Meta/Google platform leads by campaign-name location; website backend submissions. Previous week: ${num(p.leads)} leads, ${num(p.trials)} trials, ${num(p.converted)} converted.`} padded={false}>
      <div className="overflow-auto">
        <table className="w-full text-[12.5px]">
          <thead style={{ background: "var(--surface-2)" }}>
            <tr className="text-faint text-[10px] uppercase"><th className="px-3 py-1" /><th colSpan={9} className="px-3 py-1 text-center">Momence</th><th colSpan={2} className="border-l px-3 py-1 text-center">Meta</th><th colSpan={2} className="px-3 py-1 text-center">Google</th><th colSpan={4} className="border-l px-3 py-1 text-center">Website backend</th></tr>
            <tr className="text-faint text-[10.5px] uppercase">
              <th className="px-3 py-2 text-left">Location</th><th className={th}>Leads</th>{STAGES.map((s) => <th key={s} className={th}>{s}</th>)}<th className={th}>Trials</th><th className={th}>Converted</th>
              <th className={th + " border-l"}>In Momence</th><th className={th}>Platform leads</th><th className={th}>In Momence</th><th className={th}>Platform conv.</th>
              <th className={th + " border-l"}>Submissions</th><th className={th}>Matched</th><th className={th}>Momence only</th><th className={th}>Not in Momence</th>
            </tr>
          </thead>
          <tbody>{data.locations.map((r) => row(r))}</tbody>
          <tfoot>{row(data.total, true)}</tfoot>
        </table>
        {!data.locations.length && <EmptyState title="No website leads this PM week" />}
      </div>
      {data.reconciliation && data.sources.backend.configured && <Reconcile r={data.reconciliation} counts={data.reasonCounts} />}
    </Card>
  );
}

const cnt = (v: number | null) => (v == null ? "—" : Number.isInteger(Math.round(v * 10) / 10) ? num(v) : num(v, 1));

const AD_COLS: { key: keyof AdPerf; label: string; fmt: (v: number | null) => string; tip: string; momence?: string }[] = [
  { key: "spend", label: "Spend", fmt: (v) => inr(v), tip: "Platform-reported spend in the week" },
  { key: "impressions", label: "Impr.", fmt: (v) => num(v), tip: "Impressions" },
  { key: "clicks", label: "Clicks", fmt: (v) => num(v), tip: "Link clicks (Meta) / clicks (Google)" },
  { key: "ctr", label: "CTR", fmt: (v) => pctStr(v), tip: "Clicks ÷ impressions" },
  { key: "cpc", label: "CPC", fmt: (v) => inr(v), tip: "Spend ÷ clicks" },
  { key: "platformLeads", label: "Platform leads", fmt: (v) => num(v), tip: "Meta: Lead events (pixel/form); Google: conversions" },
  { key: "cplPlatform", label: "CPL (platform)", fmt: (v) => (v == null ? "—" : inr(v)), tip: "Spend ÷ platform leads" },
  { key: "submissions", label: "Submissions", fmt: cnt, tip: "Website backend submissions: exact ad ID if present, else fbclid submissions assigned to one ad by daily Meta lead share" },
  { key: "momenceLeads", label: "Momence leads", fmt: cnt, tip: "Momence website leads attributed to this ad. Without an ad ID, each Meta lead (fbclid, or all studio leads until the backend is connected) is assigned to one of its studio campaign's ads, weighted by that day's Meta-reported lead share (≈ modelled)", momence: "leads" },
  { key: "costPerMomenceLead", label: "Cost / Momence lead", fmt: (v) => (v == null ? "—" : inr(v)), tip: "Spend ÷ Momence leads", momence: "leads" },
  { key: "trials", label: "Trials", fmt: cnt, tip: "Momence leads with a check-in after lead date", momence: "trials" },
  { key: "trialRate", label: "Trial %", fmt: (v) => pctStr(v), tip: "Trials ÷ Momence leads", momence: "trialRate" },
  { key: "converted", label: "Converted", fmt: cnt, tip: "Eligible paid sale on/after lead date (Sales truth)", momence: "converted" },
  { key: "conversionRate", label: "Conv. %", fmt: (v) => pctStr(v), tip: "Converted ÷ Momence leads", momence: "conversionRate" },
  { key: "costPerConversion", label: "Cost / conv.", fmt: (v) => (v == null ? "—" : inr(v)), tip: "Spend ÷ converted", momence: "converted" },
  { key: "sales", label: "Sales", fmt: (v) => inrCompact(v), tip: "Sales since lead date for these leads", momence: "ltv" },
  { key: "roas", label: "ROAS", fmt: (v) => (v == null ? "—" : `${num(v, 2)}×`), tip: "Sales ÷ spend", momence: "ltv" },
];

function aggregate(rows: AdPerf[]): AdPerf {
  const t = rows.reduce((a, r) => {
    for (const f of ["spend", "impressions", "clicks", "platformLeads", "platformConversions", "submissions", "momenceLeads", "trials", "converted", "sales", "missing"] as const) a[f] += r[f];
    a.momenceIds.push(...r.momenceIds);
    return a;
  }, { ...rows[0], platform: "Meta", adId: "", adName: "Total", adsetName: "", campaignId: "", campaignName: "Total", studio: "", spend: 0, impressions: 0, clicks: 0, platformLeads: 0, platformConversions: 0, submissions: 0, momenceLeads: 0, trials: 0, converted: 0, sales: 0, missing: 0, reasons: {}, momenceIds: [] as string[] } as AdPerf);
  const pc = (n: number, d: number) => (d ? (n / d) * 100 : 0);
  return { ...t, ctr: pc(t.clicks, t.impressions), cpc: t.clicks ? t.spend / t.clicks : 0, cplPlatform: t.platformLeads ? t.spend / t.platformLeads : null,
    costPerMomenceLead: t.momenceLeads ? t.spend / t.momenceLeads : null, costPerConversion: t.converted ? t.spend / t.converted : null,
    trialRate: pc(t.trials, t.momenceLeads), conversionRate: pc(t.converted, t.momenceLeads), roas: t.spend ? t.sales / t.spend : null };
}

const STAGE_COLOR: Record<string, string> = { "New / Contacted": "#94a3b8", "Trial Scheduled": "#60a5fa", "Trial Completed": "#6366f1", "Membership Sold": "#16a34a", "Lost / Not Interested": "#ef4444", "Unresponsive": "#f59e0b" };
const PLAT_COLOR: Record<string, string> = { Meta: "#1877f2", Google: "#ea4335", Other: "#6b7280", All: "#4f46e5" };
const TONE: Record<string, { bg: string; fg: string; label: string }> = {
  good: { bg: "rgba(22,163,74,.10)", fg: "#15803d", label: "Win" }, warn: { bg: "rgba(245,158,11,.12)", fg: "#a16207", label: "Watch" },
  bad: { bg: "rgba(239,68,68,.10)", fg: "#b91c1c", label: "Act" }, info: { bg: "rgba(99,102,241,.08)", fg: "#4338ca", label: "Note" },
};

function StageBar({ stages, total }: { stages: Record<string, number>; total: number }) {
  if (!total) return <div className="text-faint text-[11px]">No Momence leads</div>;
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full" style={{ background: "var(--surface-2)" }}>
        {STAGES.map((s) => (stages[s] ? <i key={s} title={`${s}: ${stages[s]}`} style={{ width: `${(stages[s] / total) * 100}%`, background: STAGE_COLOR[s] }} /> : null))}
      </div>
      <div className="text-faint mt-1 flex flex-wrap gap-x-2.5 text-[10.5px]">
        {STAGES.filter((s) => stages[s]).map((s) => <span key={s}><span style={{ color: STAGE_COLOR[s] }}>●</span> {s} {num(stages[s])}</span>)}
      </div>
    </div>
  );
}

function Funnel({ data, spec, showMissing }: { data: Resp; spec: (t: string, m: string, s?: string | null, ids?: string[]) => DrillSpec; showMissing: (l: string, fn: (m: MissingRow) => boolean) => void }) {
  const rows = (data.funnel ?? []).filter((f) => f.platform === "All" || f.submissions || f.platformLeads || f.momenceChannel);
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.map((f) => Math.max(f.platformLeads, f.submissions, f.momenceChannel)));
  const step = (label: string, v: number, color: string, tip: string, onClick?: () => void, sub?: string) => (
    <div className="py-1.5" title={tip}>
      <div className="flex items-baseline justify-between text-[11.5px]">
        <span className="text-muted">{label}</span>
        {onClick ? <button className="num text-[15px] font-semibold hover:underline" onClick={onClick}>{num(v)}</button> : <span className="num text-[15px] font-semibold">{num(v)}</span>}
      </div>
      <div className="mt-1 h-1.5 rounded-full" style={{ background: "var(--surface-2)" }}><div className="h-full rounded-full" style={{ width: `${Math.min(100, (v / max) * 100)}%`, background: color }} /></div>
      {sub && <div className="text-faint mt-0.5 text-[10.5px]">{sub}</div>}
    </div>
  );
  const plat = (f: FunnelRow) => (m: MissingRow) => f.platform === "All" || m.platform === f.platform;
  return (
    <Card title={`Lead funnel · ${data.week.label}`} subtitle="Ad platforms → website submissions → de-duplicated people → Momence. Platform leads are pixel/conversion events (not de-duplicated, include view-through). Submissions are split by click ID (fbclid → Meta, gclid → Google), else UTMs. Click a number to drill in.">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {rows.map((f) => {
          const c = PLAT_COLOR[f.platform];
          const dupes = f.submissions - f.unique;
          return (
            <div key={f.platform} className="rounded-xl border p-3" style={{ borderTop: `3px solid ${c}`, background: f.platform === "All" ? "var(--surface-2)" : undefined }}>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[13px] font-semibold">{f.platform === "All" ? "Combined" : f.platform === "Other" ? "Other / organic" : f.platform}</span>
                {f.spend > 0 && <span className="text-faint text-[11px]">{inr(f.spend)} spend</span>}
              </div>
              {f.platform !== "Other" && step("Platform-reported leads", f.platformLeads, `${c}66`, "Leads/conversions reported by Meta and Google. Not de-duplicated; include view-through.", undefined, f.spend && f.platformLeads ? `${inr(f.spend / f.platformLeads)} each` : undefined)}
              {step("Website submissions", f.submissions, `${c}99`, "Every form fill in the website backend, before de-duplication.")}
              {step("Unique people (de-duplicated)", f.unique, `${c}cc`, "Distinct phone / email / Momence ID.", undefined, dupes > 0 ? `${num(dupes)} repeat submission${dupes > 1 ? "s" : ""} removed` : undefined)}
              {step("New Momence leads this week", f.inMomence, c, "Submissions matched to a Momence website lead created this PM week (one per person).", undefined,
                f.unique ? `${pctStr((f.inMomence / f.unique) * 100)} of unique people` : undefined)}
              {step("Not counted in Momence", f.notInMomence, "#f59e0b", "Submissions without a new Momence lead this week. Click for each submission with its reason and evidence.", () => showMissing(`${f.platform} funnel`, plat(f)))}
              <div className="mt-1 flex flex-wrap gap-1">
                {Object.entries(f.reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
                  <button key={k} onClick={() => showMissing(`${f.platform} · ${REASON_LABEL[k] ?? k}`, (m) => plat(f)(m) && m.reasonKey === k)}
                    className="rounded-full border px-1.5 py-0.5 text-[10.5px] hover:bg-[var(--surface-2)]" style={k === "notFound" || k === "syncError" ? { color: "var(--critical, #b91c1c)" } : undefined}>
                    {REASON_LABEL[k] ?? k} <strong>{n}</strong>
                  </button>
                ))}
              </div>
              <div className="mt-2 border-t pt-2 text-[11.5px]">
                <span className="text-muted">Momence leads on this channel: </span>
                {f.platform === "Other" ? <strong className="num">{num(f.momenceChannel)}</strong> : (
                  <DrillCell spec={spec(`${f.platform} channel leads`, "leads", null, f.platform === "All" ? undefined : chIds(data, f.platform, null))} tip="All Momence website leads attributed to this channel this week, including ones without a backend submission.">
                    <strong className="num">{num(f.momenceChannel)}</strong>
                  </DrillCell>)}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function AdCards({ rows, spec, showMissing }: { rows: AdPerf[]; spec: (t: string, m: string, s?: string | null, ids?: string[]) => DrillSpec; showMissing: (l: string, fn: (m: MissingRow) => boolean) => void }) {
  const [sort, setSort] = useState<"momenceLeads" | "spend" | "converted" | "costPerMomenceLead" | "ctr">("momenceLeads");
  const metaIds = useMemo(() => rows.filter((r) => r.platform === "Meta" && r.adId).map((r) => r.adId), [rows]);
  const { creatives } = useCreatives(metaIds);
  const sorted = useMemo(() => [...rows].sort((a, b) => sort === "costPerMomenceLead" ? (a.costPerMomenceLead ?? 1e12) - (b.costPerMomenceLead ?? 1e12) : (b[sort] as number) - (a[sort] as number) || b.spend - a.spend), [rows, sort]);
  if (!rows.length) return <EmptyState title="No ads for this selection" description="Connect Meta / Google Ads to see delivery joined to Momence outcomes." />;
  const m = (label: string, v: string, tip: string, drill?: string, r?: AdPerf) => (
    <div className="px-2.5 py-1.5" title={tip}>
      <div className="text-faint text-[9.5px] uppercase tracking-wide">{label}</div>
      {drill && r ? <DrillCell className="num text-[13px] font-semibold" spec={spec(r.adName, drill, null, r.momenceIds)} tip={`${tip}\nClick for the Momence leads`}>{v}</DrillCell> : <div className="num text-[13px] font-semibold">{v}</div>}
    </div>
  );
  return (
    <div>
      <div className="flex items-center gap-2 border-b px-4 py-2 text-[11.5px]">
        <span className="text-faint">{num(rows.length)} ads · sort by</span>
        <Select className="w-[170px]" value={sort} onChange={(v) => setSort(v as typeof sort)} options={[
          { value: "momenceLeads", label: "Momence leads" }, { value: "converted", label: "Conversions" }, { value: "spend", label: "Spend" },
          { value: "costPerMomenceLead", label: "Cheapest per lead" }, { value: "ctr", label: "CTR" }]} />
      </div>
      <div className="grid gap-3 p-3 lg:grid-cols-2 2xl:grid-cols-3">
        {sorted.map((r) => {
          const c = creatives[r.adId];
          return (
            <div key={`${r.platform}|${r.adId}`} className="flex flex-col overflow-hidden rounded-xl border">
              <div className="flex gap-3 p-3">
                {r.platform === "Meta" ? <CreativeThumb c={c} alt={r.adName} size={84} />
                  : <div className="flex h-[84px] w-[84px] shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold text-white" style={{ background: PLAT_COLOR.Google }}>Google</div>}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <DrillCell className="text-left text-[13px] font-semibold leading-snug" spec={spec(r.adName, "leads", null, r.momenceIds)} tip="Click for the Momence leads from this ad">{r.adName}</DrillCell>
                    <span className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white" style={{ background: PLAT_COLOR[r.platform] }}>{r.platform}</span>
                  </div>
                  <div className="text-faint mt-0.5 truncate text-[10.5px]" title={`${r.campaignName} · ${r.adsetName}`}>{r.campaignName}{r.adsetName ? ` · ${r.adsetName}` : ""}</div>
                  <div className="text-faint text-[10.5px]">{[r.studio !== "Unattributed" ? r.studio : "", c?.format, r.adId ? `ID ${r.adId}` : "", r.modelled ? "≈ modelled" : ""].filter(Boolean).join(" · ")}</div>
                  {c?.headline && <div className="mt-1 text-[11.5px] font-medium">{c.headline}</div>}
                  {c?.primaryText && <div className="text-muted line-clamp-2 text-[11px]">{c.primaryText}</div>}
                </div>
              </div>
              <div className="grid grid-cols-4 border-t" style={{ background: "var(--surface-2)" }}>
                {m("Spend", inr(r.spend), "Platform-reported spend")}
                {m("Impr.", num(r.impressions), "Impressions")}
                {m("Clicks", num(r.clicks), "Clicks")}
                {m("CTR · CPC", `${pctStr(r.ctr)}`, `CTR ${pctStr(r.ctr)} · CPC ${inr(r.cpc)}`)}
                {m("Platform leads", num(r.platformLeads), r.platform === "Google" ? "Google conversions" : "Meta lead events")}
                {m("CPL platform", r.cplPlatform == null ? "—" : inr(r.cplPlatform), "Spend ÷ platform leads")}
                {m("Submissions", num(r.submissions), `Website submissions · ${pctStr(r.clickToSubmit)} of clicks`)}
                {m("All conv.", num(r.platformConversions), r.platform === "Google" ? "Google all conversions" : "Meta website conversions")}
                {m("Momence leads", `${num(r.momenceLeads)}${r.modelled ? " ≈" : ""}`, `Momence website leads attributed · ${pctStr(r.platformToMomence)} of platform leads`, "leads", r)}
                {m("Cost / lead", r.costPerMomenceLead == null ? "—" : inr(r.costPerMomenceLead), "Spend ÷ Momence leads")}
                {m("Trials done", `${num(r.trials)}`, `Trial completed (check-in after lead) · ${pctStr(r.trialRate)} of leads`, "trials", r)}
                {m("Converted", `${num(r.converted)}`, `Paid sale after lead · ${pctStr(r.conversionRate)} · ${r.costPerConversion == null ? "—" : inr(r.costPerConversion)} each`, "converted", r)}
              </div>
              <div className="space-y-2 border-t p-3">
                <StageBar stages={r.stages ?? {}} total={r.momenceLeads} />
                {r.sales > 0 && <div className="text-[11px]"><span className="text-muted">Sales </span><strong>{inr(r.sales)}</strong><span className="text-muted"> · ROAS </span><strong>{r.roas == null ? "—" : `${num(r.roas, 2)}×`}</strong></div>}
                {(r.insights ?? []).length > 0 && <ul className="space-y-1">{r.insights.map((x, i) => (
                  <li key={i} className="rounded-md px-2 py-1 text-[11px]" style={{ background: TONE[x.tone].bg, color: TONE[x.tone].fg }}><strong className="mr-1 text-[9.5px] uppercase">{TONE[x.tone].label}</strong>{x.text}</li>
                ))}</ul>}
                {r.missing > 0 && <button className="text-[11px] hover:underline" style={{ color: "var(--warning)" }} onClick={() => showMissing(r.adName, (mm) => mm.adId === r.adId || (!mm.adId && mm.campaign === r.campaignName))}>{num(r.missing)} not in Momence — see why →</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AdTable({ rows, level, spec, showMissing }: { rows: AdPerf[]; level: "cards" | "ad" | "campaign"; spec: (t: string, m: string, s?: string | null, ids?: string[]) => DrillSpec; showMissing: (l: string, fn: (m: MissingRow) => boolean) => void }) {
  const total = useMemo(() => aggregate(rows), [rows]);
  const metaIds = useMemo(() => (level === "ad" ? rows.filter((r) => r.platform === "Meta" && r.adId).map((r) => r.adId) : []), [rows, level]);
  const { creatives } = useCreatives(metaIds);
  if (!rows.length) return <EmptyState title="No ad data for this week" description="Connect Meta / Google Ads (env vars) to see delivery and cost metrics joined to Momence outcomes." />;
  const line = (r: AdPerf, isTotal = false) => {
    const name = isTotal ? "All ads" : level === "ad" ? r.adName : r.campaignName;
    return (
      <tr key={isTotal ? "total" : `${r.platform}|${r.adId}|${r.campaignId}`} className={isTotal ? FOOT : "border-t hover:bg-[var(--surface-2)]"} style={isTotal ? { background: "var(--surface-2)" } : undefined}>
        <td className="px-3 py-2">
          {isTotal ? <span>Total · {rows.length} {level === "ad" ? "ads" : "campaigns"}</span> : <div className="flex items-start gap-2.5">
            {level === "ad" && r.platform === "Meta" && r.adId && <CreativeThumb c={creatives[r.adId]} alt={r.adName} size={44} />}
            <div>
            <DrillCell className="text-left font-medium" spec={spec(name, "leads", null, r.momenceIds)} tip="Click for the Momence leads from this ad/campaign">{name}</DrillCell>
            <div className="text-faint text-[10.5px]">{r.platform}{level === "ad" ? ` · ${r.campaignName} · ${r.adsetName}` : ""}{r.studio && r.studio !== "Unattributed" ? ` · ${r.studio}` : ""}{level === "ad" && r.adId ? ` · ID ${r.adId}` : ""}{level === "ad" && creatives[r.adId]?.format ? ` · ${creatives[r.adId].format}` : ""}{r.modelled ? " · ≈ modelled" : ""}</div>
            </div></div>}
        </td>
        {AD_COLS.map((c) => {
          const v = r[c.key] as number | null;
          return <td key={c.key} className={td}>{c.momence
            ? <DrillCell spec={spec(name, c.momence, null, r.momenceIds)} tip={`${c.label}: ${c.tip}\nClick for the Momence leads behind it`}>{c.fmt(v)}</DrillCell>
            : <span title={`${c.label}: ${c.tip}`}>{c.fmt(v)}</span>}</td>;
        })}
        <td className={td}>
          <button className="num hover:underline" style={{ color: r.missing ? "var(--warning)" : undefined }}
            title={Object.entries(r.reasons).map(([k, n]) => `${REASON_LABEL[k] ?? k}: ${n}`).join("\n") || "All submissions found in Momence"}
            onClick={() => showMissing(name, isTotal ? () => true : level === "ad" ? (m) => m.adId === r.adId || (!m.adId && m.campaign === r.campaignName) : (m) => m.campaign === r.campaignName)}>{num(r.missing)}</button>
        </td>
      </tr>
    );
  };
  return (
    <div className="max-h-[620px] overflow-auto">
      <table className="w-full text-[12.5px]">
        <thead className="sticky top-0 z-10" style={{ background: "var(--surface-2)" }}>
          <tr className="text-faint text-[10.5px] uppercase"><th className="px-3 py-2 text-left">{level === "ad" ? "Ad" : "Campaign"}</th>{AD_COLS.map((c) => <th key={c.key} title={c.tip} className={th + " cursor-help"}>{c.label}</th>)}<th className={th} title="Submissions not counted in Momence this week">Not in Momence</th></tr>
        </thead>
        <tbody>{rows.map((r) => line(r))}</tbody>
        <tfoot>{line(total, true)}</tfoot>
      </table>
    </div>
  );
}

function MissingTable({ id, rows, counts, filterLabel, onClear, onReason, backend }: { id: string; rows: MissingRow[]; counts: Record<string, number>; filterLabel: string | null; onClear: () => void; onReason: (k: string) => void; backend: Src & { rows: number } }) {
  return (
    <div id={id}>
      <Card
        title="Submitted on the website but not counted in Momence"
        subtitle={backend.configured ? `Each website submission (Meta/Google/other) matched to Momence by Momence ID, then phone, then email. ${filterLabel ? `Filtered: ${filterLabel}.` : ""}` : "Connect the website backend (SUPABASE_LEADS_URL, SUPABASE_LEADS_SERVICE_KEY, SUPABASE_LEADS_TABLE) to list individual submissions and why they are missing."}
        actions={filterLabel ? <button className="text-[12px] hover:underline" onClick={onClear}>Clear filter</button> : null}
        padded={false}
      >
        <div className="flex flex-wrap gap-1.5 border-b px-4 py-2">
          {Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => <button key={k} onClick={() => onReason(k)} className="rounded-full border px-2 py-0.5 text-[11px] hover:bg-[var(--surface-2)]">{REASON_LABEL[k] ?? k}: <strong>{num(n)}</strong></button>)}
          {!Object.keys(counts).length && <span className="text-faint text-[11.5px]">{backend.configured ? "Every submission is in Momence for this week." : "Not connected."}</span>}
        </div>
        <div className="max-h-[520px] overflow-auto">
          <table className="w-full text-[12.5px]">
            <thead className="sticky top-0 z-10" style={{ background: "var(--surface-2)" }}><tr className="text-faint text-[10.5px] uppercase">{["Submitted", "Person", "Location", "Platform / campaign", "Why it's not in Momence this week", "Evidence checked", "Momence match"].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}</tr></thead>
            <tbody>{rows.map((m) => (
              <tr key={m.submissionId} className="border-t align-top hover:bg-[var(--surface-2)]">
                <td className="num px-3 py-2 whitespace-nowrap">{fmtDate(m.date)}</td>
                <td className="px-3 py-2"><div className="font-medium">{m.name || "—"}</div><div className="text-faint text-[10.5px]">{[m.phone ? `••••${m.phone.slice(-4)}` : "", m.email].filter(Boolean).join(" · ")}</div></td>
                <td className="px-3 py-2">{m.location}</td>
                <td className="px-3 py-2">{m.platform}<div className="text-faint text-[10.5px]">{m.campaign || "—"}{m.adId ? ` · ad ${m.adId}` : ""}</div></td>
                <td className="px-3 py-2"><Chip tone={m.reasonKey === "notFound" || m.reasonKey === "syncError" || m.reasonKey === "incomplete" ? "critical" : m.reasonKey === "duplicate" || m.reasonKey === "later" ? "neutral" : "warning"}>{REASON_LABEL[m.reasonKey]}</Chip>
                  <div className="mt-1 max-w-[340px] text-[11.5px]">{m.reason}</div>
                  {m.action && <div className="mt-1 max-w-[340px] text-[11px]" style={{ color: "var(--accent, #4f46e5)" }}>→ {m.action}</div>}</td>
                <td className="px-3 py-2"><ul className="text-muted max-w-[380px] list-disc space-y-0.5 pl-4 text-[11px]">{(m.checks ?? []).map((c, i) => <li key={i}>{c}</li>)}</ul></td>
                <td className="px-3 py-2">{m.matchedLeadId ? <button className="hover:underline" onClick={() => window.dispatchEvent(new CustomEvent("openLeadId", { detail: m.matchedLeadId }))}>#{m.matchedLeadId}<span className="text-faint block text-[10.5px]">by {m.matchedBy}</span></button> : <span className="text-faint">none</span>}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr className={FOOT} style={{ background: "var(--surface-2)" }}><td className="px-3 py-2" colSpan={7}>Total · {num(rows.length)} submissions not counted{filterLabel ? ` (${filterLabel})` : ""}</td></tr></tfoot>
          </table>
        </div>
      </Card>
    </div>
  );
}

function Reconcile({ r, counts }: { r: NonNullable<Resp["reconciliation"]>; counts: Record<string, number> }) {
  const parts = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${num(n)} ${REASON_LABEL[k] ?? k}`);
  const box = "rounded-md border px-3 py-2 text-[12px] leading-relaxed";
  return (
    <div className="grid gap-2 p-3 md:grid-cols-2" style={{ borderTop: "1px solid var(--border)" }}>
      <div className={box}>
        <div className="text-faint text-[10.5px] uppercase">Website backend → Momence</div>
        <span className="num font-semibold">{num(r.submissions)}</span>{" "}submissions ({num(r.uniquePeople)} unique people)
        {" = "}<span className="num font-semibold">{num(r.matchedSubmissions)}</span>{" "}counted as this week&apos;s Momence leads
        {" + "}<span className="num font-semibold">{num(r.notCounted)}</span>{" "}not counted{parts.length ? ` (${parts.join(", ")})` : ""}.
      </div>
      <div className={box}>
        <div className="text-faint text-[10.5px] uppercase">Momence (source of truth)</div>
        <span className="num font-semibold">{num(r.momenceLeads)}</span>{" "}website leads
        {" = "}<span className="num font-semibold">{num(r.matchedLeads)}</span>{" "}matched to a submission
        {" + "}<span className="num font-semibold">{num(r.momenceOnly)}</span>{" "}with no backend submission (other form, manual entry, or phone and email both differ).
      </div>
    </div>
  );
}

const chIds = (data: Resp, plat: string, studio: string | null) =>
  Object.entries(data.channelIds ?? {}).filter(([k]) => k.endsWith(`|${plat}`) && (!studio || k === `${studio}|${plat}`)).flatMap(([, v]) => v);

function ExportMenu({ offset }: { offset: number }) {
  const [open, setOpen] = useState(false);
  const href = (q: string) => `/api/pmweek/export?offset=${offset}&${q}`;
  const items: [string, string, string][] = [
    ["Full report (HTML → print to PDF)", "format=html", "Summary, insights, locations, reconciliation, campaigns, creatives, missing leads, method"],
    ["Ads + creatives (CSV)", "format=csv&table=ads", "Every ad with creative text, thumbnail URL and all metrics"],
    ["Lead funnel (CSV)", "format=csv&table=funnel", "Platform → submissions → unique → Momence, with reasons"],
    ["Campaigns (CSV)", "format=csv&table=campaigns", ""],
    ["Locations (CSV)", "format=csv&table=locations", ""],
    ["Not in Momence (CSV)", "format=csv&table=missing", "Reason, what to do and evidence per submission · phones masked"],
  ];
  return (
    <div className="relative">
      <button className="btn flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium" onClick={() => setOpen((o) => !o)} title="Export this PM week">
        <Download size={13} /> Export
      </button>
      {open && (
        <div className="card absolute right-0 z-30 mt-1 w-[300px] p-1 shadow-lg" onMouseLeave={() => setOpen(false)}>
          {items.map(([label, q, hint]) => (
            <a key={q} href={href(q)} download className="block rounded px-2.5 py-1.5 text-[12px] hover:bg-[var(--surface-2)]" onClick={() => setOpen(false)}>
              <div className="font-medium">{label}</div>{hint && <div className="text-faint text-[10.5px]">{hint}</div>}
            </a>
          ))}
          <div className="text-faint px-2.5 py-1 text-[10.5px]">The full report takes ~20–40 s (live Meta creatives).</div>
        </div>
      )}
    </div>
  );
}

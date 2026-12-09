"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleSlash, Download } from "lucide-react";
import { Card, Chip, EmptyState, Select, Skeleton } from "./ui";
import { DrillCell, type DrillSpec } from "./drill";
import { CreativeThumb, useCreatives } from "./creative";
import { useApp } from "@/lib/store";
import { cx, fmtDate, inr, inrCompact, num, pctStr } from "@/lib/format";
import type { PmWeekReport, AdPerf, LocationRow, MissingRow } from "@/lib/pmweek-report";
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
  const [adLevel, setAdLevel] = useState<"ad" | "campaign">("campaign");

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

      <LocationTable data={data} spec={spec} showMissing={showMissing} />

      <Card
        title={`Ad performance · ${data.week.label}`}
        subtitle={`Meta delivery joined to Momence outcomes without relying on UTMs: lead channel from the website backend fbclid${data.sources.backend.configured ? "" : " (backend not connected — all website leads at studios with live Meta ads count as Meta)"}, campaign from campaign name ↔ studio, each lead then assigned wholly to one ad, weighted by that ad's share of Meta-reported leads on the lead's day. ≈ = modelled assignment. Conversions & sales from Sales data.`}
        actions={<Select className="w-[150px]" value={adLevel} onChange={(v) => setAdLevel(v as "ad" | "campaign")} options={[{ value: "campaign", label: "By campaign" }, { value: "ad", label: "By ad" }]} />}
        padded={false}
      >
        <AdTable rows={adLevel === "ad" ? data.ads : data.campaigns} level={adLevel} spec={spec} showMissing={showMissing} />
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

function AdTable({ rows, level, spec, showMissing }: { rows: AdPerf[]; level: "ad" | "campaign"; spec: (t: string, m: string, s?: string | null, ids?: string[]) => DrillSpec; showMissing: (l: string, fn: (m: MissingRow) => boolean) => void }) {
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
            <thead className="sticky top-0 z-10" style={{ background: "var(--surface-2)" }}><tr className="text-faint text-[10.5px] uppercase">{["Submitted", "Person", "Location", "Platform / campaign", "Why it's not in Momence this week", "Momence match"].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}</tr></thead>
            <tbody>{rows.map((m) => (
              <tr key={m.submissionId} className="border-t align-top hover:bg-[var(--surface-2)]">
                <td className="num px-3 py-2 whitespace-nowrap">{fmtDate(m.date)}</td>
                <td className="px-3 py-2"><div className="font-medium">{m.name || "—"}</div><div className="text-faint text-[10.5px]">{[m.phone ? `••••${m.phone.slice(-4)}` : "", m.email].filter(Boolean).join(" · ")}</div></td>
                <td className="px-3 py-2">{m.location}</td>
                <td className="px-3 py-2">{m.platform}<div className="text-faint text-[10.5px]">{m.campaign || "—"}{m.adId ? ` · ad ${m.adId}` : ""}</div></td>
                <td className="px-3 py-2"><Chip tone={m.reasonKey === "notFound" || m.reasonKey === "syncError" ? "critical" : "warning"}>{REASON_LABEL[m.reasonKey]}</Chip><div className="mt-1 text-[11.5px]">{m.reason}</div></td>
                <td className="px-3 py-2">{m.matchedLeadId ? <button className="hover:underline" onClick={() => window.dispatchEvent(new CustomEvent("openLeadId", { detail: m.matchedLeadId }))}>#{m.matchedLeadId}<span className="text-faint block text-[10.5px]">by {m.matchedBy}</span></button> : <span className="text-faint">none</span>}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr className={FOOT} style={{ background: "var(--surface-2)" }}><td className="px-3 py-2" colSpan={6}>Total · {num(rows.length)} submissions not counted{filterLabel ? ` (${filterLabel})` : ""}</td></tr></tfoot>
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
    ["Campaigns (CSV)", "format=csv&table=campaigns", ""],
    ["Locations (CSV)", "format=csv&table=locations", ""],
    ["Not in Momence (CSV)", "format=csv&table=missing", "Phones masked to last 4 digits"],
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

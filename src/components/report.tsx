"use client";

import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, AlertTriangle, ImageOff } from "lucide-react";
import { Card, Chip } from "./ui";
import { DrillCell, type DrillFn, type DrillSpec } from "./drill";
import { cellTip } from "@/lib/drill-metrics";
import { fmtDate, inrCompact, num, pctStr } from "@/lib/format";
import { totalGroupRow, type GroupRow, type StudioStageRow } from "@/lib/metrics";
import type { ReconRow } from "@/lib/reconcile";
import type { FilterState } from "@/lib/types";

const STAGES = ["New / Contacted", "Trial Scheduled", "Trial Completed", "Membership Sold", "Lost / Not Interested", "Unresponsive"];

const TIPS: Record<string, string> = {
  Leads: "Website leads created in the period (Momence created date, IST). Momence is the source of truth.",
  "New / Contacted": "Intro message, calls, info shared, callbacks — not yet booked a trial.",
  "Trial Scheduled": "Trial scheduled or rescheduled.",
  "Trial Completed": "Stage shows trial completed (incl. post-trial follow-up variants).",
  "Membership Sold": "Stage = Membership Sold (sales stage, not verified by payment).",
  "Lost / Not Interested": "Not interested (any reason), dropped, invalid number, language barrier, virtual-only.",
  Unresponsive: "Client unresponsive or did not answer.",
  Converted: "Verified from Sales data: same Member ID, eligible succeeded sale on/after lead date (excludes intro/2-for-1/trial purchase/retail/credits).",
};

export function StudioStageTable({ summary, range, scope, momenceOk, recon, drill }: {
  summary: { rows: StudioStageRow[]; total: StudioStageRow };
  range: { from: string | null; to: string | null };
  scope: string;
  momenceOk: boolean;
  recon: { rows: ReconRow[]; total: ReconRow } | null;
  drill: DrillFn;
}) {
  const reconBy = new Map((recon?.rows ?? []).map((r) => [r.studio, r]));
  const period = range.from || range.to ? `${fmtDate(range.from)} – ${fmtDate(range.to)}` : "All time";
  const cell = "num px-3 py-2.5 text-right";
  const renderRow = (r: StudioStageRow, total?: boolean) => {
    const rc = total ? recon?.total : reconBy.get(r.studio);
    const matched = rc ? rc.momence === r.leads : null;
    const sp = (metric: string): DrillSpec => ({ title: total ? "All studios" : r.studio, where: total ? {} : { studio: [r.studio] }, metric });
    const share = (v: number, label: string) => `${label}: ${num(v)} of ${num(r.leads)} leads (${pctStr(r.leads ? (v / r.leads) * 100 : 0)})${total ? "" : ` · ${pctStr(summary.total.leads ? (r.leads / summary.total.leads) * 100 : 0)} of all leads`}\nClick for leads, breakdown and comparison`;
    return (
      <tr key={r.studio} className={total ? "border-t-2 font-semibold" : "border-t hover:bg-[var(--surface-2)]"} style={total ? { background: "var(--surface-2)" } : undefined}>
        <td className="px-3 py-2.5 text-left">
          <DrillCell className="text-left" spec={sp("leads")} tip={share(r.leads, total ? "All studios" : r.studio)}>{total ? "Total" : r.studio}</DrillCell>
        </td>
        <td className={cell + " text-[14px] font-semibold"}>
          <DrillCell spec={sp("leads")} tip={share(r.leads, "Leads")}>{num(r.leads)}</DrillCell>{" "}
          {matched === true && <CheckCircle2 size={12} className="inline" style={{ color: "var(--positive)" }} aria-label="Matches Momence" />}
          {matched === false && <AlertTriangle size={12} className="inline" style={{ color: "var(--warning)" }} aria-label="Differs from Momence" />}
        </td>
        {STAGES.map((s) => (
          <td key={s} className={cell}>
            <DrillCell spec={sp(`stage:${s}`)} tip={share(r.stages[s] ?? 0, s)}>{num(r.stages[s] ?? 0)}</DrillCell>
            <span className="text-faint block text-[10px]">{pctStr(r.leads ? ((r.stages[s] ?? 0) / r.leads) * 100 : 0, 0)}</span>
          </td>
        ))}
        <td className={cell} style={{ color: "var(--positive)" }}><DrillCell spec={sp("converted")} tip={cellTip("conversionRate", { leads: r.leads, converted: r.converted }, total ? null : { conversionRate: summary.total.conversionRate })}>{num(r.converted)}</DrillCell><span className="text-faint block text-[10px]">{pctStr(r.conversionRate)}</span></td>
      </tr>
    );
  };
  return (
    <Card
      title={`Website leads by studio · ${period}`}
      subtitle={<>{scope} · {momenceOk ? "Lead counts, dates, source and stage from Momence (source of truth)" : "Momence API not connected — counts from leads sheet, unreconciled"} · click any number to see the leads</>}
      actions={momenceOk ? <Chip tone="positive">Momence ✓</Chip> : <Chip tone="warning">Sheet only</Chip>}
      padded={false}
    >
      <div className="overflow-auto">
        <table className="w-full text-[12.5px]">
          <thead style={{ background: "var(--surface-2)" }}>
            <tr className="text-faint text-[10.5px] uppercase">
              <th className="px-3 py-2 text-left">Studio</th>
              {["Leads", ...STAGES, "Converted"].map((h) => <th key={h} title={TIPS[h]} className="cursor-help px-3 py-2 text-right">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {summary.rows.map((r) => renderRow(r))}
            {renderRow(summary.total, true)}
          </tbody>
        </table>
      </div>
      <p className="text-muted border-t px-4 py-2 text-[11px]">
        Stage columns add up to Leads. “Membership Sold” is the stage set by the team ({num(summary.total.won)}); “Converted” is verified against Sales data ({num(summary.total.converted)}). Hover headers for definitions.
      </p>
    </Card>
  );
}

export function ReconciliationPanel({ recon }: { recon: { rows: ReconRow[]; total: ReconRow } | null }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!recon) return (
    <Card title="Momence reconciliation" subtitle="Connect the Momence API (MOMENCE_API_BLR_* / MOMENCE_API_MUM_*) to compare platform counts with Momence.">
      <p className="text-muted text-xs">Not connected.</p>
    </Card>
  );
  const rows = [...recon.rows, recon.total];
  return (
    <Card title="Momence vs leads sheet" subtitle="Momence count is final. Differences are explained by checking source, period, duplicates and missing records in the backend sheet." padded={false}>
      <div className="overflow-auto">
        <table className="w-full text-[12.5px]">
          <thead style={{ background: "var(--surface-2)" }}>
            <tr className="text-faint text-[10.5px] uppercase"><th className="px-3 py-2 text-left">Studio</th><th className="px-3 py-2 text-right">Momence</th><th className="px-3 py-2 text-right">Leads sheet</th><th className="px-3 py-2 text-right">Δ</th><th className="px-3 py-2 text-left">Why they differ</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.studio} className={r.studio === "Total" ? "border-t-2 font-semibold" : "border-t align-top"}>
                <td className="px-3 py-2"><DrillCell className="text-left" spec={{ title: r.studio === "Total" ? "All studios" : r.studio, where: r.studio === "Total" ? {} : { studio: [r.studio] }, metric: "leads" }} tip="Click for this studio's Momence-truth leads, breakdown and comparison">{r.studio}</DrillCell></td>
                <td className="num px-3 py-2 text-right"><DrillCell spec={{ title: r.studio === "Total" ? "All studios" : r.studio, where: r.studio === "Total" ? {} : { studio: [r.studio] }, metric: "leads" }} tip={`Momence count (final): ${num(r.momence)}\nClick for the leads behind it`}>{num(r.momence)}</DrillCell></td>
                <td className="num px-3 py-2 text-right" title={`Leads sheet count: ${num(r.platform)}. Sheet-only leads are excluded from reports; see the reason chips for their IDs.`}>{num(r.platform)}</td>
                <td className="num px-3 py-2 text-right" style={{ color: r.delta ? "var(--warning)" : "var(--positive)" }}>{r.delta > 0 ? "+" : ""}{num(r.delta)}</td>
                <td className="px-3 py-2">
                  {!r.buckets.length && <span className="text-faint">Fully matched</span>}
                  <div className="flex flex-wrap gap-1.5">
                    {r.buckets.map((b) => {
                      const id = `${r.studio}|${b.key}`;
                      return (
                        <span key={b.key}>
                          <button onClick={() => setOpen(open === id ? null : id)} className="rounded-full border px-2 py-0.5 text-[11px] hover:bg-[var(--surface-2)]" title={b.explains === "momenceHigher" ? "Explains Momence > sheet" : b.explains === "platformHigher" ? "Explains sheet > Momence" : "Informational"}>
                            {b.explains === "momenceHigher" ? "▲M" : b.explains === "platformHigher" ? "▲S" : "ⓘ"} {b.label}: <strong>{num(b.count)}</strong>
                          </button>
                          {open === id && <span className="text-muted mt-1 block max-w-[520px] text-[11px]">Lead IDs: {b.ids.join(", ")}{b.count > b.ids.length ? " …" : ""}</span>}
                        </span>
                      );
                    })}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-muted border-t px-4 py-2 text-[11px]">▲M = reason Momence shows more · ▲S = reason the sheet shows more · ⓘ = context only. Leads only in the sheet are excluded from every report.</p>
    </Card>
  );
}

type AdRow = GroupRow & { adId: string | null; campaign: string };
type Creative = { key: string; adId: string | null; name: string | null; thumbnail: string | null; image: string | null };

export function AdCreativeTable({ ads, drill }: { ads: AdRow[]; drill: DrillFn }) {
  const [creatives, setCreatives] = useState<Record<string, Creative>>({});
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const keys = useMemo(() => ads.slice(0, 150).map((a) => a.key), [ads]);
  useEffect(() => {
    let cancelled = false;
    fetch(new URL("/api/creatives", window.location.origin).href, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keys }) })
      .then((r) => r.json())
      .then((j: { configured: boolean; creatives: Creative[] }) => {
        if (cancelled) return;
        setConfigured(j.configured);
        setCreatives(Object.fromEntries((j.creatives ?? []).map((c) => [c.key, c])));
      })
      .catch(() => !cancelled && setConfigured(false));
    return () => { cancelled = true; };
  }, [keys]);
  const tagged = ads.filter((a) => a.key !== "(no ad tag)");
  const adTotal = totalGroupRow(tagged);
  const adCells = (row: GroupRow, base: Omit<DrillSpec, "metric">, tot: GroupRow | null) => (
    <>
      {(["leads", "trials", "converted", "conversionRate", "ltv"] as const).map((m) => (
        <td key={m} className={"num px-3 py-2 text-right" + (m === "leads" ? " font-semibold" : "")}>
          <DrillCell spec={{ ...base, metric: m }} tip={cellTip(m, row, tot)}>{m === "conversionRate" ? pctStr(row[m]) : m === "ltv" ? inrCompact(row[m]) : num(row[m])}</DrillCell>
        </td>
      ))}
    </>
  );
  const untagged = ads.find((a) => a.key === "(no ad tag)");
  return (
    <Card
      title="Ad creative performance"
      subtitle={`Website leads grouped by Meta ad (ad ID detected in UTM content/term/campaign, else ad name in UTM content).${untagged ? ` ${num(untagged.leads)} leads carry no ad tag — set utm_content={{ad.id}} in Meta URL parameters.` : ""}${configured === false ? " Thumbnails need META_ACCESS_TOKEN." : ""}`}
      padded={false}
    >
      <div className="max-h-[560px] overflow-auto">
        <table className="w-full text-[12.5px]">
          <thead className="sticky top-0" style={{ background: "var(--surface-2)" }}>
            <tr className="text-faint text-[10.5px] uppercase">
              <th className="px-3 py-2 text-left">Creative</th><th className="px-3 py-2 text-left">Ad</th><th className="px-3 py-2 text-left">Campaign</th>
              <th className="px-3 py-2 text-right">Leads</th><th className="px-3 py-2 text-right">Trials</th><th className="px-3 py-2 text-right">Converted</th><th className="px-3 py-2 text-right">Conv. %</th><th className="px-3 py-2 text-right">Sales since lead</th>
            </tr>
          </thead>
          <tbody>
            {tagged.map((a) => {
              const c = creatives[a.key];
              return (
                <tr key={a.key} className="border-t hover:bg-[var(--surface-2)]">
                  <td className="relative px-3 py-2" onMouseEnter={() => setHover(a.key)} onMouseLeave={() => setHover(null)}>
                    {c?.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.thumbnail} alt={c.name ?? a.key} width={48} height={48} className="h-12 w-12 rounded-md object-cover" />
                    ) : <span className="flex h-12 w-12 items-center justify-center rounded-md border"><ImageOff size={14} className="text-faint" /></span>}
                    {hover === a.key && c?.image && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.image} alt="" className="absolute left-16 top-0 z-20 w-64 rounded-lg border shadow-xl" />
                    )}
                  </td>
                  <td className="px-3 py-2"><DrillCell className="text-left font-medium" spec={{ title: c?.name ?? a.key, extra: { adKey: a.key }, metric: "leads" }} tip="Click for this ad's leads, breakdown and comparison">{c?.name ?? a.key}</DrillCell>{a.adId && <p className="text-faint text-[10.5px]">ID {a.adId}</p>}</td>
                  <td className="px-3 py-2"><button className="text-left hover:underline" onClick={() => a.campaign && drill({ utmCampaign: [a.campaign] }, { metric: "leads", title: a.campaign })}>{a.campaign || "—"}</button></td>
                  {adCells(a, { title: c?.name ?? a.key, extra: { adKey: a.key } }, adTotal)}
                </tr>
              );
            })}
            {!tagged.length && <tr><td colSpan={8} className="text-muted px-3 py-6 text-center">No ad-tagged leads in this period.</td></tr>}
          </tbody>
          <tfoot>{(() => { const t = adTotal; return (
            <tr className="sticky bottom-0 z-10 border-t-2 font-semibold" style={{ background: "var(--surface-2)" }}>
              <td className="px-3 py-2" colSpan={3}>Total · {num(tagged.length)} ads</td>
              {adCells(t, { title: "All ad-tagged leads", extra: { adTagged: true } }, null)}
            </tr>); })()}</tfoot>
        </table>
      </div>
    </Card>
  );
}

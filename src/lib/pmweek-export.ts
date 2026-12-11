import type { PmWeekData } from "./pmweek-data";
import type { AdPerf, LocationRow } from "./pmweek-report";
import type { Creative } from "./ads/creatives";
import { inr, num, pctStr } from "./format";

const STAGES = ["New / Contacted", "Trial Scheduled", "Trial Completed", "Membership Sold", "Lost / Not Interested", "Unresponsive"];
const REASON_LABEL: Record<string, string> = {
  duplicate: "Duplicate submission", existing: "Already in Momence earlier", later: "Reached Momence after the week",
  otherSource: "Different source in Momence", notWebsiteScope: "Excluded from scope", syncError: "Sync error", incomplete: "Incomplete submission", notFound: "Never reached Momence",
};

const STAGE_COL: Record<string, string> = { "New / Contacted": "#94a3b8", "Trial Scheduled": "#60a5fa", "Trial Completed": "#6366f1", "Membership Sold": "#16a34a", "Lost / Not Interested": "#ef4444", "Unresponsive": "#f59e0b" };
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const cnt = (v: number) => (Math.abs(v - Math.round(v)) < 0.05 ? num(v) : num(v, 1));
const safeUrl = (u: string | null | undefined) => (u && /^https:\/\//i.test(u) ? u : "");
const safeImg = (u: string | null | undefined) => (u && /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(u) ? u : safeUrl(u));
const maskPhone = (p: string) => (p ? `••••${p.slice(-4)}` : "");
const wow = (cur: number, prev: number) => (prev ? `${cur >= prev ? "▲" : "▼"} ${Math.abs(((cur - prev) / prev) * 100).toFixed(0)}% vs prev` : "");

export type Totals = ReturnType<typeof totals>;
export function totals(d: PmWeekData) {
  const sum = (rows: AdPerf[], f: keyof AdPerf) => rows.reduce((n, r) => n + (Number(r[f]) || 0), 0);
  const meta = d.ads.filter((a) => a.platform === "Meta");
  const google = d.ads.filter((a) => a.platform === "Google");
  const spend = sum(d.ads, "spend");
  const adLeads = sum(d.ads, "momenceLeads");
  const adConv = sum(d.ads, "converted");
  const sales = sum(d.ads, "sales");
  return {
    leads: d.total.leads, trials: d.total.trials, converted: d.total.converted, convRate: d.total.conversionRate,
    spend, metaSpend: sum(meta, "spend"), googleSpend: sum(google, "spend"),
    impressions: sum(d.ads, "impressions"), clicks: sum(d.ads, "clicks"),
    platformLeads: sum(d.ads, "platformLeads"), adLeads, adTrials: sum(d.ads, "trials"), adConv, sales,
    ctr: sum(d.ads, "impressions") ? (sum(d.ads, "clicks") / sum(d.ads, "impressions")) * 100 : 0,
    cpc: sum(d.ads, "clicks") ? spend / sum(d.ads, "clicks") : null,
    cplPlatform: sum(d.ads, "platformLeads") ? spend / sum(d.ads, "platformLeads") : null,
    cpl: adLeads ? spend / adLeads : null, cpa: adConv ? spend / adConv : null, roas: spend ? sales / spend : null,
  };
}

/** Rule-based observations, most important first. Each is one plain sentence. */
export function insights(d: PmWeekData, t: Totals): string[] {
  const out: string[] = [];
  const p = d.prevTotal;
  if (p.leads) out.push(`Website leads ${t.leads >= p.leads ? "rose" : "fell"} ${Math.abs(((t.leads - p.leads) / p.leads) * 100).toFixed(0)}% week on week (${num(p.leads)} → ${num(t.leads)}); conversions ${num(p.converted)} → ${num(t.converted)}.`);
  if (t.spend) out.push(`Ad spend ${inr(t.spend)} produced ${cnt(t.platformLeads)} platform-reported leads (${inr(t.cplPlatform)} each) and ${cnt(t.adLeads)} Momence leads (${inr(t.cpl)} each)${t.adConv ? `, ${cnt(t.adConv)} conversion${t.adConv === 1 ? "" : "s"} at ${inr(t.cpa)} each` : ", with no conversions yet"}.`);
  if (t.platformLeads && t.adLeads) {
    const gap = t.platformLeads - t.adLeads;
    if (Math.abs(gap) >= 3) out.push(`Platforms report ${cnt(Math.abs(gap))} ${gap > 0 ? "more" : "fewer"} leads than reached Momence: platform counts include repeat submitters and view-through conversions and are not de-duplicated.`);
  }
  const camps = d.campaigns.filter((c) => c.spend > 0 && c.momenceLeads > 0);
  if (camps.length > 1) {
    const by = [...camps].sort((a, b) => a.spend / a.momenceLeads - b.spend / b.momenceLeads);
    out.push(`Cheapest campaign per Momence lead: ${by[0].campaignName} (${inr(by[0].costPerMomenceLead)}); most expensive: ${by[by.length - 1].campaignName} (${inr(by[by.length - 1].costPerMomenceLead)}).`);
  }
  const wasted = d.ads.filter((a) => a.spend >= 500 && a.momenceLeads < 0.5);
  if (wasted.length) out.push(`${wasted.length} ad${wasted.length > 1 ? "s" : ""} spent ${inr(wasted.reduce((n, a) => n + a.spend, 0))} with no Momence lead: ${wasted.slice(0, 4).map((a) => a.adName).join(", ")}${wasted.length > 4 ? "…" : ""}. Consider pausing or refreshing creative.`);
  const ads = d.ads.filter((a) => a.impressions >= 1000);
  if (ads.length > 2) {
    const byCtr = [...ads].sort((a, b) => b.ctr - a.ctr);
    out.push(`Highest CTR: ${byCtr[0].adName} (${pctStr(byCtr[0].ctr)}); lowest: ${byCtr[byCtr.length - 1].adName} (${pctStr(byCtr[byCtr.length - 1].ctr)}).`);
    const top = [...d.ads].sort((a, b) => b.momenceLeads - a.momenceLeads)[0];
    if (top?.momenceLeads) out.push(`Top ad by Momence leads: ${top.adName} — ${cnt(top.momenceLeads)} leads, ${cnt(top.trials)} trials, ${cnt(top.converted)} converted at ${inr(top.costPerMomenceLead)} per lead.`);
  }
  const locs = d.locations.filter((l) => l.leads >= 5);
  for (const l of locs) {
    const unr = l.stages["Unresponsive"] ?? 0;
    if (unr / l.leads >= 0.3) out.push(`${l.studio}: ${pctStr((unr / l.leads) * 100, 0)} of leads are Unresponsive (${num(unr)}/${num(l.leads)}) — follow-up speed needs attention.`);
    const fresh = l.stages["New / Contacted"] ?? 0;
    if (fresh / l.leads >= 0.6) out.push(`${l.studio}: ${pctStr((fresh / l.leads) * 100, 0)} of leads still at New / Contacted — few have progressed to a trial.`);
  }
  const r = d.reconciliation;
  const all = d.funnel?.find((f) => f.platform === "All");
  if (all && all.unique) out.push(`${num(all.unique)} ad leads after de-duplication: ${num(all.inMomence)} became new Momence leads, ${num(all.notInMomence)} did not (${Object.entries(all.reasons).filter(([k]) => k !== "duplicate").map(([k, n]) => `${num(n)} ${(REASON_LABEL[k] ?? k).toLowerCase()}`).join(", ")}).`);
  if (d.reasonCounts.notFound || d.reasonCounts.syncError) out.push(`${num((d.reasonCounts.notFound ?? 0) + (d.reasonCounts.syncError ?? 0))} submissions never reached Momence — check the website → Momence integration.`);
  if (d.untrackedIds?.length) out.push(`${num(d.untrackedIds.length)} Momence website leads are untracked: no ad click ID, no ad UTM and no matching website-form record (another form, manual entry, or changed phone and email).`);
  if (d.unmatchedMomence.length) out.push(`Momence leads tagged to a channel with no matching campaign data, so not credited to any ad: ${d.unmatchedMomence.map((u) => `${u.platform} · ${u.key} (${num(u.leads)})`).join(", ")}${d.unmatchedMomence.some((u) => u.platform === "Google") && !d.sources.google.ads ? " — Google leads stay here until Google Ads is connected" : ""}.`);
  if (!d.sources.google.configured || d.sources.google.errors.length) out.push(`Google Ads is not connected${d.sources.google.errors.length ? ` (${d.sources.google.errors[0]})` : ""}; Google spend and conversions are missing from this report.`);
  if (d.ads.some((a) => a.modelled)) out.push("Ad-level Momence outcomes marked ≈ are modelled: Meta website-conversion ads do not pass an ad ID per person, so each lead is assigned to one of its studio's ads, weighted by that day's Meta-reported lead share.");
  return out;
}

const css = `
@import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@500;600&family=Montserrat:wght@400;500;600;700&display=swap');
:root{--ink:#2D2E2D;--ink70:#4A4B49;--mut:#6E6E6B;--line:rgba(45,46,45,.14);--soft:#F6F7F5;--acc:#D94664;--acc2:rgba(240,93,122,.08);--pos:#24715C;--posb:rgba(36,113,92,.08);--warn:#9A6B00;--warnb:rgba(249,171,0,.10);--neg:#D94664;--negb:rgba(217,70,100,.08);--info:#1E7FA8;--infob:rgba(30,127,168,.07);--meta:#1E7FA8;--goog:#24715C}
*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:12.5px/1.55 Montserrat,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);margin:0;background:#fff}
.page{max-width:1180px;margin:0 auto;padding:0 40px 56px}
.hero{border-top:3px solid var(--acc);padding:36px 0 8px}.hero .page{padding-bottom:0}
.eyebrow{text-transform:uppercase;letter-spacing:.28em;font-size:10px;font-weight:600;color:var(--ink)}
.hero h1{font:500 34px/1.15 "Playfair Display",Georgia,serif;margin:14px 0 6px;letter-spacing:-.01em}.hero .sub{color:var(--mut);font-size:12px}
.chips{margin-top:14px;display:flex;flex-wrap:wrap;gap:16px;font-size:11px;color:var(--mut)}.chip{display:inline-flex;align-items:center;gap:6px}.chip::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--pos)}.chip.w::before{background:#F9AB00}.chip.n::before{background:#c8c9c5}
.btn{margin-top:18px;background:var(--ink);color:#fff;border:0;border-radius:2px;padding:8px 16px;font:600 11px Montserrat,sans-serif;letter-spacing:.12em;text-transform:uppercase;cursor:pointer}
.kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));margin-top:28px;border-top:1px solid var(--ink);border-bottom:1px solid var(--line)}
.kpi{padding:16px 16px 14px 0;border-right:1px solid var(--line);margin-right:16px}.kpi:last-child{border-right:0}
.kpi .l{color:var(--mut);font-size:9.5px;text-transform:uppercase;letter-spacing:.14em;font-weight:600}.kpi .v{font-size:24px;font-weight:600;margin:6px 0 2px;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.kpi .n{font-size:11px;color:var(--mut)}.up{color:var(--pos);font-weight:600}.down{color:var(--neg);font-weight:600}
section{padding:34px 0 6px;border-bottom:1px solid var(--line)}
h2{font:500 21px/1.2 "Playfair Display",Georgia,serif;margin:0 0 6px;display:flex;align-items:baseline;gap:12px}h2 .no{font:600 10px Montserrat,sans-serif;letter-spacing:.2em;color:var(--acc)}
.desc{color:var(--mut);font-size:11.5px;margin-bottom:18px;max-width:900px}h3{font-size:10.5px;text-transform:uppercase;letter-spacing:.16em;margin:28px 0 10px;color:var(--ink70)}
.ins{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:0 28px}
.in{padding:10px 0 10px 14px;border-left:2px solid var(--info);margin-bottom:10px;font-size:12px;color:var(--ink70)}
.in.good{border-color:var(--pos)}.in.warn{border-color:#F9AB00}.in.bad{border-color:var(--neg)}
.in b{display:block;font-size:9.5px;text-transform:uppercase;letter-spacing:.16em;margin-bottom:3px;color:var(--ink)}
.wrap{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:11.5px;font-variant-numeric:tabular-nums}
th,td{padding:8px 10px;text-align:right;white-space:nowrap}th{font-size:9.5px;text-transform:uppercase;letter-spacing:.1em;color:var(--mut);font-weight:600;border-bottom:1px solid var(--ink)}
td{border-bottom:1px solid var(--line)}tbody tr:hover td{background:var(--soft)}
th:first-child,td:first-child{text-align:left;white-space:normal;min-width:170px;padding-left:0}td .s{display:block;color:var(--mut);font-size:10px}
tfoot td{font-weight:700;border-top:1px solid var(--ink);border-bottom:0}
.heat{border-radius:2px;padding:1px 6px;display:inline-block;min-width:26px}
.stack{display:flex;height:6px;overflow:hidden;background:var(--soft);margin-top:8px}.stack i{display:block;height:100%}
.bars .r{display:grid;grid-template-columns:260px 1fr 1fr;gap:16px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line);font-size:11.5px}
.bars .track{background:var(--soft);height:8px;position:relative}.bars .fill{height:100%}.bars .lbl{font-size:10.5px;color:var(--mut);margin-top:3px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:18px}
.card{border:1px solid var(--line);display:flex;flex-direction:column;break-inside:avoid;background:#fff}
.card .top{display:flex;gap:14px;padding:14px}.card img,.ph{width:112px;height:112px;object-fit:cover;background:var(--soft);flex-shrink:0}
.ph{display:flex;align-items:center;justify-content:center;color:var(--mut);font-size:10px;text-transform:uppercase;letter-spacing:.12em}
.rank{font:600 10px Montserrat,sans-serif;color:var(--acc);letter-spacing:.1em;margin-right:6px}
.badge{display:inline-block;padding:1px 0;font-size:9.5px;font-weight:600;text-transform:uppercase;letter-spacing:.1em;margin:6px 10px 0 0;color:var(--mut)}.b-good{color:var(--pos)}.b-bad{color:var(--neg)}.b-meta{color:var(--meta)}.b-goog{color:var(--goog)}.b-mut{color:var(--mut)}
.card .t{font-weight:600;font-size:12.5px}.card .meta{color:var(--mut);font-size:10px;margin-top:3px;word-break:break-word}
.card .hl{margin-top:8px;font:500 13px "Playfair Display",Georgia,serif}.card .pt{color:var(--mut);font-size:11px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.card .grid{display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid var(--line)}
.card .grid div{padding:8px 12px;border-right:1px solid var(--line);border-bottom:1px solid var(--line)}.card .grid div:nth-child(4n){border-right:0}.card .grid span{display:block;font-size:8.5px;color:var(--mut);text-transform:uppercase;letter-spacing:.1em}.card .grid b{font-size:13px;font-weight:600;font-variant-numeric:tabular-nums}
.card .foot{display:flex;justify-content:space-between;padding:8px 14px;font-size:10.5px;color:var(--mut);margin-top:auto}a{color:var(--acc);text-decoration:none}
.reason{display:inline-block;font-size:9.5px;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:var(--warn)}
ul.m{margin:0;padding-left:18px;color:var(--ink70)}ul.m li{margin:6px 0}
.fun{display:grid;grid-template-columns:repeat(4,1fr);gap:0;border-top:1px solid var(--ink)}.fc{padding:14px 18px 16px;border-right:1px solid var(--line)}.fc:last-child{border-right:0}.fc.all{background:var(--soft)}
.fc h4{margin:0 0 8px;font:500 16px "Playfair Display",Georgia,serif;display:flex;justify-content:space-between;align-items:baseline}.fc h4 small{color:var(--mut);font:500 10.5px Montserrat,sans-serif}
.st{padding:6px 0}.st .lr{display:flex;justify-content:space-between;align-items:baseline;font-size:11px;color:var(--ink70)}.st .lr b{color:var(--ink);font-size:17px;font-weight:600;font-variant-numeric:tabular-nums}.st .tr{height:3px;background:var(--soft);margin-top:4px}.st .tr i{display:block;height:100%}.st .nt{font-size:10px;color:var(--mut);margin-top:2px}
.rp{display:inline-block;font-size:10px;margin:4px 10px 0 0;color:var(--ink70)}.rp b{color:var(--ink)}
.sbar{display:flex;height:4px;overflow:hidden;background:var(--soft);margin:10px 14px 3px}.sbar i{display:block;height:100%}.sleg{font-size:9.5px;color:var(--mut);padding:0 14px 8px}
.ail{list-style:none;margin:0;padding:4px 14px 12px}.ail li{padding:3px 0 3px 10px;margin-top:4px;font-size:10.5px;border-left:2px solid var(--info);color:var(--ink70)}.ail li b{font-size:8.5px;text-transform:uppercase;letter-spacing:.12em;margin-right:6px;color:var(--ink)}
.t-good{border-color:var(--pos)!important}.t-warn{border-color:#F9AB00!important}.t-bad{border-color:var(--neg)!important}.t-info{border-color:var(--info)!important}
.ev{margin:4px 0 0;padding-left:14px;color:var(--mut);font-size:10px;white-space:normal}.act{color:var(--ink);font-size:10px;margin-top:4px;display:block;font-weight:500}
.footer{color:var(--mut);font-size:10px;margin-top:28px;letter-spacing:.14em;text-transform:uppercase}
@media print{.btn{display:none}.page{padding:0 0 20px}section{break-inside:auto}h2,h3{break-after:avoid}tr,.card,.in,.kpi,.fc{break-inside:avoid}table{font-size:8.5px}th,td{padding:4px 5px}.wrap{overflow:visible}@page{size:A4 landscape;margin:10mm}}
`;

const tone = (s: string) => /^Cheapest|^Top ad|^Highest CTR/.test(s) ? "good" : /no Momence lead|not connected|never reached|Unresponsive|fell|missing|most expensive/i.test(s) ? "bad"
  : /New \/ Contacted|more leads than|no backend submission|not credited|modelled/i.test(s) ? "warn"
  : /Cheapest|Top ad|Highest|rose/i.test(s) ? "good" : "";
const toneLabel: Record<string, string> = { bad: "Needs action", warn: "Watch", good: "Win", "": "Context" };

export function exportHtml(d: PmWeekData, creatives: Record<string, Creative>): string {
  const t = totals(d);
  const ins = insights(d, t);
  const p = d.prevTotal;
  const chip = (label: string, s: { configured?: boolean; connected?: boolean; errors?: string[] }, extra = "") => {
    const on = s.configured ?? s.connected;
    const ok = on && !s.errors?.length;
    return `<span class="chip ${ok ? "" : on ? "w" : "n"}">${esc(label)}${ok ? (extra ? ` · ${esc(extra)}` : "") : on ? ` · ${esc(s.errors?.[0] ?? "error")}` : " · not connected"}</span>`;
  };
  const delta = (cur: number, prev: number) => (prev ? `<span class="${cur >= prev ? "up" : "down"}">${cur >= prev ? "▲" : "▼"} ${Math.abs(((cur - prev) / prev) * 100).toFixed(0)}%</span> vs ${num(prev)} prev` : "");
  const kpi = (label: string, v: string, note = "") => `<div class="kpi"><div class="l">${esc(label)}</div><div class="v">${v}</div><div class="n">${note}</div></div>`;
  const roas = (v: number | null) => (v == null ? "—" : `${v.toFixed(2)}×`);

  // Heat-shade a cell relative to the column max.
  const heat = (v: number, max: number, rgb = "30,127,168") => `<span class="heat" style="background:rgba(${rgb},${max ? (0.04 + 0.22 * (v / max)).toFixed(2) : 0})">${num(v)}</span>`;
  const stageMax = Math.max(1, ...d.locations.flatMap((l) => STAGES.map((s) => l.stages[s] ?? 0)));
  const leadMax = Math.max(1, ...d.locations.map((l) => l.leads));
  const locRow = (r: LocationRow, name: string, foot = false) => `<tr>${[
    esc(name), foot ? num(r.leads) : heat(r.leads, leadMax), ...STAGES.map((s) => (foot ? num(r.stages[s] ?? 0) : heat(r.stages[s] ?? 0, stageMax, s.startsWith("Lost") || s === "Unresponsive" ? "217,70,100" : s === "Membership Sold" ? "36,113,92" : "30,127,168"))),
    num(r.trials), `${num(r.converted)}<span class="s">${pctStr(r.conversionRate)}</span>`,
    `${num(r.momenceMeta)}<span class="s">${num(r.metaLeads)} on Meta</span>`, inr(r.metaSpend),
    `${num(r.momenceGoogle)}<span class="s">${num(r.googleLeads)} on Google</span>`, inr(r.googleSpend),
    num(r.missing),
  ].map((v) => `<td>${v}</td>`).join("")}</tr>`;

  const perfHead = (first: string) => `<tr><th>${first}</th><th>Spend</th><th>Impr.</th><th>Clicks</th><th>CTR</th><th>CPC</th><th>Platform leads</th><th>CPL platform</th><th>Submissions</th><th>Momence leads</th><th>Cost / lead</th><th>Trials</th><th>Trial %</th><th>Conv.</th><th>Conv. %</th><th>Cost / conv.</th><th>Sales</th><th>ROAS</th><th>Not in Momence</th></tr>`;
  const perfCells = (a: { spend: number; impressions: number; clicks: number; ctr: number; cpc: number | null; platformLeads: number; cplPlatform: number | null; submissions: number; momenceLeads: number; costPerMomenceLead: number | null; trials: number; trialRate: number; converted: number; conversionRate: number; costPerConversion: number | null; sales: number; roas: number | null; missing: number }, modelled = false) =>
    [inr(a.spend), num(a.impressions), num(a.clicks), pctStr(a.ctr), inr(a.cpc), num(a.platformLeads), inr(a.cplPlatform), num(a.submissions), `${num(a.momenceLeads)}${modelled ? " ≈" : ""}`, inr(a.costPerMomenceLead), num(a.trials), pctStr(a.trialRate), num(a.converted), pctStr(a.conversionRate), inr(a.costPerConversion), inr(a.sales), roas(a.roas), num(a.missing)].map((v) => `<td>${v}</td>`).join("");
  const sumF = (f: keyof AdPerf) => d.ads.reduce((n, a) => n + (Number(a[f]) || 0), 0);
  const tot = { spend: t.spend, impressions: t.impressions, clicks: t.clicks, ctr: t.ctr, cpc: t.cpc, platformLeads: t.platformLeads, cplPlatform: t.cplPlatform, submissions: sumF("submissions"), momenceLeads: t.adLeads, costPerMomenceLead: t.cpl, trials: t.adTrials, trialRate: t.adLeads ? (t.adTrials / t.adLeads) * 100 : 0, converted: t.adConv, conversionRate: t.adLeads ? (t.adConv / t.adLeads) * 100 : 0, costPerConversion: t.cpa, sales: t.sales, roas: t.roas, missing: sumF("missing") };
  const totalRow = `<tr><td>Total</td>${perfCells(tot)}</tr>`;

  // Campaign efficiency bars.
  const cMax = Math.max(1, ...d.campaigns.map((c) => c.spend));
  const lMax = Math.max(1, ...d.campaigns.map((c) => Math.max(c.platformLeads, c.momenceLeads)));
  const bars = d.campaigns.map((c) => `<div class="r"><div><b style="font-size:12px">${esc(c.campaignName)}</b><div class="lbl">${esc(c.studio)} · ${inr(c.costPerMomenceLead)} per Momence lead</div></div>
    <div><div class="track"><div class="fill" style="width:${((c.spend / cMax) * 100).toFixed(1)}%;background:${c.platform === "Meta" ? "var(--meta)" : "var(--goog)"}"></div></div><div class="lbl">Spend ${inr(c.spend)}</div></div>
    <div><div class="track"><div class="fill" style="width:${((c.platformLeads / lMax) * 100).toFixed(1)}%;background:rgba(30,127,168,.25)"></div><div class="fill" style="position:absolute;top:3px;height:8px;width:${((c.momenceLeads / lMax) * 100).toFixed(1)}%;background:var(--ink)"></div></div><div class="lbl">${num(c.platformLeads)} platform · <b>${num(c.momenceLeads)} Momence</b> · ${num(c.converted)} conv.</div></div></div>`).join("");

  // Creative cards, ranked by Momence leads then spend.
  const ranked = [...d.ads].sort((a, b) => b.momenceLeads - a.momenceLeads || b.spend - a.spend);
  const cpls = d.ads.filter((a) => a.momenceLeads > 0 && a.costPerMomenceLead != null).map((a) => a.costPerMomenceLead!).sort((a, b) => a - b);
  const q1 = cpls[Math.floor(cpls.length * 0.25)] ?? 0;
  const card = (a: AdPerf, i: number) => {
    const c = creatives[a.adId];
    const img = safeImg(c?.thumbnail) || safeUrl(c?.image);
    const link = safeUrl(c?.adsManagerUrl) || safeUrl(c?.postUrl);
    const badges = [
      `<span class="badge ${a.platform === "Meta" ? "b-meta" : "b-goog"}">${esc(a.platform)}</span>`,
      c?.format ? `<span class="badge b-mut">${esc(c.format)}</span>` : "",
      a.momenceLeads > 0 && a.costPerMomenceLead != null && a.costPerMomenceLead <= q1 ? `<span class="badge b-good">Efficient</span>` : "",
      a.converted > 0 ? `<span class="badge b-good">Converted ${num(a.converted)}</span>` : "",
      a.spend >= 500 && a.momenceLeads === 0 ? `<span class="badge b-bad">Spend, no leads</span>` : "",
      a.modelled ? `<span class="badge b-mut">≈ modelled</span>` : "",
    ].join("");
    return `<div class="card"><div class="top">${img ? `<img src="${esc(img)}" alt="">` : `<div class="ph">${a.platform === "Google" ? "Google ad" : "No preview"}</div>`}
      <div style="min-width:0;flex:1"><div class="t"><span class="rank">#${i + 1}</span>${esc(a.adName)}</div>
      <div class="meta">${esc(a.campaignName)}${a.adsetName ? ` · ${esc(a.adsetName)}` : ""}</div><div>${badges}</div>
      ${c?.headline ? `<div class="hl">${esc(c.headline)}</div>` : ""}${c?.primaryText ? `<div class="pt">${esc(c.primaryText)}</div>` : ""}</div></div>
      <div class="grid"><div><span>Spend</span><b>${inr(a.spend)}</b></div><div><span>CTR</span><b>${pctStr(a.ctr)}</b></div><div><span>Platform leads</span><b>${num(a.platformLeads)}</b></div><div><span>CPL platform</span><b>${inr(a.cplPlatform)}</b></div>
      <div><span>Impr.</span><b>${num(a.impressions)}</b></div><div><span>Clicks · CPC</span><b>${num(a.clicks)}</b> <small style="color:var(--mut)">${inr(a.cpc)}</small></div><div><span>Tracked sign-ups</span><b>${num(a.submissions)}</b></div><div><span>All conv.</span><b>${num(a.platformConversions)}</b></div>
      <div><span>Momence leads</span><b>${num(a.momenceLeads)}${a.modelled ? " ≈" : ""}</b></div><div><span>Cost / lead</span><b>${inr(a.costPerMomenceLead)}</b></div><div><span>Trials done</span><b>${num(a.trials)}</b> <small style="color:var(--mut)">${pctStr(a.trialRate)}</small></div><div><span>Converted</span><b>${num(a.converted)}</b> <small style="color:var(--mut)">${inr(a.costPerConversion)}</small></div></div>
      ${a.momenceLeads ? `<div class="sbar">${STAGES.map((s) => (a.stages?.[s] ? `<i title="${esc(s)}: ${a.stages[s]}" style="width:${((a.stages[s] / a.momenceLeads) * 100).toFixed(1)}%;background:${STAGE_COL[s]}"></i>` : "")).join("")}</div><div class="sleg">${STAGES.filter((s) => a.stages?.[s]).map((s) => `<span style="color:${STAGE_COL[s]}">●</span> ${esc(s)} ${num(a.stages[s])}`).join(" &nbsp;")}${a.sales ? ` &nbsp;· Sales ${inr(a.sales)} · ROAS ${roas(a.roas)}` : ""}</div>` : ""}
      ${(a.insights ?? []).length ? `<ul class="ail">${a.insights.map((x) => `<li class="t-${x.tone}"><b>${{ good: "Win", warn: "Watch", bad: "Act", info: "Note" }[x.tone]}</b>${esc(x.text)}</li>`).join("")}</ul>` : ""}
      <div class="foot"><span>${c?.cta ? `CTA: ${esc(c.cta.replace(/_/g, " ").toLowerCase())}` : `ID ${esc(a.adId)}`}</span>${link ? `<a href="${esc(link)}">Open ad ↗</a>` : ""}</div></div>`;
  };

  const r = d.reconciliation;
  const reasons = Object.entries(d.reasonCounts).sort((a, b) => b[1] - a[1]);
  const COLORS = ["#4f46e5", "#f59e0b", "#ef4444", "#10b981", "#6b7280", "#8b5cf6"];
  const stack = (parts: [string, number, string][], total: number) => `<div class="stack">${parts.map(([l, n, col]) => `<i title="${esc(l)}: ${n}" style="width:${total ? ((n / total) * 100).toFixed(1) : 0}%;background:${col}"></i>`).join("")}</div>
    <div style="font-size:11px;color:var(--mut);margin-top:6px">${parts.map(([l, n, col]) => `<span style="color:${col}">■</span> ${esc(l)} ${num(n)}`).join(" &nbsp; ")}</div>`;
  const PC: Record<string, string> = { Meta: "#1E7FA8", Google: "#24715C", Other: "#6E6E6B", All: "#2D2E2D" };
  const fRows = (d.funnel ?? []).filter((f) => f.platform === "All" || f.submissions || f.platformLeads || f.momenceChannel);
  const fMax = Math.max(1, ...fRows.map((f) => Math.max(f.platformLeads, f.submissions, f.momenceChannel)));
  const fStep = (l: string, v: number, col: string, note = "") => `<div class="st"><div class="lr"><span>${esc(l)}</span><b>${num(v)}</b></div><div class="tr"><i style="width:${Math.min(100, (v / fMax) * 100).toFixed(1)}%;background:${col}"></i></div>${note ? `<div class="nt">${note}</div>` : ""}</div>`;
  const funnelCards = fRows.map((f) => {
    const c = PC[f.platform]; const dup = f.reasons.duplicate ?? 0;
    const why = Object.entries(f.reasons).filter(([k]) => k !== "duplicate").sort((x, y) => y[1] - x[1]);
    if (f.platform === "Other") return `<div class="fc"><h4>Untracked</h4>${fStep("Momence website leads", f.momenceChannel, c, "No ad click ID, no ad UTM and no matching website-form record, so no channel can be credited.")}</div>`;
    return `<div class="fc${f.platform === "All" ? " all" : ""}"><h4>${f.platform === "All" ? "Meta + Google" : esc(f.platform)}${f.spend ? `<small>${inr(f.spend)}</small>` : ""}</h4>
    ${fStep("Leads reported by the platform", f.platformLeads, c + "55", f.spend && f.platformLeads ? `${inr(f.spend / f.platformLeads)} per lead · pixel / conversion events` : "pixel / conversion events")}
    ${fStep("Ad leads after de-duplication", f.unique, c + "99", [dup ? `${num(dup)} repeat sign-up${dup > 1 ? "s" : ""} by the same person removed` : "no repeat sign-ups", f.unique > f.platformLeads ? `${num(f.unique - f.platformLeads)} more than the platform reports (pixel / consent misses)` : ""].filter(Boolean).join(" · "))}
    ${fStep("In Momence as a new lead", f.inMomence, c, f.unique ? `${pctStr((f.inMomence / f.unique) * 100)} of de-duplicated ad leads` : "")}
    ${fStep("Not a new Momence lead", f.notInMomence, "#F9AB00")}
    <div>${why.map(([k, n]) => `<span class="rp">${esc(REASON_LABEL[k] ?? k)} <b>${num(n)}</b></span>`).join("")}</div>
    <div class="st" style="border-top:1px solid var(--line);margin-top:10px;padding-top:8px"><div class="lr"><span>Momence leads on this channel</span><b>${num(f.momenceChannel)}</b></div><div class="nt">Momence is the source of truth</div></div></div>`;
  }).join("");
  let sec = 0;
  const head = (title: string, desc = "") => `<h2><span class="no">${String(++sec).padStart(2, "0")}</span>${title}</h2>${desc ? `<div class="desc">${desc}</div>` : ""}`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>PM Week report · ${esc(d.week.label)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body>
<div class="hero"><div class="page">
<div class="eyebrow">Physique 57 India &nbsp;·&nbsp; Lead intelligence</div>
<h1>PM Week report · ${esc(d.week.label)}</h1>
<div class="sub">Wednesday → Tuesday IST · website leads only · Momence is the source of truth · compared with ${esc(d.prevWeek.label)} · generated ${esc(new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }))} IST</div>
<div class="chips">${chip("Momence", d.sources.momence)}${chip("Meta Ads", d.sources.meta, `${d.sources.meta.ads} ad-days`)}${chip("Google Ads", d.sources.google, `${d.sources.google.ads} ad-days`)}${chip("Website backend", d.sources.backend, `${d.sources.backend.rows} submissions`)}</div>
<button class="btn" onclick="print()">Print / save as PDF</button>
</div></div>
<div class="page">
<div class="kpis">
${kpi("Website leads", num(t.leads), delta(t.leads, p.leads))}${kpi("Trials", num(t.trials), delta(t.trials, p.trials))}${kpi("Converted", num(t.converted), `${pctStr(t.convRate)} of leads · ${num(p.converted)} prev`)}
${kpi("Ad spend", inr(t.spend), `Meta ${inr(t.metaSpend)} · Google ${inr(t.googleSpend)}`)}${kpi("Platform leads", num(t.platformLeads), `${inr(t.cplPlatform)} each`)}
${kpi("Ad → Momence leads", num(t.adLeads), `${inr(t.cpl)} each`)}${kpi("Cost / conversion", inr(t.cpa), `${num(t.adConv)} ad conversion${t.adConv === 1 ? "" : "s"}`)}
${kpi("Sales · ROAS", inr(t.sales), `ROAS ${roas(t.roas)}`)}${kpi("CTR · CPC", pctStr(t.ctr), `${inr(t.cpc)} CPC · ${num(t.clicks)} clicks`)}
</div>

${fRows.length ? `<section>${head("Ad leads → Momence", "Platform counts come from Meta and Google; Momence is the source of truth. The website backend is used only to tie each ad lead to a person (click ID, phone, email) and to explain leads that did not become a new Momence lead — each is listed with its evidence in the last section.")}<div class="fun">${funnelCards}</div></section>` : ""}
<section>${head("Key insights", "Generated from this week's numbers. Red = act now, amber = watch, green = what's working.")}
<div class="ins">${ins.map((i) => { const k = tone(i); return `<div class="in ${k}"><b>${toneLabel[k]}</b>${esc(i)}</div>`; }).join("")}</div></section>

<section>${head("Leads by location", `Momence stages for the week's website leads, with ad delivery by campaign-name location. Shading is relative within each column group. Previous week: ${num(p.leads)} leads, ${num(p.trials)} trials, ${num(p.converted)} converted.`)}
<div class="wrap"><table><thead><tr><th>Location</th><th>Leads</th>${STAGES.map((s) => `<th>${esc(s)}</th>`).join("")}<th>Trials</th><th>Converted</th><th>Meta → Momence</th><th>Meta spend</th><th>Google → Momence</th><th>Google spend</th><th>Ad leads not in Momence</th></tr></thead>
<tbody>${d.locations.map((l) => locRow(l, l.studio)).join("")}</tbody><tfoot>${locRow(d.total, "Total", true)}</tfoot></table></div></section>



<section>${head("Campaign performance", "Spend against leads: light bar = platform-reported leads, dark bar = leads that reached Momence.")}
<div class="bars">${bars}</div>
<h3>Campaign table</h3>
<div class="wrap"><table><thead>${perfHead("Campaign")}</thead><tbody>${d.campaigns.map((c) => `<tr><td>${esc(c.campaignName)}<span class="s">${esc(c.platform)}${c.studio && c.studio !== "Unattributed" ? ` · ${esc(c.studio)}` : ""}</span></td>${perfCells(c)}</tr>`).join("")}</tbody><tfoot>${totalRow}</tfoot></table></div></section>

<section>${head("Creative & ad performance", `${num(d.ads.length)} ads ranked by Momence leads. Efficient = cost per Momence lead in the best quarter. ≈ = lead assigned to this ad by weighted pick (no per-person ad ID from Meta).`)}
<div class="cards">${ranked.map(card).join("")}</div>
<h3>Ad table</h3>
<div class="wrap"><table><thead>${perfHead("Ad")}</thead><tbody>${d.ads.map((a) => `<tr><td>${esc(a.adName)}<span class="s">${esc(a.campaignName)} · ${esc(a.adsetName)}</span></td>${perfCells(a, !!a.modelled)}</tr>`).join("")}</tbody><tfoot>${totalRow}</tfoot></table></div>
${d.unmatchedMomence.length ? `<div class="desc" style="margin-top:10px">Channel leads at locations with no campaign data that week: ${d.unmatchedMomence.map((u) => `${esc(u.platform)} · ${esc(u.key)} (${num(u.leads)})`).join(" · ")}</div>` : ""}</section>

${d.sources.backend.configured ? `<section>${head(`Why ad leads are not new Momence leads · ${num(d.missing.length)}`, `Each website submission is matched by Momence ID / member ID, then phone, then email. For every one not counted as a new lead this week: the reason, what to do, and each lookup that was run. ${Object.entries(d.reasonCounts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(REASON_LABEL[k] ?? k)}: ${num(n)}`).join(" · ")}. Phones masked to the last 4 digits.`)}
<div class="wrap"><table><thead><tr><th>Person</th><th style="text-align:left">Submitted</th><th style="text-align:left">Location</th><th style="text-align:left">Platform / campaign</th><th style="text-align:left">Why · what to do</th><th style="text-align:left">Evidence checked</th><th style="text-align:left">Momence match</th></tr></thead><tbody>
${d.missing.map((m) => `<tr><td>${esc(m.name || "—")}<span class="s">${esc([maskPhone(m.phone), m.email].filter(Boolean).join(" · "))}</span></td><td style="text-align:left">${esc(m.date)}</td><td style="text-align:left;white-space:normal">${esc(m.location)}</td><td style="text-align:left;white-space:normal">${esc(m.platform)}<span class="s">${esc(m.campaign || "—")}</span></td><td style="text-align:left;white-space:normal;min-width:280px"><span class="reason">${esc(REASON_LABEL[m.reasonKey] ?? m.reasonKey)}</span><span class="s" style="white-space:normal">${esc(m.reason)}</span>${m.action ? `<span class="act">→ ${esc(m.action)}</span>` : ""}</td><td style="text-align:left;min-width:300px;white-space:normal"><ul class="ev">${(m.checks ?? []).map((c) => `<li>${esc(c)}</li>`).join("")}</ul></td><td style="text-align:left">${m.matchedLeadId ? `#${esc(m.matchedLeadId)}<span class="s">by ${esc(m.matchedBy)}</span>` : "—"}</td></tr>`).join("")}
</tbody></table></div></section>` : ""}

<section>${head("Method & definitions")}
<ul class="m">
<li><b>Week:</b> Wednesday 00:00 to Tuesday 23:59 IST. Leads counted by Momence created date; website-source leads only.</li>
<li><b>Trials:</b> first check-in after the lead was created. <b>Converted:</b> verified from Sales data. <b>Sales:</b> lifetime value of converted ad-attributed leads.</li>
<li><b>Channel:</b> a Momence lead is Meta when its website submission carried an fbclid/fbc (Google: gclid). Without the backend, all website leads at a studio with live Meta ads.</li>
<li><b>Campaign ↔ location</b> by campaign name. <b>Ad:</b> an exact ad ID in UTMs wins; otherwise each lead is assigned wholly to one of its studio's ads, picked with weight = that ad's share of the day's Meta-reported leads (then week share, then spend share). Counts stay whole; individual ads are estimates (≈), campaign and location totals are exact.</li>
<li><b>Platform leads</b> are Meta/Google pixel events: not de-duplicated against Momence and include view-through conversions.</li>
</ul></section>
<div class="footer">PM Week report · ${esc(d.week.label)} · internal — contains customer contact details</div>
</div></body></html>`;
}

const csvCell = (v: unknown) => {
  const s = String(v ?? "");
  const safe = typeof v === "string" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // block spreadsheet formula injection (strings only: keep negative numbers numeric)
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const csv = (rows: unknown[][]) => "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\n");
const r2 = (n: number | null) => (n == null ? "" : Math.round(n * 100) / 100);

export function exportCsv(d: PmWeekData, table: string, creatives: Record<string, Creative> = {}): string {
  if (table === "locations") {
    return csv([["Location", "Leads", ...STAGES, "Trials", "Converted", "Conversion %", "Meta in Momence", "Meta platform leads", "Meta spend", "Google in Momence", "Google platform conv.", "Google spend", "Submissions", "Matched", "Momence only", "Not in Momence"],
      ...[...d.locations, { ...d.total, studio: "Total" }].map((l) => [l.studio, l.leads, ...STAGES.map((s) => l.stages[s] ?? 0), l.trials, l.converted, r2(l.conversionRate), l.momenceMeta, r2(l.metaLeads), r2(l.metaSpend), l.momenceGoogle, r2(l.googleLeads), r2(l.googleSpend), l.submissions, l.matched, l.momenceOnly, l.missing])]);
  }
  if (table === "funnel") {
    return csv([["Platform", "Spend", "Platform-reported leads", "Website submissions", "Unique people", "New Momence leads", "Not counted in Momence", ...Object.keys(REASON_LABEL).map((k) => REASON_LABEL[k]), "Momence leads on channel"],
      ...(d.funnel ?? []).map((f) => [f.platform, r2(f.spend), f.platformLeads, f.submissions, f.unique, f.inMomence, f.notInMomence, ...Object.keys(REASON_LABEL).map((k) => f.reasons[k] ?? 0), f.momenceChannel])]);
  }
  if (table === "missing") {
    return csv([["Submitted", "Name", "Phone (last 4)", "Email", "Location", "Platform", "Campaign", "Ad ID", "Reason", "Detail", "What to do", "Evidence checked", "Momence lead", "Matched by"],
      ...d.missing.map((m) => [m.date, m.name, m.phone.slice(-4), m.email, m.location, m.platform, m.campaign, m.adId ?? "", REASON_LABEL[m.reasonKey] ?? m.reasonKey, m.reason, m.action ?? "", (m.checks ?? []).join(" | "), m.matchedLeadId ?? "", m.matchedBy ?? ""])]);
  }
  const rows = table === "campaigns" ? d.campaigns : d.ads;
  return csv([["Platform", "Campaign", "Ad set", "Ad", "Ad ID", "Location", "Format", "Headline", "Primary text", "CTA", "Spend", "Impressions", "Clicks", "CTR %", "CPC", "Platform leads", "CPL (platform)", "Submissions", "Momence leads", "Cost / Momence lead", "Trials", "Trial %", "Converted", "Conversion %", "Cost / conversion", "Sales", "ROAS", "Not in Momence", "Modelled", ...STAGES, "Clicks → submission %", "Platform → Momence %", "Insights", "Thumbnail URL"],
    ...rows.map((a) => {
      const c = creatives[a.adId];
      return [a.platform, a.campaignName, a.adsetName, a.adName, a.adId, a.studio, c?.format ?? "", c?.headline ?? "", c?.primaryText ?? "", c?.cta ?? "", r2(a.spend), a.impressions, a.clicks, r2(a.ctr), r2(a.cpc), r2(a.platformLeads), r2(a.cplPlatform), r2(a.submissions), r2(a.momenceLeads), r2(a.costPerMomenceLead), r2(a.trials), r2(a.trialRate), r2(a.converted), r2(a.conversionRate), r2(a.costPerConversion), r2(a.sales), r2(a.roas), r2(a.missing), a.modelled ? "yes" : "", ...STAGES.map((s) => a.stages?.[s] ?? 0), r2(a.clickToSubmit), r2(a.platformToMomence), (a.insights ?? []).map((x) => x.text).join(" | "), c?.thumbnail ?? ""];
    })]);
}

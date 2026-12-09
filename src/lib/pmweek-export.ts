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
  if (d.sources.backend.configured && r.submissions) out.push(`Website backend: ${num(r.submissions)} submissions from ${num(r.uniquePeople)} people; ${num(r.matchedSubmissions)} became this week's Momence leads, ${num(r.notCounted)} did not (${Object.entries(d.reasonCounts).map(([k, n]) => `${num(n)} ${(REASON_LABEL[k] ?? k).toLowerCase()}`).join(", ")}).`);
  if (d.reasonCounts.notFound || d.reasonCounts.syncError) out.push(`${num((d.reasonCounts.notFound ?? 0) + (d.reasonCounts.syncError ?? 0))} submissions never reached Momence — check the website → Momence integration.`);
  if (r.momenceOnly) out.push(`${num(r.momenceOnly)} Momence website leads have no backend submission (other form, manual entry, or changed phone and email).`);
  if (d.unmatchedMomence.length) out.push(`Momence leads tagged to a channel with no matching campaign data, so not credited to any ad: ${d.unmatchedMomence.map((u) => `${u.platform} · ${u.key} (${num(u.leads)})`).join(", ")}${d.unmatchedMomence.some((u) => u.platform === "Google") && !d.sources.google.ads ? " — Google leads stay here until Google Ads is connected" : ""}.`);
  if (!d.sources.google.configured || d.sources.google.errors.length) out.push(`Google Ads is not connected${d.sources.google.errors.length ? ` (${d.sources.google.errors[0]})` : ""}; Google spend and conversions are missing from this report.`);
  if (d.ads.some((a) => a.modelled)) out.push("Ad-level Momence outcomes marked ≈ are modelled: Meta website-conversion ads do not pass an ad ID per person, so each lead is assigned to one of its studio's ads, weighted by that day's Meta-reported lead share.");
  return out;
}

const css = `
:root{--ink:#14151a;--mut:#6a6d78;--line:#e7e8ec;--soft:#f6f7f9;--acc:#4f46e5;--acc2:#eef0ff;--pos:#0f7a3d;--posb:#e8f6ee;--warn:#9a5b00;--warnb:#fff5e3;--neg:#b42318;--negb:#fdecea;--meta:#1877f2;--goog:#ea4335}
*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:13px/1.5 Inter,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);margin:0;background:var(--soft)}
.page{max-width:1240px;margin:0 auto;padding:0 28px 48px}
.hero{background:linear-gradient(135deg,#1e1b4b 0%,#4f46e5 60%,#7c3aed 100%);color:#fff;padding:34px 0 64px}
.hero .page{padding-bottom:0}.eyebrow{text-transform:uppercase;letter-spacing:.12em;font-size:11px;opacity:.75}
.hero h1{font-size:30px;margin:6px 0 4px;letter-spacing:-.02em}.hero .sub{opacity:.85;font-size:12.5px}
.chips{margin-top:14px;display:flex;flex-wrap:wrap;gap:6px}.chip{border-radius:999px;padding:3px 10px;font-size:11px;font-weight:500;background:rgba(255,255,255,.14);color:#fff;border:1px solid rgba(255,255,255,.25)}
.chip.w{background:#fff3dc;color:#7a4a00;border-color:#fff3dc}.chip.n{opacity:.6}
.btn{margin-top:16px;background:#fff;color:var(--acc);border:0;border-radius:8px;padding:7px 14px;font-weight:600;cursor:pointer;font-size:12.5px}
.kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px;margin-top:-40px}
.kpi{background:#fff;border-radius:12px;padding:14px 16px;box-shadow:0 1px 2px rgba(16,24,40,.06),0 4px 14px rgba(16,24,40,.06)}
.kpi .l{color:var(--mut);font-size:11px;text-transform:uppercase;letter-spacing:.05em;font-weight:600}.kpi .v{font-size:24px;font-weight:700;margin:4px 0 2px;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.kpi .n{font-size:11.5px;color:var(--mut)}.up{color:var(--pos);font-weight:600}.down{color:var(--neg);font-weight:600}
section{background:#fff;border-radius:14px;padding:22px 24px;margin-top:18px;box-shadow:0 1px 2px rgba(16,24,40,.05)}
h2{font-size:17px;margin:0 0 2px;letter-spacing:-.01em;display:flex;align-items:center;gap:10px}h2 .no{background:var(--acc2);color:var(--acc);border-radius:7px;font-size:12px;padding:2px 8px}
.desc{color:var(--mut);font-size:12px;margin-bottom:14px}h3{font-size:13px;margin:22px 0 8px}
.ins{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:10px}
.in{border-radius:10px;padding:10px 12px 10px 14px;border-left:4px solid var(--acc);background:var(--acc2);font-size:12.5px}
.in.good{border-color:var(--pos);background:var(--posb)}.in.warn{border-color:#f59e0b;background:var(--warnb)}.in.bad{border-color:var(--neg);background:var(--negb)}
.in b{display:block;font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;margin-bottom:2px;opacity:.7}
.wrap{overflow-x:auto;border:1px solid var(--line);border-radius:10px}
table{border-collapse:collapse;width:100%;font-size:12px;font-variant-numeric:tabular-nums}
th,td{padding:8px 10px;text-align:right;white-space:nowrap}th{background:var(--soft);font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);font-weight:600;border-bottom:1px solid var(--line)}
td{border-bottom:1px solid var(--line)}tbody tr:nth-child(even) td{background:#fbfbfc}tbody tr:hover td{background:var(--acc2)}
th:first-child,td:first-child{text-align:left;white-space:normal;min-width:180px}td .s{display:block;color:var(--mut);font-size:10.5px}
tfoot td{font-weight:700;background:var(--soft);border-top:2px solid var(--ink);border-bottom:0}
.heat{border-radius:5px;padding:2px 6px;display:inline-block;min-width:28px}
.recon{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.rc{border:1px solid var(--line);border-radius:12px;padding:14px}
.rc .t{font-size:11px;text-transform:uppercase;color:var(--mut);font-weight:600;letter-spacing:.05em}.rc .eq{font-size:20px;font-weight:700;margin:6px 0;font-variant-numeric:tabular-nums}.rc .eq small{font-size:12px;color:var(--mut);font-weight:500}
.stack{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--soft);margin-top:8px}.stack i{display:block;height:100%}
.bars .r{display:grid;grid-template-columns:260px 1fr 1fr;gap:12px;align-items:center;padding:6px 0;border-bottom:1px dashed var(--line);font-size:12px}
.bars .track{background:var(--soft);border-radius:4px;height:14px;position:relative}.bars .fill{height:100%;border-radius:4px}.bars .lbl{font-size:11px;color:var(--mut);margin-top:2px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:14px}
.card{border:1px solid var(--line);border-radius:12px;overflow:hidden;display:flex;flex-direction:column;break-inside:avoid;background:#fff}
.card .top{display:flex;gap:12px;padding:12px}.card img,.ph{width:120px;height:120px;object-fit:cover;border-radius:8px;background:var(--soft);flex-shrink:0}
.ph{display:flex;align-items:center;justify-content:center;color:var(--mut);font-size:11px}
.rank{background:var(--ink);color:#fff;border-radius:6px;font-size:10.5px;padding:1px 7px;margin-right:6px;font-weight:600}
.badge{display:inline-block;border-radius:999px;padding:1px 8px;font-size:10.5px;font-weight:600;margin:4px 4px 0 0}.b-good{background:var(--posb);color:var(--pos)}.b-bad{background:var(--negb);color:var(--neg)}.b-meta{background:#e7f0fe;color:var(--meta)}.b-goog{background:#fdeceb;color:var(--goog)}.b-mut{background:var(--soft);color:var(--mut)}
.card .t{font-weight:650;font-size:13px}.card .meta{color:var(--mut);font-size:10.5px;margin-top:2px;word-break:break-word}
.card .hl{margin-top:6px;font-weight:600;font-size:12px}.card .pt{color:var(--mut);font-size:11.5px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.card .grid{display:grid;grid-template-columns:repeat(4,1fr);grid-auto-rows:auto;border-top:1px solid var(--line);background:var(--soft)}
.card .grid div{padding:8px 10px;border-right:1px solid var(--line)}.card .grid div:last-child{border-right:0}.card .grid span{display:block;font-size:10px;color:var(--mut);text-transform:uppercase;letter-spacing:.04em}.card .grid b{font-size:13.5px;font-variant-numeric:tabular-nums}
.card .foot{display:flex;justify-content:space-between;padding:7px 12px;font-size:11px;color:var(--mut)}a{color:var(--acc)}
.reason{display:inline-block;border-radius:999px;padding:1px 8px;font-size:10.5px;font-weight:600;background:var(--warnb);color:var(--warn)}
ul.m{margin:0;padding-left:18px;color:#3b3d45}ul.m li{margin:4px 0}
.fun{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.fc{border:1px solid var(--line);border-radius:12px;padding:12px 14px;border-top:4px solid var(--acc)}.fc.all{background:var(--soft)}
.fc h4{margin:0 0 6px;font-size:13px;display:flex;justify-content:space-between}.fc h4 small{color:var(--mut);font-weight:500}
.st{padding:5px 0}.st .lr{display:flex;justify-content:space-between;font-size:11.5px;color:var(--mut)}.st .lr b{color:var(--ink);font-size:15px;font-variant-numeric:tabular-nums}.st .tr{height:6px;border-radius:3px;background:var(--soft);margin-top:3px}.st .tr i{display:block;height:100%;border-radius:3px}.st .nt{font-size:10.5px;color:var(--mut)}
.rp{display:inline-block;border-radius:999px;border:1px solid var(--line);padding:0 7px;font-size:10.5px;margin:3px 3px 0 0}
.sbar{display:flex;height:7px;border-radius:4px;overflow:hidden;background:var(--soft);margin:8px 12px 2px}.sbar i{display:block;height:100%}.sleg{font-size:10px;color:var(--mut);padding:0 12px 6px}
.ail{list-style:none;margin:0;padding:6px 12px 10px}.ail li{border-radius:6px;padding:4px 8px;margin-top:4px;font-size:11px}.ail li b{font-size:9.5px;text-transform:uppercase;margin-right:5px}
.t-good{background:var(--posb);color:var(--pos)}.t-warn{background:var(--warnb);color:var(--warn)}.t-bad{background:var(--negb);color:var(--neg)}.t-info{background:var(--acc2);color:#3730a3}
.ev{margin:4px 0 0;padding-left:16px;color:var(--mut);font-size:10.5px;white-space:normal}.act{color:var(--acc);font-size:10.5px;margin-top:3px;display:block}
.footer{text-align:center;color:var(--mut);font-size:11px;margin-top:24px}
@media print{.fun{grid-template-columns:repeat(4,1fr)}body{background:#fff;font-size:10.5px}.btn{display:none}.hero{padding:22px 0 50px}section{box-shadow:none;border:1px solid var(--line);break-inside:auto}
 h2,h3{break-after:avoid}tr,.card,.in,.rc,.kpi{break-inside:avoid}table{font-size:9px}th,td{padding:4px 6px}.wrap{overflow:visible}@page{size:A4 landscape;margin:9mm}}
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
    return `<span class="chip ${ok ? "" : on ? "w" : "n"}">${ok ? "●" : "▲"} ${esc(label)}${ok ? (extra ? ` · ${esc(extra)}` : "") : on ? ` · ${esc(s.errors?.[0] ?? "error")}` : " · not connected"}</span>`;
  };
  const delta = (cur: number, prev: number) => (prev ? `<span class="${cur >= prev ? "up" : "down"}">${cur >= prev ? "▲" : "▼"} ${Math.abs(((cur - prev) / prev) * 100).toFixed(0)}%</span> vs ${num(prev)} prev` : "");
  const kpi = (label: string, v: string, note = "") => `<div class="kpi"><div class="l">${esc(label)}</div><div class="v">${v}</div><div class="n">${note}</div></div>`;
  const roas = (v: number | null) => (v == null ? "—" : `${v.toFixed(2)}×`);

  // Heat-shade a cell relative to the column max.
  const heat = (v: number, max: number, rgb = "79,70,229") => `<span class="heat" style="background:rgba(${rgb},${max ? (0.06 + 0.32 * (v / max)).toFixed(2) : 0})">${num(v)}</span>`;
  const stageMax = Math.max(1, ...d.locations.flatMap((l) => STAGES.map((s) => l.stages[s] ?? 0)));
  const leadMax = Math.max(1, ...d.locations.map((l) => l.leads));
  const locRow = (r: LocationRow, name: string, foot = false) => `<tr>${[
    esc(name), foot ? num(r.leads) : heat(r.leads, leadMax), ...STAGES.map((s) => (foot ? num(r.stages[s] ?? 0) : heat(r.stages[s] ?? 0, stageMax, s.startsWith("Lost") || s === "Unresponsive" ? "180,35,24" : s === "Membership Sold" ? "15,122,61" : "79,70,229"))),
    num(r.trials), `${num(r.converted)}<span class="s">${pctStr(r.conversionRate)}</span>`,
    `${num(r.momenceMeta)}<span class="s">${num(r.metaLeads)} on Meta</span>`, inr(r.metaSpend),
    `${num(r.momenceGoogle)}<span class="s">${num(r.googleLeads)} on Google</span>`, inr(r.googleSpend),
    num(r.submissions), num(r.matched), num(r.momenceOnly), num(r.missing),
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
    <div><div class="track"><div class="fill" style="width:${((c.platformLeads / lMax) * 100).toFixed(1)}%;background:#c7d2fe"></div><div class="fill" style="position:absolute;top:3px;height:8px;width:${((c.momenceLeads / lMax) * 100).toFixed(1)}%;background:var(--acc)"></div></div><div class="lbl">${num(c.platformLeads)} platform · <b style="color:var(--acc)">${num(c.momenceLeads)} Momence</b> · ${num(c.converted)} conv.</div></div></div>`).join("");

  // Creative cards, ranked by Momence leads then spend.
  const ranked = [...d.ads].sort((a, b) => b.momenceLeads - a.momenceLeads || b.spend - a.spend);
  const cpls = d.ads.filter((a) => a.momenceLeads > 0 && a.costPerMomenceLead != null).map((a) => a.costPerMomenceLead!).sort((a, b) => a - b);
  const q1 = cpls[Math.floor(cpls.length * 0.25)] ?? 0;
  const card = (a: AdPerf, i: number) => {
    const c = creatives[a.adId];
    const img = safeUrl(c?.thumbnail ?? c?.image);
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
      <div><span>Impr.</span><b>${num(a.impressions)}</b></div><div><span>Clicks · CPC</span><b>${num(a.clicks)}</b> <small style="color:var(--mut)">${inr(a.cpc)}</small></div><div><span>Submissions</span><b>${num(a.submissions)}</b></div><div><span>All conv.</span><b>${num(a.platformConversions)}</b></div>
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
  const PC: Record<string, string> = { Meta: "#1877f2", Google: "#ea4335", Other: "#6b7280", All: "#4f46e5" };
  const fRows = (d.funnel ?? []).filter((f) => f.platform === "All" || f.submissions || f.platformLeads || f.momenceChannel);
  const fMax = Math.max(1, ...fRows.map((f) => Math.max(f.platformLeads, f.submissions, f.momenceChannel)));
  const fStep = (l: string, v: number, col: string, note = "") => `<div class="st"><div class="lr"><span>${esc(l)}</span><b>${num(v)}</b></div><div class="tr"><i style="width:${Math.min(100, (v / fMax) * 100).toFixed(1)}%;background:${col}"></i></div>${note ? `<div class="nt">${note}</div>` : ""}</div>`;
  const funnelCards = fRows.map((f) => { const c = PC[f.platform]; const dup = f.submissions - f.unique; return `<div class="fc${f.platform === "All" ? " all" : ""}" style="border-top-color:${c}"><h4>${f.platform === "All" ? "Combined" : f.platform === "Other" ? "Other / organic" : esc(f.platform)}${f.spend ? `<small>${inr(f.spend)} spend</small>` : ""}</h4>
    ${f.platform !== "Other" ? fStep("Platform-reported leads", f.platformLeads, c + "66", f.spend && f.platformLeads ? `${inr(f.spend / f.platformLeads)} each · not de-duplicated` : "not de-duplicated") : ""}
    ${fStep("Website submissions", f.submissions, c + "99")}
    ${fStep("Unique people (de-duplicated)", f.unique, c + "cc", dup > 0 ? `${num(dup)} repeat submission${dup > 1 ? "s" : ""} removed` : "")}
    ${fStep("New Momence leads this week", f.inMomence, c, f.unique ? `${pctStr((f.inMomence / f.unique) * 100)} of unique people` : "")}
    ${fStep("Not counted in Momence", f.notInMomence, "#f59e0b")}
    <div>${Object.entries(f.reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="rp">${esc(REASON_LABEL[k] ?? k)} <b>${num(n)}</b></span>`).join("")}</div>
    <div class="nt" style="margin-top:8px;border-top:1px solid var(--line);padding-top:6px;font-size:11.5px;color:var(--mut)">Momence leads on this channel: <b style="color:var(--ink)">${num(f.momenceChannel)}</b></div></div>`; }).join("");
  let sec = 0;
  const head = (title: string, desc = "") => `<h2><span class="no">${String(++sec).padStart(2, "0")}</span>${title}</h2>${desc ? `<div class="desc">${desc}</div>` : ""}`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>PM Week report · ${esc(d.week.label)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body>
<div class="hero"><div class="page">
<div class="eyebrow">Physique 57 India · Lead intelligence</div>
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

${fRows.length ? `<section>${head("Lead funnel: ads → website → Momence", "Platform leads are Meta/Google pixel or conversion events (not de-duplicated, include view-through). Submissions split by click ID (fbclid → Meta, gclid → Google), else UTMs; de-duplicated by phone / email / Momence ID. Every submission not counted is listed with evidence in the last section.")}<div class="fun">${funnelCards}</div></section>` : ""}
<section>${head("Key insights", "Generated from this week's numbers. Red = act now, amber = watch, green = what's working.")}
<div class="ins">${ins.map((i) => { const k = tone(i); return `<div class="in ${k}"><b>${toneLabel[k]}</b>${esc(i)}</div>`; }).join("")}</div></section>

<section>${head("Leads by location", `Momence stages for the week's website leads, with ad delivery by campaign-name location and website-backend matching. Shading is relative within each column group. Previous week: ${num(p.leads)} leads, ${num(p.trials)} trials, ${num(p.converted)} converted.`)}
<div class="wrap"><table><thead><tr><th>Location</th><th>Leads</th>${STAGES.map((s) => `<th>${esc(s)}</th>`).join("")}<th>Trials</th><th>Converted</th><th>Meta → Momence</th><th>Meta spend</th><th>Google → Momence</th><th>Google spend</th><th>Submissions</th><th>Matched</th><th>Momence only</th><th>Not in Momence</th></tr></thead>
<tbody>${d.locations.map((l) => locRow(l, l.studio)).join("")}</tbody><tfoot>${locRow(d.total, "Total", true)}</tfoot></table></div></section>

${d.sources.backend.configured ? `<section>${head("Reconciliation", "How website submissions, Momence leads and platform-reported leads relate.")}
<div class="recon">
<div class="rc"><div class="t">Website backend</div><div class="eq">${num(r.submissions)} <small>submissions · ${num(r.uniquePeople)} people</small></div>${stack([["Counted in Momence", r.matchedSubmissions, COLORS[0]], ...reasons.map(([k, n], i) => [REASON_LABEL[k] ?? k, n, COLORS[i + 1]] as [string, number, string])], r.submissions)}</div>
<div class="rc"><div class="t">Momence (source of truth)</div><div class="eq">${num(r.momenceLeads)} <small>website leads</small></div>${stack([["Matched to a submission", r.matchedLeads, COLORS[0]], ["No backend submission", r.momenceOnly, COLORS[1]]], r.momenceLeads)}</div>
<div class="rc"><div class="t">Ad platforms</div><div class="eq">${num(t.platformLeads)} <small>platform leads → ${num(t.adLeads)} in Momence</small></div>${stack([["Reached Momence", Math.min(t.adLeads, t.platformLeads), COLORS[0]], ["Platform-only (repeat / view-through)", Math.max(0, t.platformLeads - t.adLeads), COLORS[1]]], Math.max(t.platformLeads, t.adLeads))}</div>
</div></section>` : ""}

<section>${head("Campaign performance", "Spend against leads: light bar = platform-reported leads, dark bar = leads that reached Momence.")}
<div class="bars">${bars}</div>
<h3>Campaign table</h3>
<div class="wrap"><table><thead>${perfHead("Campaign")}</thead><tbody>${d.campaigns.map((c) => `<tr><td>${esc(c.campaignName)}<span class="s">${esc(c.platform)}${c.studio && c.studio !== "Unattributed" ? ` · ${esc(c.studio)}` : ""}</span></td>${perfCells(c)}</tr>`).join("")}</tbody><tfoot>${totalRow}</tfoot></table></div></section>

<section>${head("Creative & ad performance", `${num(d.ads.length)} ads ranked by Momence leads. Efficient = cost per Momence lead in the best quarter. ≈ = lead assigned to this ad by weighted pick (no per-person ad ID from Meta).`)}
<div class="cards">${ranked.map(card).join("")}</div>
<h3>Ad table</h3>
<div class="wrap"><table><thead>${perfHead("Ad")}</thead><tbody>${d.ads.map((a) => `<tr><td>${esc(a.adName)}<span class="s">${esc(a.campaignName)} · ${esc(a.adsetName)}</span></td>${perfCells(a, !!a.modelled)}</tr>`).join("")}</tbody><tfoot>${totalRow}</tfoot></table></div>
${d.unmatchedMomence.length ? `<div class="desc" style="margin-top:10px">Channel leads at locations with no campaign data that week: ${d.unmatchedMomence.map((u) => `${esc(u.platform)} · ${esc(u.key)} (${num(u.leads)})`).join(" · ")}</div>` : ""}</section>

${d.sources.backend.configured ? `<section>${head(`Not counted in Momence · ${num(d.missing.length)} submissions`, `Each website submission is matched by Momence ID / member ID, then phone, then email. For every one not counted as a new lead this week: the reason, what to do, and each lookup that was run. ${Object.entries(d.reasonCounts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(REASON_LABEL[k] ?? k)}: ${num(n)}`).join(" · ")}. Phones masked to the last 4 digits.`)}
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
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // block spreadsheet formula injection
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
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

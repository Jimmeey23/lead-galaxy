import type { PmWeekData } from "./pmweek-data";
import type { AdPerf, LocationRow } from "./pmweek-report";
import type { Creative } from "./ads/creatives";
import { inr, num, pctStr } from "./format";

const STAGES = ["New / Contacted", "Trial Scheduled", "Trial Completed", "Membership Sold", "Lost / Not Interested", "Unresponsive"];
const REASON_LABEL: Record<string, string> = {
  duplicate: "Duplicate submission", existing: "Already in Momence earlier", later: "Reached Momence after the week",
  otherSource: "Different source in Momence", notWebsiteScope: "Excluded from scope", syncError: "Sync error", incomplete: "Incomplete submission", notFound: "Never reached Momence",
};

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
  if (d.ads.some((a) => a.modelled)) out.push("Ad-level Momence outcomes marked ≈ are modelled: Meta website-conversion ads do not pass an ad ID per person, so each lead is split across its studio's ads by that day's Meta-reported lead share.");
  return out;
}

const css = `
*{box-sizing:border-box}body{font:13px/1.45 -apple-system,Segoe UI,Roboto,sans-serif;color:#1c1c1e;margin:0;padding:28px 34px;background:#fff}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px;padding-bottom:4px;border-bottom:2px solid #1c1c1e}h3{font-size:13px;margin:14px 0 6px}
.sub{color:#6b6b70;font-size:12px}.kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin-top:12px}
.kpi{border:1px solid #e3e3e6;border-radius:8px;padding:8px 10px}.kpi b{display:block;font-size:18px}.kpi span{color:#6b6b70;font-size:11px}
table{border-collapse:collapse;width:100%;font-size:11.5px;margin-top:4px}th,td{padding:5px 7px;border-bottom:1px solid #ececef;text-align:right;white-space:nowrap}
th{background:#f4f4f6;font-size:10px;text-transform:uppercase;color:#55555a}th:first-child,td:first-child{text-align:left;white-space:normal}
tfoot td{font-weight:700;border-top:2px solid #1c1c1e;background:#fafafa}ul.ins li{margin:3px 0}
.chip{display:inline-block;border-radius:10px;padding:1px 8px;font-size:11px;margin-right:6px;background:#eef6ee;color:#1d6b2b}.chip.w{background:#fdf2e3;color:#8a5300}.chip.n{background:#f0f0f2;color:#55555a}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:12px}.card{border:1px solid #e3e3e6;border-radius:10px;padding:10px;display:flex;gap:10px;break-inside:avoid}
.card img{width:110px;height:110px;object-fit:cover;border-radius:6px;background:#f0f0f2;flex-shrink:0}.ph{width:110px;height:110px;border-radius:6px;background:#f0f0f2;flex-shrink:0;display:flex;align-items:center;justify-content:center;color:#999;font-size:10px}
.card .t{font-weight:600}.card .m{display:grid;grid-template-columns:1fr 1fr;gap:1px 10px;font-size:11px;margin-top:5px}.card .m span{color:#6b6b70}
.muted{color:#6b6b70}.box{border:1px solid #e3e3e6;border-radius:8px;padding:8px 12px;margin:6px 0}.bar{display:inline-block;height:8px;background:#5b6cff;border-radius:3px;vertical-align:middle}
.wrap{overflow-x:auto}@media print{body{padding:0;font-size:10px}table{font-size:8.5px}th,td{padding:3px 4px}@page{size:A4 landscape;margin:10mm}h2{break-after:avoid}tr,.card{break-inside:avoid}.noprint{display:none}}
`;

export function exportHtml(d: PmWeekData, creatives: Record<string, Creative>): string {
  const t = totals(d);
  const ins = insights(d, t);
  const src = (label: string, s: { configured?: boolean; connected?: boolean; errors?: string[] }, extra = "") => {
    const on = s.configured ?? s.connected;
    const ok = on && !s.errors?.length;
    return `<span class="chip ${ok ? "" : on ? "w" : "n"}">${esc(label)}: ${ok ? `ok${extra ? ` · ${esc(extra)}` : ""}` : on ? `error — ${esc(s.errors?.[0] ?? "")}` : "not connected"}</span>`;
  };
  const kpi = (label: string, v: string, note = "") => `<div class="kpi"><span>${esc(label)}</span><b>${v}</b><span>${esc(note)}</span></div>`;
  const p = d.prevTotal;

  const locRow = (r: LocationRow, name: string, tag = "td") => `<tr>${[
    esc(name), num(r.leads), ...STAGES.map((s) => num(r.stages[s] ?? 0)), num(r.trials), `${num(r.converted)} <span class="muted">${pctStr(r.conversionRate)}</span>`,
    num(r.momenceMeta), num(r.metaLeads), inr(r.metaSpend), num(r.momenceGoogle), num(r.googleLeads), inr(r.googleSpend),
    num(r.submissions), num(r.matched), num(r.momenceOnly), num(r.missing),
  ].map((v) => `<${tag}>${v}</${tag}>`).join("")}</tr>`;

  const perfHead = `<tr><th>Name</th><th>Spend</th><th>Impr.</th><th>Clicks</th><th>CTR</th><th>CPC</th><th>Platform leads</th><th>CPL (platform)</th><th>Submissions</th><th>Momence leads</th><th>Cost / Momence lead</th><th>Trials</th><th>Trial %</th><th>Converted</th><th>Conv. %</th><th>Cost / conv.</th><th>Sales</th><th>ROAS</th><th>Not in Momence</th></tr>`;
  const perfRow = (a: AdPerf, name: string) => `<tr><td>${name}</td><td>${inr(a.spend)}</td><td>${num(a.impressions)}</td><td>${num(a.clicks)}</td><td>${pctStr(a.ctr)}</td><td>${inr(a.cpc)}</td><td>${cnt(a.platformLeads)}</td><td>${inr(a.cplPlatform)}</td><td>${cnt(a.submissions)}</td><td>${cnt(a.momenceLeads)}${a.modelled ? " ≈" : ""}</td><td>${inr(a.costPerMomenceLead)}</td><td>${cnt(a.trials)}</td><td>${pctStr(a.trialRate)}</td><td>${cnt(a.converted)}</td><td>${pctStr(a.conversionRate)}</td><td>${inr(a.costPerConversion)}</td><td>${inr(a.sales)}</td><td>${a.roas == null ? "—" : `${a.roas.toFixed(2)}×`}</td><td>${cnt(a.missing)}</td></tr>`;
  const totalRow = `<tr><td>Total</td><td>${inr(t.spend)}</td><td>${num(t.impressions)}</td><td>${num(t.clicks)}</td><td>${pctStr(t.ctr)}</td><td>${inr(t.cpc)}</td><td>${cnt(t.platformLeads)}</td><td>${inr(t.cplPlatform)}</td><td>${cnt(d.ads.reduce((n, a) => n + a.submissions, 0))}</td><td>${cnt(t.adLeads)}</td><td>${inr(t.cpl)}</td><td>${cnt(t.adTrials)}</td><td>${pctStr(t.adLeads ? (t.adTrials / t.adLeads) * 100 : 0)}</td><td>${cnt(t.adConv)}</td><td>${pctStr(t.adLeads ? (t.adConv / t.adLeads) * 100 : 0)}</td><td>${inr(t.cpa)}</td><td>${inr(t.sales)}</td><td>${t.roas == null ? "—" : `${t.roas.toFixed(2)}×`}</td><td>${cnt(d.ads.reduce((n, a) => n + a.missing, 0))}</td></tr>`;

  const maxLeads = Math.max(1, ...d.ads.map((a) => a.momenceLeads));
  const card = (a: AdPerf) => {
    const c = creatives[a.adId];
    const img = safeUrl(c?.thumbnail ?? c?.image);
    const link = safeUrl(c?.adsManagerUrl) || safeUrl(c?.postUrl);
    return `<div class="card">${img ? `<img src="${esc(img)}" alt="">` : `<div class="ph">${a.platform === "Google" ? "Google ad" : "no preview"}</div>`}<div style="min-width:0;flex:1">
      <div class="t">${esc(a.adName)}</div><div class="muted" style="font-size:10.5px">${esc(a.platform)} · ${esc(a.campaignName)}${a.adsetName ? ` · ${esc(a.adsetName)}` : ""}${c?.format ? ` · ${esc(c.format)}` : ""} · ID ${esc(a.adId)}</div>
      ${c?.headline ? `<div style="margin-top:4px;font-weight:500">${esc(c.headline)}</div>` : ""}${c?.primaryText ? `<div class="muted" style="font-size:11px;max-height:46px;overflow:hidden">${esc(c.primaryText)}</div>` : ""}${c?.cta ? `<div class="muted" style="font-size:10.5px">CTA: ${esc(c.cta.replace(/_/g, " ").toLowerCase())}</div>` : ""}
      <div class="m"><div><span>Spend</span> ${inr(a.spend)}</div><div><span>CTR</span> ${pctStr(a.ctr)}</div><div><span>Platform leads</span> ${cnt(a.platformLeads)}</div><div><span>CPL (platform)</span> ${inr(a.cplPlatform)}</div>
      <div><span>Momence leads</span> ${cnt(a.momenceLeads)}${a.modelled ? " ≈" : ""}</div><div><span>Cost / lead</span> ${inr(a.costPerMomenceLead)}</div><div><span>Trials</span> ${cnt(a.trials)}</div><div><span>Converted</span> ${cnt(a.converted)}</div></div>
      <div style="margin-top:4px"><span class="bar" style="width:${Math.round((a.momenceLeads / maxLeads) * 100)}%"></span></div>
      ${link ? `<div style="font-size:10.5px;margin-top:3px"><a href="${esc(link)}">Open ad</a></div>` : ""}</div></div>`;
  };

  const r = d.reconciliation;
  const reasonLine = Object.entries(d.reasonCounts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${num(n)} ${esc((REASON_LABEL[k] ?? k).toLowerCase())}`).join(", ");

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>PM Week report · ${esc(d.week.label)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body>
<h1>PM Week report · ${esc(d.week.label)}</h1>
<div class="sub">Wednesday → Tuesday, IST · website leads only · Momence created date is the source of truth · previous week ${esc(d.prevWeek.label)} · generated ${esc(new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }))} IST</div>
<div style="margin-top:8px">${src("Momence", d.sources.momence)}${src("Meta Ads", d.sources.meta, `${d.sources.meta.ads} ad-days`)}${src("Google Ads", d.sources.google, `${d.sources.google.ads} ad-days`)}${src("Website backend", d.sources.backend, `${d.sources.backend.rows} submissions`)}</div>
<button class="noprint" onclick="print()" style="margin-top:10px">Print / save as PDF</button>

<h2>Summary</h2>
<div class="kpis">
${kpi("Website leads (Momence)", num(t.leads), wow(t.leads, p.leads))}${kpi("Trials", num(t.trials), wow(t.trials, p.trials))}${kpi("Converted", num(t.converted), `${pctStr(t.convRate)} of leads`)}
${kpi("Ad spend", inr(t.spend), `Meta ${inr(t.metaSpend)} · Google ${inr(t.googleSpend)}`)}${kpi("Platform leads", cnt(t.platformLeads), `${inr(t.cplPlatform)} per lead`)}
${kpi("Ad-attributed Momence leads", cnt(t.adLeads), `${inr(t.cpl)} per lead`)}${kpi("Cost per conversion", inr(t.cpa), `${cnt(t.adConv)} ad-attributed conversion${t.adConv === 1 ? "" : "s"}`)}
${kpi("Sales from ad leads", inr(t.sales), t.roas == null ? "" : `ROAS ${t.roas.toFixed(2)}×`)}${kpi("CTR · CPC", `${pctStr(t.ctr)} · ${inr(t.cpc)}`, `${num(t.clicks)} clicks / ${num(t.impressions)} impressions`)}
</div>

<h2>Key insights</h2>
<ul class="ins">${ins.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>

<h2>Leads by location</h2>
<div class="wrap"><table><thead><tr><th>Location</th><th>Leads</th>${STAGES.map((s) => `<th>${esc(s)}</th>`).join("")}<th>Trials</th><th>Converted</th><th>Meta · in Momence</th><th>Meta · platform leads</th><th>Meta spend</th><th>Google · in Momence</th><th>Google · platform conv.</th><th>Google spend</th><th>Submissions</th><th>Matched</th><th>Momence only</th><th>Not in Momence</th></tr></thead>
<tbody>${d.locations.map((l) => locRow(l, l.studio)).join("")}</tbody><tfoot>${locRow(d.total, "Total")}</tfoot></table></div>
<div class="sub">Previous week: ${num(p.leads)} leads, ${num(p.trials)} trials, ${num(p.converted)} converted.</div>

${d.sources.backend.configured ? `<h2>Reconciliation</h2>
<div class="box"><b>Website backend → Momence.</b> ${num(r.submissions)} submissions (${num(r.uniquePeople)} unique people) = ${num(r.matchedSubmissions)} counted as this week's Momence leads + ${num(r.notCounted)} not counted${reasonLine ? ` (${reasonLine})` : ""}.</div>
<div class="box"><b>Momence (source of truth).</b> ${num(r.momenceLeads)} website leads = ${num(r.matchedLeads)} matched to a submission + ${num(r.momenceOnly)} with no backend submission.</div>
<div class="box"><b>Platforms.</b> Meta/Google report ${cnt(t.platformLeads)} leads from their own pixel/tag events, which are not de-duplicated against Momence and include view-through conversions.</div>` : ""}

<h2>Campaign performance</h2>
<div class="wrap"><table><thead>${perfHead}</thead><tbody>${d.campaigns.map((c) => perfRow(c, `${esc(c.campaignName)}<div class="muted" style="font-size:10px">${esc(c.platform)}${c.studio && c.studio !== "Unattributed" ? ` · ${esc(c.studio)}` : ""}</div>`)).join("")}</tbody><tfoot>${totalRow}</tfoot></table></div>

<h2>Creative &amp; ad performance</h2>
<div class="sub" style="margin-bottom:8px">${num(d.ads.length)} ads, sorted by spend. Bar = Momence leads relative to the best ad.</div>
<div class="cards">${d.ads.map(card).join("")}</div>
<h3>Ad table</h3>
<div class="wrap"><table><thead>${perfHead.replace("<th>Name</th>", "<th>Ad</th>")}</thead><tbody>${d.ads.map((a) => perfRow(a, `${esc(a.adName)}<div class="muted" style="font-size:10px">${esc(a.campaignName)} · ${esc(a.adsetName)}</div>`)).join("")}</tbody><tfoot>${totalRow}</tfoot></table></div>
${d.unmatchedMomence.length ? `<div class="sub" style="margin-top:6px">Channel leads at locations with no live ads that week: ${d.unmatchedMomence.map((u) => `${esc(u.platform)} “${esc(u.key)}” (${num(u.leads)})`).join(" · ")}</div>` : ""}

${d.sources.backend.configured ? `<h2>Submitted on the website but not counted in Momence (${num(d.missing.length)})</h2>
<div class="wrap"><table><thead><tr><th>Submitted</th><th>Person</th><th>Location</th><th>Platform / campaign</th><th>Reason</th><th>Momence match</th></tr></thead><tbody>
${d.missing.map((m) => `<tr><td>${esc(m.date)}</td><td style="text-align:left;white-space:normal">${esc(m.name || "—")}<div class="muted" style="font-size:10px">${esc([maskPhone(m.phone), m.email].filter(Boolean).join(" · "))}</div></td><td style="text-align:left">${esc(m.location)}</td><td style="text-align:left;white-space:normal">${esc(m.platform)}<div class="muted" style="font-size:10px">${esc(m.campaign || "—")}</div></td><td style="text-align:left;white-space:normal"><b>${esc(REASON_LABEL[m.reasonKey] ?? m.reasonKey)}</b><div class="muted" style="font-size:10.5px">${esc(m.reason)}</div></td><td style="text-align:left">${m.matchedLeadId ? `#${esc(m.matchedLeadId)} by ${esc(m.matchedBy)}` : "none"}</td></tr>`).join("")}
</tbody></table></div>` : ""}

<h2>Method &amp; definitions</h2>
<ul class="ins">
<li>Week: Wednesday 00:00 to Tuesday 23:59 IST. Leads counted by Momence created date; website-source leads only.</li>
<li>Trials: first check-in after the lead was created. Converted: verified from Sales data. Sales: lifetime value of converted ad-attributed leads.</li>
<li>Channel: a Momence lead is Meta when its website submission carried an fbclid/fbc (Google: gclid); without the backend, all website leads at a studio with live Meta ads.</li>
<li>Campaign ↔ location by campaign name. Ad-level Momence outcomes (≈) are allocated by each ad's share of that day's Meta-reported leads, then week share, then spend share. An exact ad ID in UTMs always wins.</li>
<li>Submissions are matched to Momence by Momence ID/member ID, then phone, then email. Phones are masked to the last four digits.</li>
</ul>
</body></html>`;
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
  if (table === "missing") {
    return csv([["Submitted", "Name", "Phone (last 4)", "Email", "Location", "Platform", "Campaign", "Ad ID", "Reason", "Detail", "Momence lead", "Matched by"],
      ...d.missing.map((m) => [m.date, m.name, m.phone.slice(-4), m.email, m.location, m.platform, m.campaign, m.adId ?? "", REASON_LABEL[m.reasonKey] ?? m.reasonKey, m.reason, m.matchedLeadId ?? "", m.matchedBy ?? ""])]);
  }
  const rows = table === "campaigns" ? d.campaigns : d.ads;
  return csv([["Platform", "Campaign", "Ad set", "Ad", "Ad ID", "Location", "Format", "Headline", "Primary text", "CTA", "Spend", "Impressions", "Clicks", "CTR %", "CPC", "Platform leads", "CPL (platform)", "Submissions", "Momence leads", "Cost / Momence lead", "Trials", "Trial %", "Converted", "Conversion %", "Cost / conversion", "Sales", "ROAS", "Not in Momence", "Modelled", "Thumbnail URL"],
    ...rows.map((a) => {
      const c = creatives[a.adId];
      return [a.platform, a.campaignName, a.adsetName, a.adName, a.adId, a.studio, c?.format ?? "", c?.headline ?? "", c?.primaryText ?? "", c?.cta ?? "", r2(a.spend), a.impressions, a.clicks, r2(a.ctr), r2(a.cpc), r2(a.platformLeads), r2(a.cplPlatform), r2(a.submissions), r2(a.momenceLeads), r2(a.costPerMomenceLead), r2(a.trials), r2(a.trialRate), r2(a.converted), r2(a.conversionRate), r2(a.costPerConversion), r2(a.sales), r2(a.roas), r2(a.missing), a.modelled ? "yes" : "", c?.thumbnail ?? ""];
    })]);
}

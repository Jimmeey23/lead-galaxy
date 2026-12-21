/**
 * Fills Center, Associate, Class Type, Remarks, Channel, UTMs and follow-ups for leads that exist in
 * Momence but not in the PM leads sheet. Momence's public API omits these custom fields; only the
 * per-lead dashboard endpoint has them. Details are cached per lead, fetched in the background, and the
 * leads are then appended to the sheet so the sheet becomes complete (and later edits can be written).
 */
import { momenceFetch, momenceConfigured } from "./momence-auth";
import { appendLeadsToSheet, writeLeadsToSheet } from "./sheet-write";
import { cleanDate } from "./sheet";
import type { Lead } from "./types";

export type MomenceDetail = {
  center: string; associate: string; classType: string; remarks: string; channel: string;
  utmSource: string; utmMedium: string; utmCampaign: string; utmContent: string;
  followUps: { date: string | null; comment: string }[];
};

const g = globalThis as unknown as { __momDetails?: Map<string, MomenceDetail>; __momBackfill?: Promise<BackfillResult> | null };
const details: Map<string, MomenceDetail> = (g.__momDetails ??= new Map());

const CONCURRENCY = 6;
/** "barre-57" → "Barre 57" (form submissions store slugs; the sheet uses labels). */
const unslug = (v: string) => {
  if (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(v)) return v.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  if (/^[a-z]+([A-Z0-9][a-z0-9]*)+$/.test(v)) return v.replace(/([A-Z0-9])/g, " $1").replace(/^./, (c) => c.toUpperCase());
  return v;
};
/** Leads newer than this are left to the existing sheet feed before we append them ourselves. */
const APPEND_GRACE_DAYS = 2;

async function fetchDetail(hostId: string, id: string): Promise<MomenceDetail | null> {
  const page = `https://momence.com/dashboard/${hostId}/leads/${id}`;
  const headers = {
    accept: "application/json, text/plain, */*", origin: "https://momence.com", referer: page, "x-origin": page,
    "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36",
  };
  const base = `https://momence.com/_api/primary/host/${hostId}/customer-leads/${id}`;
  type FieldValue = { data?: { string?: string } | null; serialized?: string | null; customerLeadsField?: { code?: string } };
  let values: FieldValue[] | null = null;
  const res = await momenceFetch(base, { headers });
  if (res.ok) values = ((await res.json()) as { activeFields?: FieldValue[] }).activeFields ?? [];
  else {
    await res.body?.cancel();
    if (res.status === 403) return null; // lead is not in this account
    // The lead page endpoint fails for some leads (empty 400); the lead's form submissions carry the same fields.
    const rr = await momenceFetch(`${base}/registration-requests`, { headers });
    if (!rr.ok) { await rr.body?.cancel(); return null; }
    const reqs = ((await rr.json()) as { payload?: { createdAt?: string; fieldValues?: FieldValue[] }[] }).payload ?? [];
    values = reqs.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")).flatMap((r) => r.fieldValues ?? []);
  }
  const f = new Map<string, string>();
  for (const a of values) {
    const code = a.customerLeadsField?.code;
    const v = (a.data?.string ?? a.serialized ?? "").trim();
    if (code && v && !f.has(code)) f.set(code, v);
  }
  const s = (k: string) => f.get(k) ?? "";
  const fu = (d: string, c: string) => ({ date: cleanDate(s(d)), comment: s(c) });
  return {
    center: s("center"), associate: s("associate"), classType: unslug(s("type")), remarks: s("remarks"), channel: s("channel"),
    utmSource: s("utm_source"), utmMedium: s("utm_medium"), utmCampaign: s("utm_campaign") || s("campaign"), utmContent: s("utm_content"),
    followUps: [fu("fu1D", "fu1C"), fu("fu2D", "fu2C"), fu("FU3D", "FU3C"), fu("fu4D", "fu4C")],
  };
}

/** Copies a cached Momence detail onto a lead. Returns true when the centre changed (studio needs recomputing). */
export function applyDetail(l: Lead): boolean {
  const d = details.get(l.id);
  if (!d) return false;
  const centerBefore = l.center;
  if (d.center) l.center = d.center;
  if (d.associate) l.associate = d.associate;
  if (d.classType) l.classType = d.classType;
  if (d.remarks) l.remarks = d.remarks;
  if (d.channel) l.channel = d.channel;
  l.utmSource ||= d.utmSource; l.utmMedium ||= d.utmMedium; l.utmCampaign ||= d.utmCampaign; l.utmContent ||= d.utmContent;
  if (d.followUps.some((x) => x.date || x.comment)) {
    l.followUps = d.followUps;
    const dates = d.followUps.flatMap((x) => (x.date ? [x.date] : [])).sort();
    l.followUpCount = d.followUps.filter((x) => x.date || x.comment).length;
    l.firstFollowUp = dates[0] ?? null;
  }
  l.issues = l.issues.filter((i) => !(i === "Missing associate" && d.associate) && !(i === "Missing center" && d.center));
  return l.center !== centerBefore;
}

/** Keeps the cache in step with an edit Momence accepted, so a resync does not bring back old values. */
export function rememberEdit(id: string, patch: Partial<Lead>) {
  const d = details.get(id);
  if (!d) return;
  for (const k of ["center", "associate", "classType", "remarks", "channel"] as const) if (typeof patch[k] === "string") d[k] = patch[k] as string;
  if (patch.followUps) d.followUps = patch.followUps.map((x) => ({ ...x }));
}

const daysAgo = (n: number) => new Date(Date.now() + 330 * 60_000 - n * 86_400_000).toISOString().slice(0, 10);

/**
 * Fetches missing details for Momence-only leads, applies them via `apply`, then appends those leads to
 * the sheet. One run at a time; safe to call on every sync.
 */
export type BackfillResult = { fetched: number; remaining: number; appended: number; sheetCellsFilled?: number; error?: string };

const blank = (v: string, none: string) => !v || v === none;
/** Sheet leads missing Center or Associate: Momence may have them (the sheet feed is not always complete). */
const sheetGap = (l: Lead) => l.inSheet !== false && (blank(l.center, "Unassigned") || blank(l.associate, "Unassigned"));
const checkedGaps = ((globalThis as unknown as { __momGapChecked?: Set<string> }).__momGapChecked ??= new Set());

export function backfillMomenceOnly(getLeads: () => Lead[], apply: (changed: Lead[]) => void, budgetMs = Infinity, includeSheetGaps = false): Promise<BackfillResult> {
  if (g.__momBackfill) return g.__momBackfill;
  if (!momenceConfigured()) return Promise.resolve({ fetched: 0, remaining: 0, appended: 0, error: "Momence login not configured" });
  const until = Date.now() + budgetMs;
  const run = async (): Promise<BackfillResult> => {
    const all = getLeads();
    const gaps = includeSheetGaps ? all.filter((l) => sheetGap(l) && /^\d+$/.test(l.id) && !checkedGaps.has(l.id)) : [];
    // Remember what each gap lead looked like before Momence filled it, to write only the filled cells.
    const before = new Map(gaps.map((l) => [l.id, { center: l.center, associate: l.associate, classType: l.classType }]));
    const todo = [...all.filter((l) => l.inSheet === false && /^\d+$/.test(l.id) && !details.has(l.id)), ...gaps];
    let fetched = 0, tried = 0;
    for (let i = 0; i < todo.length && Date.now() < until; i += CONCURRENCY * 10) {
      const chunk = todo.slice(i, i + CONCURRENCY * 10);
      const got: Lead[] = [];
      for (let k = 0; k < chunk.length && Date.now() < until; k += CONCURRENCY) {
        const part = chunk.slice(k, k + CONCURRENCY);
        tried += part.length;
        await Promise.all(part.map(async (l) => {
          try {
            const d = await fetchDetail(l.hostId, l.id);
            if (before.has(l.id)) checkedGaps.add(l.id);
            if (d) { details.set(l.id, d); got.push(l); }
          } catch { /* retried next run */ }
        }));
      }
      fetched += got.length;
      // Apply to the live lead objects (the list may have been replaced by a newer sync meanwhile).
      const live = new Map(getLeads().map((l) => [l.id, l]));
      apply(got.map((l) => live.get(l.id)).filter((l): l is Lead => !!l));
    }
    const cutoff = daysAgo(APPEND_GRACE_DAYS);
    const toAppend = getLeads().filter((l) => l.inSheet === false && details.has(l.id) && l.createdAt && l.createdAt <= cutoff);
    const ap = toAppend.length ? await appendLeadsToSheet(toAppend) : { appended: 0 };
    // Fill blank Center/Associate/Class Type cells in existing sheet rows with what Momence has.
    const live = new Map(getLeads().map((l) => [l.id, l]));
    const fills = [...before].flatMap(([id, b]) => {
      const l = live.get(id);
      if (!l) return [];
      const v: Record<string, string> = {};
      if (blank(b.center, "Unassigned") && !blank(l.center, "Unassigned")) v["Center"] = l.center;
      if (blank(b.associate, "Unassigned") && !blank(l.associate, "Unassigned")) v["Associate"] = l.associate;
      if (blank(b.classType, "Unknown") && !blank(l.classType, "Unknown")) v["Class Type"] = l.classType;
      return Object.keys(v).length ? [{ id, values: v }] : [];
    });
    const filled = fills.length ? (await writeLeadsToSheet(fills)).filter((r) => r.ok).length : 0;
    return { fetched, remaining: todo.length - tried, appended: ap.appended, sheetCellsFilled: filled, error: ap.error };
  };
  const job = run().catch((e: Error) => ({ fetched: 0, remaining: -1, appended: 0, error: e.message })).finally(() => { g.__momBackfill = null; });
  g.__momBackfill = job;
  return job;
}

/**
 * Reporting scope, studio and stage definitions. Single source for every endpoint.
 *
 * - Website scope: any source whose name contains "website", except exactly "Website Form".
 * - Studios: canonical names; Copper + Cloves (Indiranagar) and Plash Pilates (Sadashivnagar)
 *   are separate studios. Unrecognised centres fall back to the associate's majority studio.
 * - Stage groups: six reporting groups derived from raw Momence stage names.
 */

const norm = (v: string) => v.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

export const WEBSITE_SCOPE_LABEL = "Website leads (all “Website…” sources except “Website Form”)";

export const ALL_SOURCES_SCOPE_LABEL = "All lead sources";

export function isWebsiteSource(sourceName: string): boolean {
  const s = norm(sourceName);
  return s.includes("website") && s !== "website form";
}

export const STUDIOS = {
  kenkere: "Kenkere House, Bengaluru",
  copper: "Copper + Cloves, Indiranagar",
  plash: "Plash Pilates, Sadashivnagar",
  supreme: "Supreme HQ, Bandra",
  kwality: "Kwality House, Kemps Corner",
} as const;
export const STUDIO_ORDER: string[] = [STUDIOS.kenkere, STUDIOS.copper, STUDIOS.plash, STUDIOS.supreme, STUDIOS.kwality];
const KNOWN = new Set(STUDIO_ORDER);

/** Canonical studio from a centre string, or null when the centre is not a known studio. */
export function studioFromCenter(center: string): string | null {
  const c = norm(center);
  if (!c) return null;
  if (/copper|cloves|indiranagar/.test(c)) return STUDIOS.copper;
  if (/plash|sadashiv/.test(c)) return STUDIOS.plash;
  if (/kenkere/.test(c)) return STUDIOS.kenkere;
  if (/supreme|bandra/.test(c)) return STUDIOS.supreme;
  if (/kwality|kemps/.test(c)) return STUDIOS.kwality;
  if (/bengaluru|bangalore/.test(c)) return STUDIOS.kenkere;
  return null;
}

/** Majority known studio per associate, computed from leads that carry a recognised centre. */
export function associateStudioMap(rows: { associate: string; center: string }[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const studio = studioFromCenter(r.center);
    if (!studio || !r.associate || r.associate === "Unassigned") continue;
    const m = counts.get(r.associate) ?? new Map<string, number>();
    m.set(studio, (m.get(studio) ?? 0) + 1);
    counts.set(r.associate, m);
  }
  const out = new Map<string, string>();
  for (const [assoc, m] of counts) out.set(assoc, [...m].sort((a, b) => b[1] - a[1])[0][0]);
  return out;
}

export const UNASSIGNED_STUDIO = (host: "Bengaluru" | "Mumbai") => `${host} – studio unknown`;

export function resolveStudio(
  lead: { center: string; associate: string; sourceName: string; hostId?: string },
  byAssociate: Map<string, string>,
): string {
  const direct = studioFromCenter(lead.center);
  if (direct) return direct;
  const fromSource = studioFromCenter(lead.sourceName);
  if (fromSource && fromSource !== STUDIOS.kenkere) return fromSource; // "Website Copper + Cloves" etc.
  const viaAssoc = byAssociate.get(lead.associate);
  if (viaAssoc) return viaAssoc;
  return UNASSIGNED_STUDIO(lead.hostId === "33905" ? "Bengaluru" : "Mumbai");
}

/** Studio a person attends or buys at most, from location → count tallies (unrecognised locations ignored). */
export function studioFromLocations(...tallies: Record<string, number>[]): string | null {
  const counts = new Map<string, number>();
  for (const t of tallies) for (const [loc, n] of Object.entries(t)) {
    const studio = studioFromCenter(loc);
    if (studio) counts.set(studio, (counts.get(studio) ?? 0) + n);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export const isKnownStudio = (s: string) => KNOWN.has(s);

/* ------------------------------- Stage groups ------------------------------ */
export const STAGE_GROUPS = [
  "New / Contacted",
  "Trial Scheduled",
  "Trial Completed",
  "Membership Sold",
  "Lost / Not Interested",
  "Unresponsive",
] as const;
export type StageGroup = (typeof STAGE_GROUPS)[number];

export function stageGroup(stage: string): StageGroup {
  const s = norm(stage);
  if (s === "membership sold") return "Membership Sold";
  if (/^trial (scheduled|rescheduled)/.test(s)) return "Trial Scheduled";
  if (/trial completed|post trial|after trial|trial participants|trial feedback/.test(s)) return "Trial Completed";
  if (/not interested|dropped|lost|invalid contact|language barrier|virtual classes|exhaust my current/.test(s)) return "Lost / Not Interested";
  if (/unresponsive|did not answer|no response/.test(s)) return "Unresponsive";
  return "New / Contacted";
}

/** Collapses case/whitespace variants of the same stage to one display label. */
export function canonicalStageLabel(stage: string, seen: Map<string, string>): string {
  const key = norm(stage);
  if (!key) return "Unknown";
  const hit = seen.get(key);
  if (hit) return hit;
  seen.set(key, stage.trim().replace(/\s+/g, " "));
  return seen.get(key)!;
}

/* ------------------------------ Meta ad detect ----------------------------- */
const AD_ID = /(?<!\d)(\d{15,20})(?!\d)/;
/** Finds a Meta ad ID in any UTM field; otherwise returns the ad name (utm_content) if present. */
export function adKey(l: { utmContent: string; utmTerm: string; utmCampaign: string }): { key: string; adId: string | null } {
  for (const v of [l.utmContent, l.utmTerm, l.utmCampaign]) {
    const m = AD_ID.exec(v ?? "");
    if (m) return { key: m[1], adId: m[1] };
  }
  return { key: l.utmContent || "(no ad tag)", adId: null };
}

const BENGALURU = new Set<string>([STUDIOS.kenkere, STUDIOS.copper, STUDIOS.plash]);
const MUMBAI = new Set<string>([STUDIOS.supreme, STUDIOS.kwality]);
/** City from the canonical studio; falls back to the Momence account (33905 Bengaluru, 13752 Mumbai). */
export function cityOf(studio: string, hostId?: string): string {
  if (BENGALURU.has(studio) || studio.startsWith("Bengaluru")) return "Bengaluru";
  if (MUMBAI.has(studio) || studio.startsWith("Mumbai")) return "Mumbai";
  if (hostId === "33905") return "Bengaluru";
  if (hostId === "13752") return "Mumbai";
  return "Unknown";
}

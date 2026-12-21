/**
 * Momence is the source of truth for lead existence, created date (IST), source and stage.
 * The leads sheet / backend is used to enrich and to explain count differences.
 */
import type { MomenceLead, HostKey } from "./momence-api";
import { associateStudioMap, isKnownStudio, isWebsiteSource, resolveStudio, stageGroup, STUDIO_ORDER } from "./scope";
import { isWonStage } from "./conversion";
import type { Lead } from "./types";

/** Applies Momence truth onto sheet leads and appends Momence-only leads as stubs. Mutates `leads`. */
export function applyMomenceTruth(leads: Lead[], momence: MomenceLead[], loadedHosts: HostKey[]): void {
  const byId = new Map(momence.map((m) => [m.id, m]));
  const loadedHostIds = new Set(momence.filter((m) => loadedHosts.includes(m.host)).map((m) => m.hostId));
  for (const h of loadedHosts) loadedHostIds.add(h === "bengaluru" ? "33905" : "13752");
  const sheetIds = new Set<string>();
  for (const l of leads) {
    sheetIds.add(l.id);
    l.rawSourceName ??= l.sourceName;
    l.rawStageName ??= l.stageName;
    l.inSheet = true;
    const m = byId.get(l.id);
    if (!m) {
      l.momenceVerified = false;
      // Only claim "missing" when that host's full lead list was loaded.
      l.momenceMissing = loadedHostIds.has(l.hostId);
      if (l.momenceMissing && !l.issues.includes("Not found in Momence")) l.issues.push("Not found in Momence");
      continue;
    }
    l.momenceVerified = true;
    l.momenceMissing = false;
    if (m.createdAtIST) l.createdAt = m.createdAtIST;
    l.sourceName = m.sourceName;
    l.website = isWebsiteSource(m.sourceName);
    if (m.stageName) {
      l.stageName = m.stageName;
      l.stageGroup = stageGroup(m.stageName);
      l.won = isWonStage(m.stageName);
    }
    if (!l.memberId && m.memberId) l.memberId = m.memberId;
    // Sheet rows sometimes lack contact details Momence has: fill the gaps, never overwrite.
    if (!l.fullName && m.name) l.fullName = m.name;
    if (!l.phone && m.phone) l.phone = m.phone;
    if (!l.email && m.email) l.email = m.email;
    if ((l.phone || l.email) && l.issues.includes("No contact details")) l.issues = l.issues.filter((i) => i !== "No contact details");
    l.hostId = m.hostId;
  }
  const byAssociate = associateStudioMap(leads);
  // Momence carries no centre: inherit the studio of the same person's sheet lead (Member ID, phone, then email).
  const sheetStudio = new Map<string, string>();
  for (const l of leads) {
    if (!isKnownStudio(l.studio)) continue;
    for (const k of [l.memberId && `m:${l.memberId}`, l.phone && `p:${l.phone.replace(/\D/g, "").slice(-10)}`, l.email && `e:${l.email.toLowerCase()}`])
      if (k && !sheetStudio.has(k)) sheetStudio.set(k, l.studio);
  }
  for (const m of momence) {
    if (sheetIds.has(m.id)) continue;
    const stub: Lead = {
      id: m.id, fullName: m.name, phone: m.phone, email: m.email, createdAt: m.createdAtIST || null,
      sourceId: String(m.sourceId), sourceName: m.sourceName, memberId: m.memberId ?? "", convertedAt: null,
      stageName: m.stageName || "Unknown", associate: "Unassigned", remarks: "",
      followUps: [{ date: null, comment: "" }, { date: null, comment: "" }, { date: null, comment: "" }, { date: null, comment: "" }],
      center: "Unassigned", classType: "Unknown", hostId: m.hostId, status: "Unknown", channel: "Unknown", period: "",
      utmSource: "", utmMedium: "", utmCampaign: "", utmTerm: "", utmContent: "",
      purchases: null, ltv: null, visits: null, trialStatus: "Unverified", conversionStatus: "Unverified", retentionStatus: "Unknown",
      studio: "", city: "", stageGroup: stageGroup(m.stageName), website: isWebsiteSource(m.sourceName),
      rawCreatedAt: null, momenceVerified: true, momenceMissing: false, inSheet: false,
      converted: false, won: isWonStage(m.stageName), tried: false, retained: false, followUpCount: 0, firstFollowUp: null,
      daysToConversion: null, daysToFirstFollowUp: null, rowIndex: -1, issues: ["Not yet in leads sheet"], enriched: false, crossSheetFlags: [],
    };
    const sibling = [m.memberId && `m:${m.memberId}`, m.phone && `p:${m.phone}`, m.email && `e:${m.email}`]
      .map((k) => (k ? sheetStudio.get(k) : undefined)).find(Boolean);
    if (sibling) stub.center = sibling;
    stub.studio = sibling ?? resolveStudio(stub, byAssociate);
    leads.push(stub);
  }
}

export type ReconBucket = { key: string; label: string; explains: "momenceHigher" | "platformHigher" | "info"; count: number; ids: string[] };
export type ReconRow = { studio: string; momence: number; platform: number; delta: number; buckets: ReconBucket[] };

const inRange = (d: string | null | undefined, r: { from: string | null; to: string | null }) =>
  !!d && (!r.from || d >= r.from) && (!r.to || d <= r.to);

/**
 * Compares Momence (truth) to raw leads-sheet values for the website scope and period, per studio.
 * Platform = sheet rows using sheet Created At and sheet Source Name (before Momence override).
 */
export function reconcile(leads: Lead[], momence: MomenceLead[], range: { from: string | null; to: string | null }, studios?: string[]): { rows: ReconRow[]; total: ReconRow } {
  const sheetById = new Map(leads.filter((l) => l.inSheet !== false).map((l) => [l.id, l]));
  const studioOf = new Map(leads.map((l) => [l.id, l.studio]));
  const momById = new Map(momence.map((m) => [m.id, m]));
  const momIn = momence.filter((m) => isWebsiteSource(m.sourceName) && inRange(m.createdAtIST, range));
  const platIn = [...sheetById.values()].filter((l) => isWebsiteSource(l.rawSourceName ?? l.sourceName) && inRange(l.rawCreatedAt ?? l.createdAt, range));
  const want = (s: string) => !studios?.length || studios.includes(s);

  const rows = new Map<string, ReconRow>();
  const row = (studio: string) => {
    let r = rows.get(studio);
    if (!r) {
      r = { studio, momence: 0, platform: 0, delta: 0, buckets: [] };
      rows.set(studio, r);
    }
    return r;
  };
  const add = (studio: string, key: string, label: string, explains: ReconBucket["explains"], id: string) => {
    const r = row(studio);
    let b = r.buckets.find((x) => x.key === key);
    if (!b) { b = { key, label, explains, count: 0, ids: [] }; r.buckets.push(b); }
    b.count++;
    if (b.ids.length < 200) b.ids.push(id);
  };

  for (const m of momIn) {
    const studio = studioOf.get(m.id) ?? "Unknown";
    if (!want(studio)) continue;
    row(studio).momence++;
    const s = sheetById.get(m.id);
    if (!s) add(studio, "missingSheet", "In Momence, missing from leads sheet", "momenceHigher", m.id);
    else if (!isWebsiteSource(s.rawSourceName ?? s.sourceName)) add(studio, "sheetSource", `Sheet has a different source`, "momenceHigher", m.id);
    else if (!inRange(s.rawCreatedAt ?? s.createdAt, range)) add(studio, "sheetDate", "Sheet date falls outside period (Momence IST date inside)", "momenceHigher", m.id);
  }
  for (const l of platIn) {
    if (!want(l.studio)) continue;
    row(l.studio).platform++;
    const m = momById.get(l.id);
    if (!m) add(l.studio, "notInMomence", "In sheet, not in Momence (deleted / merged / other host)", "platformHigher", l.id);
    else if (!isWebsiteSource(m.sourceName)) add(l.studio, "momenceSource", "Momence source is not Website", "platformHigher", l.id);
    else if (!inRange(m.createdAtIST, range)) add(l.studio, "momenceDate", "Momence IST date falls outside period", "platformHigher", l.id);
  }
  // Informational: same phone on several Momence leads in this period (counted separately by Momence).
  const phones = new Map<string, MomenceLead[]>();
  for (const m of momIn) if (m.phone) phones.set(m.phone, [...(phones.get(m.phone) ?? []), m]);
  for (const group of phones.values()) if (group.length > 1) for (const m of group.slice(1)) {
    const studio = studioOf.get(m.id) ?? "Unknown";
    if (want(studio)) add(studio, "dupPhone", "Repeat enquiry (same phone, counted again by Momence)", "info", m.id);
  }

  const order = (s: string) => { const i = STUDIO_ORDER.indexOf(s); return i < 0 ? 99 : i; };
  const list = [...rows.values()].map((r) => ({ ...r, delta: r.platform - r.momence })).sort((a, b) => order(a.studio) - order(b.studio) || a.studio.localeCompare(b.studio));
  const total: ReconRow = { studio: "Total", momence: 0, platform: 0, delta: 0, buckets: [] };
  for (const r of list) {
    total.momence += r.momence; total.platform += r.platform;
    for (const b of r.buckets) {
      const t = total.buckets.find((x) => x.key === b.key);
      if (t) { t.count += b.count; if (t.ids.length < 200) t.ids.push(...b.ids.slice(0, 200 - t.ids.length)); }
      else total.buckets.push({ ...b, ids: [...b.ids] });
    }
  }
  total.delta = total.platform - total.momence;
  return { rows: list, total };
}

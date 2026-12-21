import { createSign } from "node:crypto";
import type { Lead } from "./types";

/**
 * Writes lead edits back to the PM leads Google Sheet (the same sheet/tab the app reads).
 * Auth: a Google service account (GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
 * or GOOGLE_SERVICE_ACCOUNT_JSON). Share the sheet with the service account email as Editor.
 * Rows are located by the "ID" column at write time, so sorting or inserting rows in the sheet is safe.
 */

const SHEET_ID = process.env.SHEET_ID || "1dQMNF69WnXVQdhlLvUZTig3kL97NA21k6eZ9HRu6xiQ";
const GID = Number(process.env.SHEET_GID || "256104486");
const API = "https://sheets.googleapis.com/v4/spreadsheets";

/** Lead fields the app edits, mapped to the sheet's header names. */
export const SHEET_HEADERS: Partial<Record<keyof Lead, string>> = {
  fullName: "Full Name",
  phone: "Phone Number",
  email: "Email",
  remarks: "Remarks",
  associate: "Associate",
  center: "Center",
  classType: "Class Type",
  stageName: "Stage Name",
  status: "Status",
  retentionStatus: "Retention Status",
};
export const followUpHeaders = (index: number) => ({
  date: `Follow Up ${index + 1} Date`,
  comment: `Follow Up Comments (${index + 1})`,
});

type Creds = { email: string; key: string };
function creds(): Creds | null {
  const json = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (json) {
    try {
      const j = JSON.parse(json) as { client_email?: string; private_key?: string };
      if (j.client_email && j.private_key) return { email: j.client_email, key: j.private_key };
    } catch { /* fall through */ }
  }
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;
  return email && key ? { email, key: key.replace(/\\n/g, "\n") } : null;
}

export const sheetWriteConfigured = () => !!creds();

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");
const g = globalThis as unknown as { __sheetToken?: { token: string; exp: number }; __sheetTitle?: string };

async function accessToken(c: Creds): Promise<string> {
  if (g.__sheetToken && g.__sheetToken.exp > Date.now() + 60_000) return g.__sheetToken.token;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({
    iss: c.email, scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  }))}`;
  const sig = createSign("RSA-SHA256").update(unsigned).sign(c.key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` }),
  });
  const j = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google auth failed: ${j.error_description || j.error || res.status}`);
  g.__sheetToken = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return j.access_token;
}

async function api<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}/${SHEET_ID}${path}`, {
    ...init,
    cache: "no-store",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 200);
    try { msg = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? msg; } catch { /* keep raw */ }
    throw new Error(res.status === 403 ? `No edit access to the leads sheet (share it with ${creds()?.email} as Editor)` : `Sheets API ${res.status}: ${msg}`);
  }
  return JSON.parse(text) as T;
}

async function tabTitle(token: string): Promise<string> {
  if (g.__sheetTitle) return g.__sheetTitle;
  const j = await api<{ sheets: { properties: { sheetId: number; title: string } }[] }>(token, "?fields=sheets.properties(sheetId,title)");
  const t = j.sheets.find((s) => s.properties.sheetId === GID)?.properties.title;
  if (!t) throw new Error(`Tab with gid ${GID} not found in the leads sheet`);
  return (g.__sheetTitle = t);
}

const colLetter = (i: number) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const quote = (t: string) => `'${t.replace(/'/g, "''")}'`;

export type SheetResult = { id: string; ok: boolean; message: string };

/**
 * Writes header→value pairs to each lead's row. One read of headers + ID column, one batch write.
 * Never throws: failures are returned per lead.
 */
export async function writeLeadsToSheet(updates: { id: string; values: Record<string, string> }[]): Promise<SheetResult[]> {
  if (!updates.length) return [];
  const c = creds();
  if (!c) return updates.map((u) => ({ id: u.id, ok: false, message: "Sheet not updated: Google service account is not configured" }));
  try {
    const token = await accessToken(c);
    const tab = quote(await tabTitle(token));
    const hdr = await api<{ values?: string[][] }>(token, `/values/${encodeURIComponent(`${tab}!1:1`)}`);
    const headers = (hdr.values?.[0] ?? []).map((h) => h.trim().toLowerCase());
    const idCol = headers.indexOf("id");
    if (idCol < 0) throw new Error("ID column not found in the leads sheet");
    const L = colLetter(idCol);
    const ids = await api<{ values?: string[][] }>(token, `/values/${encodeURIComponent(`${tab}!${L}:${L}`)}?majorDimension=COLUMNS`);
    const rowOf = new Map<string, number>();
    (ids.values?.[0] ?? []).forEach((v, i) => { const k = v.trim(); if (i > 0 && k && !rowOf.has(k)) rowOf.set(k, i + 1); });

    const data: { range: string; values: string[][] }[] = [];
    const results: SheetResult[] = [];
    for (const u of updates) {
      const row = rowOf.get(u.id);
      if (!row) { results.push({ id: u.id, ok: false, message: "Sheet not updated: lead ID not found in the sheet" }); continue; }
      const missing: string[] = [];
      for (const [header, value] of Object.entries(u.values)) {
        const ci = headers.indexOf(header.toLowerCase());
        if (ci < 0) { missing.push(header); continue; }
        data.push({ range: `${tab}!${colLetter(ci)}${row}`, values: [[value]] });
      }
      results.push({ id: u.id, ok: true, message: missing.length ? `Sheet updated (no column: ${missing.join(", ")})` : "Sheet updated" });
    }
    if (data.length) await api(token, "/values:batchUpdate", { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data }) });
    return results;
  } catch (e) {
    return updates.map((u) => ({ id: u.id, ok: false, message: `Sheet not updated: ${(e as Error).message}` }));
  }
}

/** Sheet row values for a lead, keyed by header (lower case). */
function leadRow(l: Lead): Record<string, string> {
  const r: Record<string, string> = {
    id: l.id, "full name": l.fullName, "phone number": l.phone, email: l.email, "created at": l.createdAt ?? "",
    "source id": l.sourceId, "source name": l.sourceName, "member id": l.memberId, "stage name": l.stageName,
    associate: l.associate === "Unassigned" ? "" : l.associate, remarks: l.remarks,
    center: l.center === "Unassigned" ? "" : l.center, "class type": l.classType === "Unknown" ? "" : l.classType,
    "host id": l.hostId, channel: l.channel === "Unknown" ? "" : l.channel,
    "utm source": l.utmSource, "utm medium": l.utmMedium, "utm campaign": l.utmCampaign, "utm term": l.utmTerm, "utm content": l.utmContent,
  };
  l.followUps.forEach((f, i) => { const h = followUpHeaders(i); r[h.date.toLowerCase()] = f.date ?? ""; r[h.comment.toLowerCase()] = f.comment; });
  return r;
}

/** Appends leads whose ID is not yet in the sheet. Re-checks the ID column first, so it never duplicates. */
export async function appendLeadsToSheet(leads: Lead[]): Promise<{ appended: number; error?: string }> {
  const c = creds();
  if (!c || !leads.length) return { appended: 0 };
  try {
    const token = await accessToken(c);
    const tab = quote(await tabTitle(token));
    const hdr = await api<{ values?: string[][] }>(token, `/values/${encodeURIComponent(`${tab}!1:1`)}`);
    const headers = (hdr.values?.[0] ?? []).map((h) => h.trim().toLowerCase());
    const idCol = headers.indexOf("id");
    if (idCol < 0) throw new Error("ID column not found in the leads sheet");
    const L = colLetter(idCol);
    const ids = await api<{ values?: string[][] }>(token, `/values/${encodeURIComponent(`${tab}!${L}:${L}`)}?majorDimension=COLUMNS`);
    const have = new Set((ids.values?.[0] ?? []).map((v) => v.trim()));
    const fresh = [...new Map(leads.filter((l) => !have.has(l.id)).map((l) => [l.id, l])).values()]
      .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
    for (let i = 0; i < fresh.length; i += 500) {
      const values = fresh.slice(i, i + 500).map((l) => { const r = leadRow(l); return headers.map((h) => r[h] ?? ""); });
      await api(token, `/values/${encodeURIComponent(`${tab}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: "POST", body: JSON.stringify({ values }) });
    }
    return { appended: fresh.length };
  } catch (e) {
    return { appended: 0, error: (e as Error).message };
  }
}

/** Maps an edit patch (Lead field → value) to sheet header → value. */
export function patchToSheetValues(patch: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, value] of Object.entries(patch)) {
    const h = SHEET_HEADERS[field as keyof Lead];
    if (h) out[h] = value;
  }
  return out;
}

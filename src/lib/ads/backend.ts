/**
 * Website-submission backend (Supabase). Server-only env:
 * SUPABASE_LEADS_URL, SUPABASE_LEADS_SERVICE_KEY, SUPABASE_LEADS_TABLE (default "leads"),
 * optional SUPABASE_LEADS_CREATED_COLUMN (default auto-detected).
 * Column names are auto-detected so the table shape does not need to be hard-coded.
 */
export type Submission = {
  rowId: string; createdAt: string; date: string; // IST yyyy-mm-dd
  name: string; phone10: string; email: string;
  momenceId: string; fbclid: string; gclid: string;
  utmSource: string; utmMedium: string; utmCampaign: string; utmContent: string; utmTerm: string;
  location: string; syncStatus: string; syncError: string;
};
export type BackendResult = { configured: boolean; rows: Submission[]; columns: string[]; errors: string[] };

const CANDIDATES: Record<keyof Omit<Submission, "rowId" | "date">, string[]> = {
  createdAt: ["created_at", "submitted_at", "inserted_at", "timestamp", "createdat"],
  name: ["full_name", "name", "fullname", "first_name"],
  phone10: ["phone_e164", "phone", "phone_number", "mobile", "mobile_number", "contact_number", "whatsapp"],
  email: ["email", "email_address"],
  momenceId: ["momence_lead_id", "momence_id", "lead_id", "customer_lead_id", "momence_customer_id", "momence_member_id", "member_id"],
  fbclid: ["fbclid", "fbc", "fb_click_id", "_fbc"],
  gclid: ["gclid", "gbraid", "wbraid", "google_click_id"],
  utmSource: ["utm_source"], utmMedium: ["utm_medium"], utmCampaign: ["utm_campaign"], utmContent: ["utm_content"], utmTerm: ["utm_term"],
  location: ["studio", "location", "center", "centre", "branch", "studio_name"],
  syncStatus: ["momence_status", "sync_status", "status", "lead_webhook_ok"],
  syncError: ["momence_error", "sync_error", "lead_webhook_error", "error", "error_message"],
};

const env = (k: string) => (process.env[k] ?? "").trim();
export const phone10 = (s: unknown) => String(s ?? "").replace(/\D/g, "").slice(-10);
const istDate = (s: string) => {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
};
const addDays = (s: string, n: number) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Fetch submissions for [from, to] IST (padded a day each side, then trimmed). */
export async function backendSubmissions(from: string, to: string): Promise<BackendResult> {
  const url = env("SUPABASE_LEADS_URL").replace(/\/$/, "");
  const key = env("SUPABASE_LEADS_SERVICE_KEY");
  if (!url || !key) return { configured: false, rows: [], columns: [], errors: [] };
  const table = env("SUPABASE_LEADS_TABLE") || "leads";
  const headers = { apikey: key, authorization: `Bearer ${key}`, accept: "application/json" };
  try {
    const probe = await fetch(`${url}/rest/v1/${encodeURIComponent(table)}?select=*&limit=1`, { headers, cache: "no-store" });
    if (!probe.ok) throw new Error(`Supabase ${table}: ${probe.status} ${(await probe.text()).slice(0, 200)}`);
    const sample = ((await probe.json()) as Record<string, unknown>[])[0] ?? {};
    const columns = Object.keys(sample);
    const lower = new Map(columns.map((c) => [c.toLowerCase(), c]));
    const col = (f: keyof typeof CANDIDATES) => CANDIDATES[f].map((c) => lower.get(c)).find(Boolean) ?? null;
    const created = env("SUPABASE_LEADS_CREATED_COLUMN") || col("createdAt");
    if (!created) throw new Error(`Supabase ${table}: no created-at column found (set SUPABASE_LEADS_CREATED_COLUMN)`);
    const out: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += 1000) {
      const qs = `select=*&${created}=gte.${addDays(from, -1)}&${created}=lt.${addDays(to, 2)}&order=${created}.asc&limit=1000&offset=${offset}`;
      const r = await fetch(`${url}/rest/v1/${encodeURIComponent(table)}?${qs}`, { headers, cache: "no-store" });
      if (!r.ok) throw new Error(`Supabase ${table}: ${r.status} ${(await r.text()).slice(0, 200)}`);
      const page = (await r.json()) as Record<string, unknown>[];
      out.push(...page);
      if (page.length < 1000) break;
    }
    const get = (row: Record<string, unknown>, f: keyof typeof CANDIDATES) => { const c = col(f); return c ? String(row[c] ?? "").trim() : ""; };
    const rows = out.map((r, i) => {
      const createdAt = String(r[created] ?? "");
      return {
        rowId: String(r.id ?? r.uuid ?? i), createdAt, date: istDate(createdAt),
        name: [get(r, "name"), lower.has("first_name") && lower.has("last_name") ? String(r[lower.get("last_name")!] ?? "").trim() : ""].filter(Boolean).join(" "), phone10: phone10(get(r, "phone10")), email: get(r, "email").toLowerCase(),
        momenceId: get(r, "momenceId"), fbclid: get(r, "fbclid") || (lower.has("fbc") ? String(r[lower.get("fbc")!] ?? "").trim() : ""), gclid: get(r, "gclid"),
        utmSource: get(r, "utmSource"), utmMedium: get(r, "utmMedium"), utmCampaign: get(r, "utmCampaign"), utmContent: get(r, "utmContent"), utmTerm: get(r, "utmTerm"),
        location: get(r, "location"), syncStatus: get(r, "syncStatus"), syncError: get(r, "syncError"),
      } satisfies Submission;
    }).filter((s) => s.date >= from && s.date <= to);
    return { configured: true, rows, columns, errors: [] };
  } catch (e) {
    return { configured: true, rows: [], columns: [], errors: [(e as Error).message] };
  }
}

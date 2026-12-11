/**
 * Momence Public API v2 client — source of truth for lead counts.
 * One API client per host (Bengaluru 33905, Mumbai 13752), OAuth2 password grant.
 */
import { MOMENCE_HOSTS } from "./momence-host";

const BASE = "https://api.momence.com";
export type HostKey = keyof typeof MOMENCE_HOSTS; // "bengaluru" | "mumbai"
const ENV_PREFIX: Record<HostKey, string> = { bengaluru: "MOMENCE_API_BLR", mumbai: "MOMENCE_API_MUM" };

export type MomenceLead = {
  id: string;
  host: HostKey;
  hostId: string;
  createdAtIST: string; // yyyy-mm-dd in Asia/Kolkata
  sourceId: number;
  sourceName: string;
  stageId: number | null;
  stageName: string;
  memberId: string | null;
  name: string;
  email: string;
  phone: string;
};

function creds(host: HostKey) {
  const p = ENV_PREFIX[host];
  const v = {
    clientId: process.env[`${p}_CLIENT_ID`],
    clientSecret: process.env[`${p}_CLIENT_SECRET`],
    username: process.env[`${p}_USERNAME`],
    password: process.env[`${p}_PASSWORD`],
  };
  return v.clientId && v.clientSecret && v.username && v.password ? (v as Required<typeof v>) : null;
}

export const momenceApiConfigured = (host?: HostKey) =>
  host ? !!creds(host) : (Object.keys(ENV_PREFIX) as HostKey[]).every((h) => !!creds(h));

type Token = { value: string; expires: number; refresh?: string };
type State = {
  tokens: Partial<Record<HostKey, Token>>;
  leads: Partial<Record<HostKey, { rows: MomenceLead[]; fetchedAt: number; loading?: Promise<MomenceLead[]> }>>;
};
const g = globalThis as unknown as { __momenceApi?: State };
const state: State = (g.__momenceApi ??= { tokens: {}, leads: {} });

async function token(host: HostKey): Promise<string> {
  const t = state.tokens[host];
  if (t && t.expires - Date.now() > 60_000) return t.value;
  const c = creds(host);
  if (!c) throw new Error(`Momence API credentials missing for ${host} (${ENV_PREFIX[host]}_*).`);
  const body = t?.refresh
    ? new URLSearchParams({ grant_type: "refresh_token", refresh_token: t.refresh })
    : new URLSearchParams({ grant_type: "password", username: c.username!, password: c.password! });
  const res = await fetch(`${BASE}/api/v2/auth/token`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${c.clientId!}:${c.clientSecret!}`).toString("base64")}`,
    },
    body,
    cache: "no-store",
  });
  if (!res.ok) {
    if (t?.refresh) { delete state.tokens[host]; return token(host); }
    throw new Error(`Momence auth failed for ${host}: HTTP ${res.status}`);
  }
  const j = (await res.json()) as { access_token?: string; accessToken?: string; refresh_token?: string; accessTokenExpiresAt?: string };
  const value = j.access_token ?? j.accessToken;
  if (!value) throw new Error(`Momence auth for ${host} returned no access token.`);
  state.tokens[host] = {
    value,
    refresh: j.refresh_token,
    expires: j.accessTokenExpiresAt ? Date.parse(j.accessTokenExpiresAt) : Date.now() + 30 * 60_000,
  };
  return value;
}

async function get<T>(host: HostKey, path: string, params: Record<string, string | number>): Promise<T> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${BASE}${path}?${qs}`, { headers: { authorization: `Bearer ${await token(host)}` }, cache: "no-store" });
    if (res.status === 401) { delete state.tokens[host]; continue; }
    if (res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))); continue; }
    if (!res.ok) throw new Error(`Momence ${path} ${res.status}`);
    return (await res.json()) as T;
  }
  throw new Error(`Momence ${path} failed after retries`);
}

type Page<T> = { pagination: { page: number; pageSize: number; totalCount: number }; payload: T[] };

async function listAll<T>(host: HostKey, path: string, extra: Record<string, string | number> = {}): Promise<T[]> {
  const pageSize = 100;
  const first = await get<Page<T>>(host, path, { page: 0, pageSize, ...extra });
  const pages = Math.ceil(first.pagination.totalCount / pageSize);
  const out = [...first.payload];
  const rest = Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 1);
  for (let i = 0; i < rest.length; i += 6) {
    const batch = await Promise.all(rest.slice(i, i + 6).map((page) => get<Page<T>>(host, path, { page, pageSize, ...extra })));
    for (const b of batch) out.push(...b.payload);
  }
  return out;
}

export function toISTDate(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t + 330 * 60_000).toISOString().slice(0, 10);
}

type RawLead = { id: number; firstName?: string | null; lastName?: string | null; email: string | null; phoneNumber: string | null; sourceId: number; stageId: number | null; memberId: number | null; createdAt: string };

async function loadHost(host: HostKey): Promise<MomenceLead[]> {
  const [sources, stages, leads] = await Promise.all([
    listAll<{ id: number; name: string }>(host, "/api/v2/host/customer-lead-sources"),
    listAll<{ id: number; name: string }>(host, "/api/v2/host/customer-lead-stages").catch(() => []),
    listAll<RawLead>(host, "/api/v2/host/customer-leads", { sortBy: "createdAt", sortOrder: "DESC" }),
  ]);
  const src = new Map(sources.map((s) => [s.id, s.name]));
  const stg = new Map(stages.map((s) => [s.id, s.name]));
  const seen = new Set<number>();
  const rows: MomenceLead[] = [];
  for (const l of leads) {
    if (seen.has(l.id)) continue; // paging may shift while new leads arrive
    seen.add(l.id);
    rows.push({
      id: String(l.id),
      host,
      hostId: MOMENCE_HOSTS[host],
      createdAtIST: toISTDate(l.createdAt),
      sourceId: l.sourceId,
      sourceName: src.get(l.sourceId) ?? `Source ${l.sourceId}`,
      stageId: l.stageId,
      stageName: l.stageId != null ? stg.get(l.stageId) ?? `Stage ${l.stageId}` : "",
      memberId: l.memberId != null ? String(l.memberId) : null,
      name: [l.firstName, l.lastName].map((x) => (x ?? "").trim()).filter(Boolean).join(" "),
      email: (l.email ?? "").toLowerCase(),
      phone: (l.phoneNumber ?? "").replace(/\D/g, "").slice(-10),
    });
  }
  return rows;
}

const TTL = 10 * 60_000;

/** Forgets deleted leads in the cached Momence lists so they do not come back before the next fetch. */
export function forgetMomenceLeads(ids: string[]) {
  const gone = new Set(ids);
  for (const s of Object.values(state.leads)) if (s) s.rows = s.rows.filter((r) => !gone.has(r.id));
}

/** All Momence leads for configured hosts. Hosts without credentials are skipped and reported. */
export async function getMomenceLeads(force = false): Promise<{ rows: MomenceLead[]; hosts: HostKey[]; missing: HostKey[]; errors: string[]; fetchedAt: string | null }> {
  const hosts = (Object.keys(ENV_PREFIX) as HostKey[]).filter((h) => creds(h));
  const missing = (Object.keys(ENV_PREFIX) as HostKey[]).filter((h) => !creds(h));
  const errors: string[] = [];
  const results = await Promise.all(hosts.map(async (h) => {
    const s = state.leads[h];
    if (!force && s && Date.now() - s.fetchedAt < TTL) return s.rows;
    if (s?.loading) return s.loading;
    const loading = loadHost(h);
    state.leads[h] = { rows: s?.rows ?? [], fetchedAt: s?.fetchedAt ?? 0, loading };
    try {
      const rows = await loading;
      state.leads[h] = { rows, fetchedAt: Date.now() };
      return rows;
    } catch (e) {
      errors.push(`${h}: ${(e as Error).message}`);
      state.leads[h] = { rows: s?.rows ?? [], fetchedAt: s?.fetchedAt ?? 0 };
      return s?.rows ?? [];
    }
  }));
  const times = hosts.map((h) => state.leads[h]?.fetchedAt ?? 0).filter(Boolean);
  return { rows: results.flat(), hosts, missing, errors, fetchedAt: times.length ? new Date(Math.min(...times)).toISOString() : null };
}

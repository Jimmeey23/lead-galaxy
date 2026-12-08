import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Meta ad creative thumbnails. Accepts ad IDs (numeric) and/or ad names.
 * Requires META_ACCESS_TOKEN (ads_read). Name lookup also needs META_AD_ACCOUNT_IDS (comma list, with or without act_).
 */
const GRAPH = "https://graph.facebook.com/v21.0";
const TTL = 6 * 60 * 60 * 1000; // thumbnail URLs are signed and expire
type Creative = { key: string; adId: string | null; name: string | null; thumbnail: string | null; image: string | null };
const g = globalThis as unknown as { __creatives?: Map<string, { at: number; value: Creative }> };
const cache = (g.__creatives ??= new Map());

type AdNode = { id: string; name?: string; creative?: { thumbnail_url?: string; image_url?: string } };
const FIELDS = "name,creative{thumbnail_url,image_url}";
const toCreative = (key: string, ad: AdNode | undefined): Creative => ({
  key, adId: ad?.id ?? null, name: ad?.name ?? null,
  thumbnail: ad?.creative?.thumbnail_url ?? ad?.creative?.image_url ?? null,
  image: ad?.creative?.image_url ?? ad?.creative?.thumbnail_url ?? null,
});

async function graph<T>(path: string, params: Record<string, string>, token: string): Promise<T> {
  const qs = new URLSearchParams({ ...params, access_token: token });
  const res = await fetch(`${GRAPH}${path}?${qs}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Meta Graph ${res.status}`);
  return (await res.json()) as T;
}

export async function POST(req: Request) {
  const token = process.env.META_ACCESS_TOKEN;
  const { keys } = (await req.json().catch(() => ({}))) as { keys?: string[] };
  if (!Array.isArray(keys)) return NextResponse.json({ error: "keys[] required" }, { status: 400 });
  if (!token) return NextResponse.json({ configured: false, creatives: [] });
  const wanted = [...new Set(keys.filter((k) => typeof k === "string" && k && k !== "(no ad tag)"))].slice(0, 200);
  const out: Creative[] = [];
  const miss: string[] = [];
  for (const k of wanted) {
    const hit = cache.get(k);
    if (hit && Date.now() - hit.at < TTL) out.push(hit.value);
    else miss.push(k);
  }
  const ids = miss.filter((k) => /^\d{15,20}$/.test(k));
  const names = miss.filter((k) => !/^\d{15,20}$/.test(k));
  const errors: string[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    try {
      const res = await graph<Record<string, AdNode>>("/", { ids: chunk.join(","), fields: FIELDS }, token);
      for (const id of chunk) {
        const c = toCreative(id, res[id]);
        cache.set(id, { at: Date.now(), value: c });
        out.push(c);
      }
    } catch (e) { errors.push((e as Error).message); }
  }
  const accounts = (process.env.META_AD_ACCOUNT_IDS ?? "").split(",").map((a) => a.trim()).filter(Boolean).map((a) => a.startsWith("act_") ? a : `act_${a}`);
  if (names.length && accounts.length) {
    for (const acct of accounts) {
      try {
        const filtering = JSON.stringify([{ field: "name", operator: "IN", value: names.slice(0, 100) }]);
        const res = await graph<{ data: AdNode[] }>(`/${acct}/ads`, { fields: FIELDS, filtering, limit: "200" }, token);
        for (const ad of res.data ?? []) {
          if (!ad.name || cache.has(ad.name)) continue;
          const c = toCreative(ad.name, ad);
          cache.set(ad.name, { at: Date.now(), value: c });
          out.push(c);
        }
      } catch (e) { errors.push((e as Error).message); }
    }
  }
  return NextResponse.json({ configured: true, creatives: out, errors });
}

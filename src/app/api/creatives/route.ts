import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Meta ad creative previews — same approach as the n8n "Meta Ads Campaign Report" workflow:
 *  1. one `/{ad_id}/adcreatives` call per ad (so one bad ad can't break the rest), requesting
 *     600px thumbnails and every field Meta may keep a picture in;
 *  2. collect image hashes (creative, link_data, photo_data, carousel cards, flexible asset feed)
 *     and resolve them via `/{account}/adimages`;
 *  3. pick the best picture per format (video → thumbnail first; image → full-size hash URL first).
 * Keys may be ad IDs or ad names (names resolved via META_AD_ACCOUNT_IDS).
 * Requires META_ACCESS_TOKEN (ads_read).
 */
const GRAPH = "https://graph.facebook.com/v21.0";
const TTL = 6 * 60 * 60 * 1000; // image URLs are signed and expire
const THUMB = "600";
const CREATIVE_FIELDS = "id,name,title,body,image_url,image_hash,thumbnail_url,video_id,object_type,call_to_action_type,link_url,instagram_permalink_url,effective_object_story_id,object_story_spec,asset_feed_spec,url_tags";

export type Creative = {
  key: string; adId: string | null; name: string | null;
  /** Small square for table cells. */
  thumbnail: string | null;
  /** Best large image (hover / card). */
  image: string | null;
  images: string[];
  format: string; headline: string; primaryText: string; cta: string; link: string;
  instagramUrl: string; postUrl: string; adsManagerUrl: string | null; loaded: boolean;
};

const g = globalThis as unknown as { __creatives2?: Map<string, { at: number; value: Creative }> };
const cache = (g.__creatives2 ??= new Map());

type Hashed = { image_hash?: string; picture?: string; name?: string };
type RawCreative = {
  id?: string; name?: string; title?: string; body?: string; image_url?: string; image_hash?: string; thumbnail_url?: string; video_id?: string;
  call_to_action_type?: string; link_url?: string; instagram_permalink_url?: string; effective_object_story_id?: string;
  object_story_spec?: {
    link_data?: Hashed & { message?: string; description?: string; link?: string; call_to_action?: { type?: string }; child_attachments?: Hashed[] };
    video_data?: { video_id?: string; image_url?: string; message?: string; title?: string; call_to_action?: { type?: string; value?: { link?: string } } };
    photo_data?: { image_hash?: string; url?: string; caption?: string };
  };
  asset_feed_spec?: {
    images?: { hash?: string; url?: string }[]; videos?: { thumbnail_url?: string }[];
    bodies?: { text?: string }[]; titles?: { text?: string }[]; call_to_action_types?: string[]; link_urls?: { website_url?: string }[];
  };
};
type HashUrl = Record<string, { url?: string; url_128?: string }>;

async function graph<T>(path: string, params: Record<string, string>, token: string): Promise<T> {
  const qs = new URLSearchParams({ ...params, access_token: token });
  const res = await fetch(`${GRAPH}${path}?${qs}`, { cache: "no-store" });
  const j = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok || j.error) throw new Error(`Meta Graph ${res.status}: ${j.error?.message ?? ""}`.trim());
  return j;
}

/** Concurrency-limited map. */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

function hashesOf(c: RawCreative): string[] {
  const oss = c.object_story_spec ?? {};
  const ld = oss.link_data ?? {};
  return [c.image_hash, ld.image_hash, oss.photo_data?.image_hash, ...(ld.child_attachments ?? []).map((ch) => ch.image_hash), ...(c.asset_feed_spec?.images ?? []).map((i) => i.hash)]
    .filter((h): h is string => typeof h === "string" && !!h);
}

const uniq = (a: (string | undefined | null)[]) => [...new Set(a.filter(Boolean).map((s) => String(s).trim()).filter(Boolean))];
const title = (s: string) => s.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());

/** Port of the workflow's creativeInfo(): every place Meta keeps a picture, best quality first. */
function creativeInfo(key: string, adId: string | null, adName: string | null, c: RawCreative | null, hashUrl: HashUrl): Creative {
  const r = c ?? {};
  const H = (h?: string) => (h && hashUrl[h]) || {};
  const oss = r.object_story_spec ?? {};
  const ld = oss.link_data ?? {}, vd = oss.video_data ?? {}, pd = oss.photo_data ?? {};
  const afs = r.asset_feed_spec ?? {};
  const children = ld.child_attachments ?? [];
  let format = "Image";
  if (children.length) format = "Carousel";
  else if (r.video_id || vd.video_id || (afs.videos ?? []).length) format = "Video";
  if ((afs.images ?? []).length + (afs.videos ?? []).length > 1 || (afs.bodies ?? []).length > 1 || (afs.titles ?? []).length > 1) format = `Flexible (${format.toLowerCase()})`;

  const images: (string | undefined)[] = [];
  children.forEach((ch) => images.push(ch.picture || H(ch.image_hash).url));
  const fromHashes = [H(r.image_hash).url, H(ld.image_hash).url, H(pd.image_hash).url, ...(afs.images ?? []).map((i) => H(i.hash).url || i.url)];
  const videoThumbs = [vd.image_url, ...(afs.videos ?? []).map((v) => v.thumbnail_url)];
  if (format.includes("ideo")) images.push(r.thumbnail_url, ...videoThumbs, ...fromHashes);
  else images.push(...fromHashes, r.image_url, ld.picture, pd.url, r.thumbnail_url, ...videoThumbs);
  const big = uniq(images).slice(0, 4);
  const small = uniq([H(r.image_hash).url_128, H(ld.image_hash).url_128, ...(afs.images ?? []).map((i) => H(i.hash).url_128), r.thumbnail_url]);
  const acct = (process.env.META_AD_ACCOUNT_IDS ?? "").split(",")[0]?.trim().replace(/^act_/, "");
  return {
    key, adId, name: adName ?? r.name ?? null,
    thumbnail: small[0] ?? big[0] ?? null, image: big[0] ?? small[0] ?? null, images: big, format,
    headline: uniq([r.title, ld.name, vd.title, ...(afs.titles ?? []).map((t) => t.text), ...children.map((ch) => ch.name)])[0] ?? "",
    primaryText: uniq([r.body, ld.message, vd.message, pd.caption, ...(afs.bodies ?? []).map((b) => b.text)])[0] ?? "",
    cta: title(r.call_to_action_type || ld.call_to_action?.type || vd.call_to_action?.type || afs.call_to_action_types?.[0] || ""),
    link: r.link_url || ld.link || vd.call_to_action?.value?.link || afs.link_urls?.[0]?.website_url || "",
    instagramUrl: r.instagram_permalink_url || "",
    postUrl: r.effective_object_story_id ? `https://www.facebook.com/${r.effective_object_story_id}` : "",
    adsManagerUrl: adId ? `https://adsmanager.facebook.com/adsmanager/manage/ads?${acct ? `act=${acct}&` : ""}selected_ad_ids=${adId}` : null,
    loaded: !!c,
  };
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
  const errors: string[] = [];
  const accounts = (process.env.META_AD_ACCOUNT_IDS ?? "").split(",").map((a) => a.trim()).filter(Boolean).map((a) => (a.startsWith("act_") ? a : `act_${a}`));

  // Resolve ad names → ad IDs (+ owning account).
  const targets: { key: string; adId: string; name: string | null; account: string | null }[] = miss.filter((k) => /^\d{8,20}$/.test(k)).map((k) => ({ key: k, adId: k, name: null, account: null }));
  const names = miss.filter((k) => !/^\d{8,20}$/.test(k));
  for (const acct of names.length ? accounts : []) {
    try {
      const filtering = JSON.stringify([{ field: "name", operator: "IN", value: names.slice(0, 100) }]);
      const res = await graph<{ data: { id: string; name: string }[] }>(`/${acct}/ads`, { fields: "id,name", filtering, limit: "200" }, token);
      for (const ad of res.data ?? []) if (names.includes(ad.name) && !targets.some((t) => t.key === ad.name)) targets.push({ key: ad.name, adId: ad.id, name: ad.name, account: acct });
    } catch (e) { errors.push((e as Error).message); }
  }

  // 1) Per-ad creatives (+ ad name/account for ID keys).
  const fetched = await pool(targets, 6, async (t) => {
    try {
      const [cr, ad] = await Promise.all([
        graph<{ data?: RawCreative[] }>(`/${t.adId}/adcreatives`, { fields: CREATIVE_FIELDS, thumbnail_width: THUMB, thumbnail_height: THUMB }, token),
        t.name && t.account ? Promise.resolve({ name: t.name, account_id: t.account.replace(/^act_/, "") }) : graph<{ name?: string; account_id?: string }>(`/${t.adId}`, { fields: "name,account_id" }, token).catch(() => ({} as { name?: string; account_id?: string })),
      ]);
      return { ...t, name: ad.name ?? t.name, account: ad.account_id ? `act_${ad.account_id}` : t.account, creative: cr.data?.[0] ?? null };
    } catch (e) { errors.push(`${t.adId}: ${(e as Error).message}`); return { ...t, creative: null }; }
  });

  // 2) Image hashes → URLs, per account, 50 per call.
  const hashUrl: HashUrl = {};
  const byAccount = new Map<string, Set<string>>();
  for (const f of fetched) {
    if (!f.creative) continue;
    const acct = f.account ?? accounts[0];
    if (!acct) continue;
    const set = byAccount.get(acct) ?? new Set<string>();
    hashesOf(f.creative).forEach((h) => set.add(h));
    byAccount.set(acct, set);
  }
  for (const [acct, set] of byAccount) {
    const list = [...set];
    for (let i = 0; i < list.length; i += 50) {
      try {
        const res = await graph<{ data?: { hash: string; url?: string; url_128?: string; permalink_url?: string }[] }>(`/${acct}/adimages`, { hashes: JSON.stringify(list.slice(i, i + 50)), fields: "hash,url,url_128,permalink_url" }, token);
        for (const img of res.data ?? []) hashUrl[img.hash] = { url: img.url || img.permalink_url, url_128: img.url_128 };
      } catch (e) { errors.push(`adimages ${acct}: ${(e as Error).message}`); }
    }
  }

  // 3) Build + cache.
  for (const f of fetched) {
    const c = creativeInfo(f.key, f.adId, f.name, f.creative, hashUrl);
    if (f.creative) cache.set(f.key, { at: Date.now(), value: c });
    out.push(c);
  }
  return NextResponse.json({ configured: true, creatives: out, errors: errors.slice(0, 20) });
}

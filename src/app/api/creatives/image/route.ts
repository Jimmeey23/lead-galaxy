import { isCreativeImageUrl } from "@/lib/ads/creative-url";

export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024 * 1024;

/**
 * GET /api/creatives/image?u=<Meta CDN url>
 * Serves Meta ad thumbnails from our own origin: Safari, Brave and ad blockers block fbcdn.net as a
 * Facebook tracker, which left creative thumbnails blank in the PM Week tab.
 */
export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("u") ?? "";
  if (!isCreativeImageUrl(raw)) return new Response("unsupported image host", { status: 400 });
  const res = await fetch(raw, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const type = res?.headers.get("content-type") ?? "";
  if (!res?.ok || !type.startsWith("image/")) return new Response("image unavailable", { status: 502 });
  if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) return new Response("image too large", { status: 502 });
  const body = await readCapped(res, MAX_BYTES);
  if (!body) return new Response("image too large", { status: 502 });
  return new Response(body, { headers: { "content-type": type, "cache-control": "private, max-age=21600", "x-content-type-options": "nosniff" } });
}

/** Reads the body but stops once it passes `max` bytes, so an oversized image is never fully buffered. */
async function readCapped(res: Response, max: number): Promise<ArrayBuffer | null> {
  if (!res.body) return new ArrayBuffer(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done || !value) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return out.buffer;
}

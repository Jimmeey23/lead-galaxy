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
  const res = await fetch(raw, { redirect: "error", cache: "no-store" }).catch(() => null);
  const type = res?.headers.get("content-type") ?? "";
  if (!res?.ok || !type.startsWith("image/")) return new Response("image unavailable", { status: 502 });
  const body = await res.arrayBuffer();
  if (body.byteLength > MAX_BYTES) return new Response("image too large", { status: 502 });
  return new Response(body, { headers: { "content-type": type, "cache-control": "private, max-age=21600", "x-content-type-options": "nosniff" } });
}

import { loadPmWeek } from "@/lib/pmweek-data";
import { exportCsv, exportHtml } from "@/lib/pmweek-export";
import { fetchCreatives, type Creative } from "@/lib/ads/creatives";
import { isCreativeImageUrl } from "@/lib/ads/creative-url";

const INLINE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

/** Embed thumbnails as data URIs so the downloaded report shows them offline, in print, and in
 *  browsers that block fbcdn.net; signed Meta URLs also expire within days. */
async function inlineThumbnails(creatives: Record<string, Creative>) {
  const list = Object.values(creatives).filter((c) => c.thumbnail && isCreativeImageUrl(c.thumbnail));
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(list.slice(i, i + 8).map(async (c) => {
      const res = await fetch(c.thumbnail!, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => null);
      const type = (res?.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (!res?.ok || !INLINE_TYPES.has(type)) return; // other types would be rejected by the report's safeImg
      const buf = Buffer.from(await res.arrayBuffer().catch(() => new ArrayBuffer(0)));
      if (buf.byteLength && buf.byteLength <= 600_000) c.thumbnail = `data:${type};base64,${buf.toString("base64")}`;
    }));
  }
}

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** GET /api/pmweek/export?offset=0&format=html|csv&table=ads|campaigns|locations|missing|funnel */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const format = q.get("format") === "csv" ? "csv" : "html";
  const table = ["ads", "campaigns", "locations", "missing", "funnel"].includes(q.get("table") ?? "") ? q.get("table")! : "ads";
  try {
    const d = await loadPmWeek(q.get("offset"));
    const metaIds = [...new Set(d.ads.filter((a) => a.platform === "Meta" && a.adId).map((a) => a.adId))];
    const creatives: Record<string, Creative> = {};
    if (metaIds.length && (format === "html" || table === "ads")) {
      const res = await fetchCreatives(metaIds).catch(() => null);
      for (const c of res?.creatives ?? []) if (c.adId) creatives[c.adId] = { ...c }; // copy: inlining must not touch the shared cache
    }
    if (format === "html") await inlineThumbnails(creatives);
    const stamp = `${d.week.from}_to_${d.week.to}`;
    if (format === "csv") {
      return new Response(exportCsv(d, table, creatives), {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="pm-week-${table}-${stamp}.csv"`, "cache-control": "no-store" },
      });
    }
    return new Response(exportHtml(d, creatives), {
      headers: { "content-type": "text/html; charset=utf-8", "content-disposition": `attachment; filename="pm-week-report-${stamp}.html"`, "cache-control": "no-store" },
    });
  } catch (e) {
    return new Response(`Export failed: ${e instanceof Error ? e.message : String(e)}`, { status: 500, headers: { "content-type": "text/plain" } });
  }
}

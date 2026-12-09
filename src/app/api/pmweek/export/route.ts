import { loadPmWeek } from "@/lib/pmweek-data";
import { exportCsv, exportHtml } from "@/lib/pmweek-export";
import { fetchCreatives, type Creative } from "@/lib/ads/creatives";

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
      for (const c of res?.creatives ?? []) if (c.adId) creatives[c.adId] = c;
    }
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

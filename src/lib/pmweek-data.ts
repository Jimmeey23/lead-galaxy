import { getLeads } from "@/lib/sheet";
import { pmWeek, pmWeeks } from "@/lib/pmweek";
import { metaAdInsights } from "@/lib/ads/meta";
import { googleAdInsights } from "@/lib/ads/google";
import { backendSubmissions } from "@/lib/ads/backend";
import { buildPmWeekReport } from "@/lib/pmweek-report";

/** Everything the PM Week tab and its export show, for one week (offset 0 = last completed). */
export async function loadPmWeek(offsetRaw: unknown) {
  const offset = Math.max(0, Math.min(52, Number(offsetRaw ?? 0) || 0));
  const week = pmWeek(offset);
  const prev = pmWeek(offset + 1);
  const [cache, meta, google, backend] = await Promise.all([
    getLeads(), metaAdInsights(week.from, week.to), googleAdInsights(week.from, week.to), backendSubmissions(week.from, week.to),
  ]);
  if (cache.error && !cache.leads.length) throw new Error(cache.error);
  const report = buildPmWeekReport({ leads: cache.leads, from: week.from, to: week.to, meta: meta.rows, google: google.rows, submissions: backend.rows });
  const prevReport = buildPmWeekReport({ leads: cache.leads, from: prev.from, to: prev.to, meta: [], google: [], submissions: [] });
  return {
    week, prevWeek: prev, weeks: pmWeeks(12),
    sources: {
      momence: { connected: !!cache.momence?.hosts?.length, syncedAt: cache.syncedAt },
      meta: { configured: meta.configured, errors: meta.errors, ads: meta.rows.length },
      google: { configured: google.configured, errors: google.errors, ads: google.rows.length },
      backend: { configured: backend.configured, errors: backend.errors, rows: backend.rows.length, columns: backend.columns },
    },
    prevTotal: prevReport.total,
    ...report,
  };
}
export type PmWeekData = Awaited<ReturnType<typeof loadPmWeek>>;

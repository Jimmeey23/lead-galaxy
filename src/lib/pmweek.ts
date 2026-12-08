import { todayIST } from "./filters";

/** PM week: Wednesday → Tuesday (IST). offset 0 = last completed week. */
export type PmWeek = { from: string; to: string; label: string; offset: number };

const iso = (d: Date) => d.toISOString().slice(0, 10);

export function pmWeek(offset = 0, today = todayIST()): PmWeek {
  const t = new Date(today + "T00:00:00Z");
  // Days since the most recent Wednesday (Wed=3). A week is complete once its Tuesday has passed.
  const sinceWed = (t.getUTCDay() - 3 + 7) % 7;
  const currentStart = new Date(t);
  currentStart.setUTCDate(t.getUTCDate() - sinceWed);
  const start = new Date(currentStart);
  start.setUTCDate(currentStart.getUTCDate() - 7 * (offset + 1));
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 6);
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return { from: iso(start), to: iso(end), label: `${fmt(start)} – ${fmt(end)} ${end.getUTCFullYear()}`, offset };
}

export const pmWeeks = (n = 12, today = todayIST()) => Array.from({ length: n }, (_, i) => pmWeek(i, today));

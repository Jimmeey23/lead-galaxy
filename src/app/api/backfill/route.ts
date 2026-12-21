import { NextResponse } from "next/server";
import { getLeads, runBackfill } from "@/lib/sheet";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Fills Center/Associate etc. for leads that are in Momence but not in the PM leads sheet, then appends
 * them to the sheet. Also fills blank Center/Associate/Class Type in existing sheet rows from Momence. Runs inside the request for up to ~4 minutes; call again while `remaining` > 0.
 */
export async function GET() {
  await getLeads();
  const start = Date.now();
  // A sync may already be running the Momence-only pass in this instance: let it finish, then run the full pass.
  const first = await runBackfill(200_000, true);
  const r = Date.now() - start > 5_000 ? { ...(await runBackfill(Math.max(10_000, 250_000 - (Date.now() - start)), true)), earlier: first } : first;
  return NextResponse.json(r);
}
export const POST = GET;

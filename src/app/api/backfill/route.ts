import { NextResponse } from "next/server";
import { getLeads, runBackfill } from "@/lib/sheet";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Fills Center/Associate etc. for leads that are in Momence but not in the PM leads sheet, then appends
 * them to the sheet. Runs inside the request for up to ~4 minutes; call again while `remaining` > 0.
 */
export async function GET() {
  await getLeads();
  const r = await runBackfill(240_000);
  return NextResponse.json(r);
}
export const POST = GET;

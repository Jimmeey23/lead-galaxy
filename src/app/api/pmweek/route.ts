import { NextResponse } from "next/server";
import { loadPmWeek } from "@/lib/pmweek-data";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    return NextResponse.json(await loadPmWeek(new URL(req.url).searchParams.get("offset")));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

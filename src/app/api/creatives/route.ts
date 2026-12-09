import { NextResponse } from "next/server";
import { fetchCreatives } from "@/lib/ads/creatives";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const { keys } = (await req.json().catch(() => ({}))) as { keys?: string[] };
  if (!Array.isArray(keys)) return NextResponse.json({ error: "keys[] required" }, { status: 400 });
  return NextResponse.json(await fetchCreatives(keys));
}

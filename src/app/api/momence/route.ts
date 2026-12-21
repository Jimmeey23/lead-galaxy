import { rememberEdit } from "@/lib/momence-details";
import { resolveMomenceHost, MOMENCE_HOSTS } from "@/lib/momence-host";
import { momenceFetch, momenceConfigured } from "@/lib/momence-auth";
import { NextResponse } from "next/server";
import { getLeads, patchLead, removeLeads } from "@/lib/sheet";
import { forgetMomenceLeads } from "@/lib/momence-api";
import { checkAdminKey } from "@/lib/admin-key";
import { writeLeadsToSheet, patchToSheetValues, sheetWriteConfigured } from "@/lib/sheet-write";
import type { Lead } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Fields the UI is allowed to edit, mapped to Momence payload keys */
export const EDITABLE: { field: keyof Lead; label: string; momence: string }[] = [
  { field: "fullName", label: "Full Name", momence: "name" },
  { field: "phone", label: "Phone Number", momence: "phoneNumber" },
  { field: "email", label: "Email", momence: "email" },
  { field: "remarks", label: "Remarks", momence: "remarks" },
  { field: "associate", label: "Associate", momence: "associate" },
  { field: "center", label: "Center", momence: "center" },
  { field: "classType", label: "Class Type", momence: "type" },
  { field: "stageName", label: "Stage Name", momence: "stage" },
  { field: "status", label: "Status", momence: "status" },
  { field: "retentionStatus", label: "Retention Status", momence: "retentionStatus" },
];

const ddmmyy = (iso: string | null) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y.slice(2)}`;
};

function buildPayload(lead: Lead, patch: Record<string, string>) {
  const merged = { ...(lead as unknown as Record<string, unknown>), ...patch } as Record<string, string>;
  const full = String(merged.fullName ?? "").trim();
  const [firstName, ...rest] = full.split(" ");
  const fu = lead.followUps;
  return {
    phoneNumber: String(merged.phone ?? ""),
    sourceId: Number(lead.sourceId) || undefined,
    firstName: firstName ?? "",
    lastName: rest.join(" "),
    email: String(merged.email ?? ""),
    date: ddmmyy(lead.createdAt),
    remarks: String(merged.remarks ?? ""),
    time: "",
    center: String(merged.center ?? ""),
    type: String(merged.classType ?? ""),
    utm_source: lead.utmSource,
    utm_campaign: lead.utmCampaign,
    zipCode: "",
    discoveryAnswer: "",
    age: "",
    fu1D: fu[0]?.date ? ddmmyy(fu[0].date) : "",
    fu1C: fu[0]?.comment ?? "",
    fu2D: fu[1]?.date ? ddmmyy(fu[1].date) : "",
    fu2C: fu[1]?.comment ?? "",
    FU3D: fu[2]?.date ? ddmmyy(fu[2].date) : "",
    FU3C: fu[2]?.comment ?? "",
    terms: "",
    class: "",
    fu4D: fu[3]?.date ? ddmmyy(fu[3].date) : "",
    fu4C: fu[3]?.comment ?? "",
    associate: String(merged.associate ?? ""),
    size: "",
    channel: lead.channel === "Unknown" ? "" : lead.channel,
    childName: "",
    batch: "",
    dob: "",
  };
}

async function pushOne(lead: Lead, patch: Record<string, string>) {
  const configured = momenceConfigured();
  const hostId = resolveMomenceHost(lead);
  const url = `https://momence.com/_api/primary/host/${hostId}/customer-leads/${lead.id}`;
  const payload = buildPayload(lead, patch);
  if (!configured) {
    return {
      id: lead.id,
      ok: false,
      status: 0,
      message:
        "MOMENCE_ALL_COOKIES is not configured — the change was not saved (Momence is the source of truth).",
      localOnly: true,
    };
  }
  try {
    const res = await momenceFetch(url, {
      method: "PUT",
      headers: {
        accept: "application/json, text/plain, */*",
        "content-type": "application/json",
                origin: "https://momence.com",
        referer: `https://momence.com/dashboard/${hostId}/leads/${lead.id}`,
        "x-origin": `https://momence.com/dashboard/${hostId}/leads/${lead.id}`,
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36",
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    return {
      id: lead.id,
      ok: res.ok,
      status: res.status,
      message: res.ok ? "Updated in Momence" : text.slice(0, 300),
    };
  } catch (e) {
    return { id: lead.id, ok: false, status: 0, message: (e as Error).message };
  }
}

export async function GET() {
  return NextResponse.json({
    configured: momenceConfigured(),
    sheetWriteConfigured: sheetWriteConfigured(),
    hostId: MOMENCE_HOSTS.mumbai,
    hosts: MOMENCE_HOSTS,
    editableFields: EDITABLE.map((e) => e.label),
  });
}

export async function PUT(req: Request) {
  const body = (await req.json()) as {
    updates: { id: string; patch: Record<string, string> }[];
  };
  const allowed = new Set(EDITABLE.map((entry) => entry.field));
  if (!Array.isArray(body.updates) || body.updates.some((update) =>
    !update || typeof update.id !== "string" || !update.patch || typeof update.patch !== "object" ||
    Object.entries(update.patch).some(([field, value]) => !allowed.has(field as keyof Lead) || typeof value !== "string"))) {
    return NextResponse.json({ error: "Only supported editable fields are accepted. Conversion is calculated from eligible Sales records and cannot be edited." }, { status: 400 });
  }
  const cache = await getLeads();
  const results = [];
  for (const u of body.updates.slice(0, 500)) {
    const lead = cache.leads.find((l) => l.id === u.id);
    if (!lead) {
      results.push({ id: u.id, ok: false, status: 404, message: "Lead not found" });
      continue;
    }
    const r = await pushOne(lead, u.patch);
    // Momence is the source of truth: only reflect the edit locally once Momence accepted it.
    if (r.ok) { patchLead(u.id, u.patch as unknown as Partial<Lead>); rememberEdit(u.id, u.patch as unknown as Partial<Lead>); }
    results.push(r);
  }
  // Mirror Momence-accepted edits to the PM leads sheet (one batch write).
  const accepted = new Set(results.filter((r) => r.ok).map((r) => r.id));
  const sheet = await writeLeadsToSheet(body.updates.slice(0, 500).filter((u) => accepted.has(u.id)).map((u) => ({ id: u.id, values: patchToSheetValues(u.patch) })));
  const sheetById = new Map(sheet.map((s) => [s.id, s]));
  for (const r of results) {
    const s = sheetById.get(r.id);
    if (s) Object.assign(r, { sheetOk: s.ok, message: `${r.message} · ${s.message}` });
  }
  return NextResponse.json({
    results,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    configured: momenceConfigured(),
  });
}

const MAX_DELETE = 200;

async function deleteOne(lead: Lead) {
  const hostId = resolveMomenceHost(lead);
  if (!/^\d+$/.test(lead.id)) return { id: lead.id, ok: false, status: 0, message: "Not a Momence lead ID" };
  try {
    const res = await momenceFetch(`https://momence.com/_api/primary/host/${hostId}/customer-leads/${lead.id}`, {
      method: "DELETE",
      headers: {
        accept: "application/json, text/plain, */*",
        origin: "https://momence.com",
        referer: `https://momence.com/dashboard/${hostId}/leads`,
        "x-origin": `https://momence.com/dashboard/${hostId}/leads`,
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36",
      },
    });
    const text = await res.text();
    return { id: lead.id, ok: res.ok, status: res.status, message: res.ok ? "Deleted in Momence" : text.slice(0, 300) || `HTTP ${res.status}` };
  } catch (e) {
    return { id: lead.id, ok: false, status: 0, message: (e as Error).message };
  }
}

/** DELETE /api/momence { ids: string[] } with header x-admin-key. Permanently deletes leads in Momence. */
export async function DELETE(req: Request) {
  const auth = checkAdminKey(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (!momenceConfigured()) return NextResponse.json({ error: "Momence login is not configured, so nothing was deleted." }, { status: 503 });
  const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === "string"))] : [];
  if (!ids.length) return NextResponse.json({ error: "No lead IDs given." }, { status: 400 });
  if (ids.length > MAX_DELETE) return NextResponse.json({ error: `At most ${MAX_DELETE} leads per delete.` }, { status: 400 });
  const cache = await getLeads();
  const byId = new Map(cache.leads.map((l) => [l.id, l]));
  const results = [];
  for (const id of ids) {
    const lead = byId.get(id);
    results.push(lead ? await deleteOne(lead) : { id, ok: false, status: 404, message: "Lead not found" });
  }
  const deleted = results.filter((r) => r.ok).map((r) => r.id);
  if (deleted.length) { removeLeads(deleted); forgetMomenceLeads(deleted); }
  return NextResponse.json({ results, succeeded: deleted.length, failed: results.length - deleted.length });
}

import { createHash, timingSafeEqual } from "node:crypto";

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * Destructive actions (deleting leads in Momence) need the ADMIN_KEY from the server env, sent in
 * the x-admin-key header. With no ADMIN_KEY configured they are refused outright.
 */
export function checkAdminKey(req: Request): { ok: true } | { ok: false; status: number; error: string } {
  const expected = process.env.ADMIN_KEY ?? "";
  if (expected.length < 12) return { ok: false, status: 503, error: "Deleting is disabled: set ADMIN_KEY (at least 12 characters) in the server environment." };
  const given = req.headers.get("x-admin-key") ?? "";
  if (!given || !timingSafeEqual(digest(given), digest(expected))) return { ok: false, status: 401, error: "Wrong admin key." };
  return { ok: true };
}

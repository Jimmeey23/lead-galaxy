/** Hosts Meta serves ad creatives from. Anything else is refused by the image proxy (no open proxy / SSRF). */
const ALLOWED = /(^|\.)(fbcdn\.net|facebook\.com|cdninstagram\.com)$/i;

export function isCreativeImageUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && ALLOWED.test(u.hostname);
  } catch {
    return false;
  }
}

/** Same-origin URL for a Meta creative image (blocked as a tracker when loaded from fbcdn.net directly). */
export const proxiedImage = (u: string | null | undefined) => (u && isCreativeImageUrl(u) ? `/api/creatives/image?u=${encodeURIComponent(u)}` : u ?? "");

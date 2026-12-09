"use client";

import React, { useEffect, useMemo, useState } from "react";
import { ExternalLink, ImageOff } from "lucide-react";
import type { Creative } from "@/lib/ads/creatives";
import { proxiedImage } from "@/lib/ads/creative-url";

/** Fetch Meta creatives (thumbnail + preview data) for ad IDs or ad names. */
export function useCreatives(keys: string[]) {
  const [creatives, setCreatives] = useState<Record<string, Creative>>({});
  const [configured, setConfigured] = useState<boolean | null>(null);
  const sig = useMemo(() => [...new Set(keys.filter(Boolean))].slice(0, 150).join("\u0001"), [keys]);
  useEffect(() => {
    const list = sig ? sig.split("\u0001") : [];
    if (!list.length) return;
    let cancelled = false;
    fetch(new URL("/api/creatives", window.location.origin).href, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keys: list }) })
      .then((r) => r.json())
      .then((j: { configured: boolean; creatives?: Creative[] }) => {
        if (cancelled) return;
        setConfigured(j.configured);
        setCreatives((prev) => ({ ...prev, ...Object.fromEntries((j.creatives ?? []).map((c) => [c.key, c])) }));
      })
      .catch(() => !cancelled && setConfigured(false));
    return () => { cancelled = true; };
  }, [sig]);
  return { creatives, configured };
}

/** Square thumbnail; hover shows the full creative card (images, copy, CTA, links). */
export function CreativeThumb({ c, size = 48, alt }: { c?: Creative; size?: number; alt: string }) {
  const [open, setOpen] = useState(false);
  const box = { width: size, height: size };
  return (
    <span className="relative inline-block shrink-0" style={box} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      {c?.thumbnail
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={proxiedImage(c.thumbnail)} alt={alt} width={size} height={size} style={box} className="block max-w-none rounded-md object-cover" loading="lazy" referrerPolicy="no-referrer" />
        : <span style={box} className="flex items-center justify-center rounded-md border" title={c && !c.loaded ? "Creative not available from Meta" : "Loading creative…"}><ImageOff size={14} className="text-faint" /></span>}
      {open && c && (c.images.length > 0 || c.headline || c.primaryText) && (
        <span className="absolute top-0 left-full z-40 ml-2 block w-72 rounded-xl border p-2.5 text-left text-[11.5px] shadow-xl" style={{ background: "var(--bg-elevated)" }}>
          {c.images.length > 0 && (
            <span className={c.images.length > 1 ? "grid grid-cols-2 gap-1" : "block"}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {c.images.slice(0, 4).map((u) => <img key={u} src={proxiedImage(u)} alt="" className="w-full rounded-md object-cover" loading="lazy" referrerPolicy="no-referrer" />)}
            </span>
          )}
          <span className="text-faint mt-1.5 block text-[10.5px]">{c.format}{c.cta ? ` · ${c.cta}` : ""}</span>
          {c.headline && <span className="mt-0.5 block font-semibold">{c.headline}</span>}
          {c.primaryText && <span className="text-muted mt-0.5 line-clamp-4 block">{c.primaryText}</span>}
          <span className="mt-1.5 flex flex-wrap gap-2">
            {c.adsManagerUrl && <a href={c.adsManagerUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 hover:underline">Ads Manager <ExternalLink size={10} /></a>}
            {c.instagramUrl && <a href={c.instagramUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 hover:underline">Instagram <ExternalLink size={10} /></a>}
            {c.postUrl && <a href={c.postUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 hover:underline">Facebook post <ExternalLink size={10} /></a>}
          </span>
        </span>
      )}
    </span>
  );
}

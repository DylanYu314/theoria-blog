/**
 * ⭐ #240. The biggest image a `srcset` offers, for the lightbox.
 *
 * ⚠️ The 1600 variant, not the original. Measured on 2026-09-19 for the first
 * image ever published: 314 KB of PNG against 27 KB of webp at 1600px. A
 * lightbox is a bigger view, not a download of the source file.
 *
 * Falls back to the `src` when there is no srcset — an image narrower than the
 * smallest variant gets none — or when nothing in it parses.
 */
export function largestCandidate(srcset: string | null, fallback: string): string {
  let best: { url: string; width: number } | null = null;
  for (const candidate of (srcset ?? '').split(',')) {
    const [url, descriptor] = candidate.trim().split(/\s+/);
    const width = Number(descriptor?.match(/^(\d+)w$/)?.[1]);
    if (url && Number.isFinite(width) && (!best || width > best.width)) best = { url, width };
  }
  return best?.url ?? fallback;
}

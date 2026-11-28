/**
 * Heal source auto-suggestion: searches rings of candidate positions around
 * the destination and picks the one whose surrounding context (annulus) best
 * matches the destination's context while having low internal detail
 * (so blemishes are not copied). Works on a ≤320px sRGB copy of the proxy.
 */
export interface SmallImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

let cache: { key: string; img: SmallImage } | null = null;

export function smallImageFrom(bmp: ImageBitmap, key: string, maxEdge = 320): SmallImage | null {
  if (cache && cache.key === key) return cache.img;
  const s = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * s));
  const h = Math.max(1, Math.round(bmp.height * s));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bmp, 0, 0, w, h);
  const img = { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
  cache = { key, img };
  return img;
}

function lumAt(img: SmallImage, x: number, y: number): [number, number, number] {
  const xi = Math.min(img.width - 1, Math.max(0, Math.round(x)));
  const yi = Math.min(img.height - 1, Math.max(0, Math.round(y)));
  const i = (yi * img.width + xi) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

/** samples [ring, interior] colours of a disc centred at (cx, cy) with radius r (px) */
function samples(img: SmallImage, cx: number, cy: number, r: number): { ring: number[]; inner: number[] } {
  const ring: number[] = [];
  const inner: number[] = [];
  const n = 24;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    for (const k of [1.15, 1.45]) ring.push(...lumAt(img, cx + Math.cos(t) * r * k, cy + Math.sin(t) * r * k));
    for (const k of [0.35, 0.7]) inner.push(...lumAt(img, cx + Math.cos(t) * r * k, cy + Math.sin(t) * r * k));
  }
  inner.push(...lumAt(img, cx, cy));
  return { ring, inner };
}

function variance(v: number[]): number {
  let m = 0;
  for (const x of v) m += x;
  m /= v.length;
  let s = 0;
  for (const x of v) s += (x - m) * (x - m);
  return s / v.length;
}

/**
 * @param x,y destination in source-normalized coords
 * @param radius normalized to the source long edge
 * @returns suggested source position (source-normalized)
 */
export function suggestHealSource(img: SmallImage, x: number, y: number, radius: number): [number, number] {
  const md = Math.max(img.width, img.height);
  const r = Math.max(1.5, radius * md);
  const cx = x * img.width;
  const cy = y * img.height;
  const dst = samples(img, cx, cy, r);
  let best: [number, number] = [x + radius * 2.5, y];
  let bestScore = Infinity;
  for (const dist of [2.4, 3.2, 4.2, 5.5, 7]) {
    for (let a = 0; a < 16; a++) {
      const t = (a / 16) * Math.PI * 2 + dist;
      const sx = cx + Math.cos(t) * r * dist;
      const sy = cy + Math.sin(t) * r * dist;
      if (sx - r * 1.5 < 0 || sy - r * 1.5 < 0 || sx + r * 1.5 >= img.width || sy + r * 1.5 >= img.height) continue;
      const cand = samples(img, sx, sy, r);
      let ssd = 0;
      for (let i = 0; i < dst.ring.length; i++) {
        const d = dst.ring[i] - cand.ring[i];
        ssd += d * d;
      }
      ssd /= dst.ring.length;
      // prefer flat, clean candidates and nearby positions
      const score = ssd + variance(cand.inner) * 1.5 + dist * 6;
      if (score < bestScore) {
        bestScore = score;
        best = [sx / img.width, sy / img.height];
      }
    }
  }
  return [Math.min(1, Math.max(0, best[0])), Math.min(1, Math.max(0, best[1]))];
}

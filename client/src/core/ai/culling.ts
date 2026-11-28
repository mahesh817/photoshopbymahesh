import { computeImageStats, srgbToLinear } from "./stats";

export interface FrameScore { sharpness: number; exposureScore: number; motionBlur: number; noise: number; overall: number; issues: string[] }
export interface FrameDescriptor { hash: string; signature: number[] }
export type SimilarityInput = FrameDescriptor | string | number[];
export interface BurstItem { id: string; time: number; hash: string; signature: number[] }
const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
function gray(px: Uint8ClampedArray, w: number, x: number, y: number): number { const i = (y * w + x) * 4; return 0.2126 * px[i] / 255 + 0.7152 * px[i + 1] / 255 + 0.0722 * px[i + 2] / 255; }
function region(opts: { subjectBox?: { x: number; y: number; w: number; h: number } } | undefined, w: number, h: number): { x0: number; y0: number; x1: number; y1: number } { const b = opts?.subjectBox; return b ? { x0: Math.floor(clamp(b.x) * w), y0: Math.floor(clamp(b.y) * h), x1: Math.ceil(clamp(b.x + b.w) * w), y1: Math.ceil(clamp(b.y + b.h) * h) } : { x0: Math.floor(w * 0.2), y0: Math.floor(h * 0.2), x1: Math.ceil(w * 0.8), y1: Math.ceil(h * 0.8) }; }
export function scoreFrame(px: Uint8ClampedArray, w: number, h: number, opts?: { subjectBox?: { x: number; y: number; w: number; h: number } }): FrameScore {
  const stats = computeImageStats(px, w, h), r = region(opts, w, h), values: number[] = [], gradients: Array<{ dx: number; dy: number; mag: number }> = [];
  let lapSum = 0, lapSq = 0, n = 0, directional = 0, strong = 0;
  for (let y = Math.max(1, r.y0); y < Math.min(h - 1, r.y1); y++) for (let x = Math.max(1, r.x0); x < Math.min(w - 1, r.x1); x++) {
    const c = gray(px, w, x, y), dx = (gray(px, w, x + 1, y) - gray(px, w, x - 1, y)) / 2, dy = (gray(px, w, x, y + 1) - gray(px, w, x, y - 1)) / 2;
    const lap = gray(px, w, x - 1, y) + gray(px, w, x + 1, y) + gray(px, w, x, y - 1) + gray(px, w, x, y + 1) - 4 * c;
    values.push(c); lapSum += lap; lapSq += lap * lap; n++; const mag = Math.hypot(dx, dy); gradients.push({ dx, dy, mag }); if (mag > 0.06) { strong++; directional += Math.abs(dx * dx - dy * dy) / Math.max(1e-8, dx * dx + dy * dy); }
  }
  const variance = Math.max(0, lapSq / Math.max(1, n) - (lapSum / Math.max(1, n)) ** 2), sharpness = clamp(Math.log1p(variance * 2200) / Math.log1p(2200 * 0.08));
  const exposureScore = clamp(1 - stats.clipHigh * 1.8 - stats.clipLow * 1.8 - Math.abs(stats.meanLuma - 0.5) * 0.8), motionBlur = clamp(strong ? directional / strong : 0), noise = clamp(stats.noiseSigma * 10);
  const overall = clamp(sharpness * 0.42 + exposureScore * 0.32 + (1 - motionBlur) * 0.16 + (1 - noise) * 0.1);
  const issues: string[] = []; if (sharpness < 0.3) issues.push("soft or out of focus"); if (motionBlur > 0.63) issues.push("directional motion blur"); if (exposureScore < 0.55) issues.push("exposure or clipping"); if (noise > 0.55) issues.push("visible noise");
  return { sharpness, exposureScore, motionBlur, noise, overall, issues };
}
export function dHash(px: Uint8ClampedArray, w: number, h: number): string {
  const values: number[] = []; for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) { const sx = Math.min(w - 1, Math.floor((x + 0.5) * w / 9)), sy = Math.min(h - 1, Math.floor((y + 0.5) * h / 8)); values.push(gray(px, w, sx, sy)); }
  let hash = ""; for (let nib = 0; nib < 16; nib++) { let v = 0; for (let bit = 0; bit < 4; bit++) { const index = nib * 4 + bit, x = index % 8, y = Math.floor(index / 8); if (values[y * 9 + x] > values[y * 9 + x + 1]) v |= 1 << (3 - bit); } hash += v.toString(16); } return hash;
}
export function colorSignature(px: Uint8ClampedArray, w: number, h: number): number[] {
  const out = new Array<number>(64).fill(0), step = Math.max(1, Math.ceil(Math.max(w, h) / 96)); let count = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) { const i = (y * w + x) * 4, r = px[i] >> 6, g = px[i + 1] >> 6, b = px[i + 2] >> 6; out[(r * 16) + (g * 4) + b]++; count++; }
  return out.map(v => v / Math.max(1, count));
}
function hashDistance(a: string, b: string): number { let d = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) { const v = parseInt(a[i], 16) ^ parseInt(b[i], 16); d += v.toString(2).split("1").length - 1; } return d + Math.abs(a.length - b.length) * 4; }
function unpack(input: SimilarityInput): FrameDescriptor { return typeof input === "string" ? { hash: input, signature: [] } : Array.isArray(input) ? { hash: "", signature: input } : input; }
export function similarity(a: SimilarityInput, b: SimilarityInput): number { const aa = unpack(a), bb = unpack(b); const hist = aa.signature.length && bb.signature.length && aa.signature.length === bb.signature.length ? 1 - aa.signature.reduce((s, v, i) => s + Math.abs(v - bb.signature[i]), 0) / 2 : 0; const hash = aa.hash && bb.hash ? 1 - hashDistance(aa.hash, bb.hash) / Math.max(1, aa.hash.length * 4) : hist; return clamp(hash * 0.55 + hist * 0.45); }
export function groupBursts(items: BurstItem[], opts: { maxGapMs?: number; maxHamming?: number; includeSingletons?: boolean } = {}): string[][] {
  const gap = opts.maxGapMs ?? 2500, maxHamming = opts.maxHamming ?? 12, sorted = [...items].sort((a, b) => a.time - b.time), groups: string[][] = [];
  let current: BurstItem[] = [];
  for (const item of sorted) { const previous = current[current.length - 1]; const close = previous && item.time - previous.time <= gap && hashDistance(item.hash, previous.hash) <= maxHamming; if (!close && current.length) { if (current.length > 1 || opts.includeSingletons !== false) groups.push(current.map(v => v.id)); current = []; } current.push(item); }
  if (current.length && (current.length > 1 || opts.includeSingletons !== false)) groups.push(current.map(v => v.id)); return groups;
}
export function pickBest(scores: Record<string, FrameScore>, group: string[]): string { return group.reduce((best, id) => (scores[id]?.overall ?? -Infinity) > (scores[best]?.overall ?? -Infinity) ? id : best, group[0]); }
export function frameDescriptor(px: Uint8ClampedArray, w: number, h: number): FrameDescriptor { return { hash: dHash(px, w, h), signature: colorSignature(px, w, h) }; }
export { srgbToLinear };

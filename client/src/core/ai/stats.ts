import type { Point } from "@shared/editSchema";

export interface RgbColor { rgb: [number, number, number]; weight: number }
export interface LabValue { L: number; a: number; b: number }
export interface LabZoneStats { mean: LabValue; std: LabValue; count: number }
export interface WhiteBalanceEstimate {
  temp: number;
  tint: number;
  raw: { temp: number; tint: number };
  damped: { temp: number; tint: number };
}
export interface SkinBox { x: number; y: number; w: number; h: number }

export interface ImageStats {
  width: number;
  height: number;
  sampleCount: number;
  histograms: { r: Uint32Array; g: Uint32Array; b: Uint32Array; luma: Uint32Array };
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
  p1: number;
  p5: number;
  p50: number;
  p95: number;
  p99: number;
  meanLuma: number;
  clipLow: number;
  clipHigh: number;
  grayWorld: { r: number; g: number; b: number };
  grayWorldMeans: { r: number; g: number; b: number };
  wbEstimate: WhiteBalanceEstimate;
  noiseSigma: number;
  meanSaturation: number;
  colorfulness: number;
  skinFraction: number;
  skinMeanLuma: number;
  skinBox: SkinBox | null;
  sharpness: number;
  centerSharpness: number;
  edgeDensity: number;
  topBlueFraction: number;
  dynamicRange: number;
  palette: RgbColor[];
  labMeans: { shadows: LabZoneStats; mids: LabZoneStats; highlights: LabZoneStats };
}

export interface Hsl { h: number; s: number; l: number }
const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
const finite = (v: number, fallback = 0): number => Number.isFinite(v) ? v : fallback;

export function srgbToLinear(v: number): number {
  const x = clamp(v);
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}
export function linearToSrgb(v: number): number {
  const x = clamp(v);
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}
export function rgbToHsl(r: number, g: number, b: number): Hsl {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: finite(s), l };
}

export function rgbToLab(r: number, g: number, b: number): LabValue {
  const R = srgbToLinear(r), G = srgbToLinear(g), B = srgbToLinear(b);
  const x = (R * 0.4124564 + G * 0.3575761 + B * 0.1804375) / 0.95047;
  const y = R * 0.2126729 + G * 0.7151522 + B * 0.072175;
  const z = (R * 0.0193339 + G * 0.119192 + B * 0.9503041) / 1.08883;
  const f = (v: number): number => v > 0.008856451679 ? Math.cbrt(v) : 7.787037037 * v + 16 / 116;
  const fx = f(x), fy = f(y), fz = f(z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}
export function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const fInv = (v: number): number => {
    const v3 = v * v * v;
    return v3 > 0.008856451679 ? v3 : (v - 16 / 116) / 7.787037037;
  };
  const x = 0.95047 * fInv(fx), y = fInv(fy), z = 1.08883 * fInv(fz);
  const R = x * 3.2404542 + y * -1.5371385 + z * -0.4985314;
  const G = x * -0.969266 + y * 1.8760108 + z * 0.041556;
  const B = x * 0.0556434 + y * -0.2040259 + z * 1.0572252;
  return [clamp(linearToSrgb(R)), clamp(linearToSrgb(G)), clamp(linearToSrgb(B))];
}

function percentile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}
function median(values: number[]): number {
  return percentile([...values].sort((a, b) => a - b), 0.5);
}
function isSkin(r: number, g: number, b: number): boolean {
  const R = r * 255, G = g * 255, B = b * 255;
  const y = 0.299 * R + 0.587 * G + 0.114 * B;
  const cb = 128 - 0.168736 * R - 0.331264 * G + 0.5 * B;
  const cr = 128 + 0.5 * R - 0.418688 * G - 0.081312 * B;
  // YCbCr skin locus (Chai & Ngan) intersected with the Kovac RGB rule; the
  // RGB rule rejects warm greys, sand and sunlit stone that only sit near it.
  const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
  const rgbRule = R > 95 && G > 40 && B > 20 && mx - mn > 15 && R - G > 15 && R > B;
  return rgbRule && y > 40 && y < 240 && cb >= 77 && cb <= 127 && cr >= 138 && cr <= 173;
}
function sampleStep(width: number, height: number): number {
  return Math.max(1, Math.ceil(Math.max(width, height) / 512));
}
function rgbAt(px: Uint8ClampedArray, width: number, x: number, y: number): [number, number, number] {
  const i = (y * width + x) * 4;
  return [px[i] / 255, px[i + 1] / 255, px[i + 2] / 255];
}
function lumaAt(px: Uint8ClampedArray, width: number, x: number, y: number): number {
  const i = (y * width + x) * 4;
  return (0.2126 * srgbToLinear(px[i] / 255) + 0.7152 * srgbToLinear(px[i + 1] / 255) + 0.0722 * srgbToLinear(px[i + 2] / 255));
}
function zoneForLuma(v: number): "shadows" | "mids" | "highlights" { return v < 0.3 ? "shadows" : v > 0.7 ? "highlights" : "mids"; }

/**
 * Bounding box (normalized) of the largest 4-connected cluster of grid cells
 * that are mostly skin-toned. Scattered skin-coloured pixels do not form a
 * cluster, so they no longer produce a full-frame "face" box.
 */
function largestSkinCluster(skin: Uint32Array, all: Uint32Array, n: number): SkinBox | null {
  const dense = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) dense[i] = all[i] > 0 && skin[i] / all[i] > 0.4 ? 1 : 0;
  const seen = new Uint8Array(n * n);
  let best: { cells: number; x0: number; y0: number; x1: number; y1: number } | null = null;
  for (let i = 0; i < n * n; i++) {
    if (!dense[i] || seen[i]) continue;
    const stack = [i];
    seen[i] = 1;
    let cells = 0, x0 = n, y0 = n, x1 = -1, y1 = -1;
    while (stack.length) {
      const c = stack.pop() as number, cx = c % n, cy = Math.floor(c / n);
      cells++;
      x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
        const j = ny * n + nx;
        if (dense[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    if (!best || cells > best.cells) best = { cells, x0, y0, x1, y1 };
  }
  if (!best || best.cells < 2) return null;
  return { x: best.x0 / n, y: best.y0 / n, w: (best.x1 - best.x0 + 1) / n, h: (best.y1 - best.y0 + 1) / n };
}

export function computeImageStats(px: Uint8ClampedArray, width: number, height: number): ImageStats {
  const w = Math.max(1, Math.floor(width)), h = Math.max(1, Math.floor(height)), step = sampleStep(w, h);
  const rh = new Uint32Array(256), gh = new Uint32Array(256), bh = new Uint32Array(256), lh = new Uint32Array(256);
  const lumas: number[] = [], highPass: number[] = [], saturations: number[] = [], chromas: number[] = [], rgValues: number[] = [], ybValues: number[] = [];
  const labs: Record<"shadows" | "mids" | "highlights", LabValue[]> = { shadows: [], mids: [], highlights: [] };
  let sumL = 0, low = 0, high = 0, sr = 0, sg = 0, sb = 0, grayCount = 0;
  let skinCount = 0, skinL = 0;
  const SK = 16, skinCells = new Uint32Array(SK * SK), allCells = new Uint32Array(SK * SK);
  let sharpSum = 0, centerSharpSum = 0, edgeCount = 0, count = 0, centerCount = 0, topBlue = 0, topCount = 0;
  const gridW = Math.ceil(w / step), gridH = Math.ceil(h / step), grid = new Float64Array(gridW * gridH);
  const pixels: Array<{ rgb: [number, number, number]; lab: LabValue; l: number }> = [];
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const [r, g, b] = rgbAt(px, w, Math.min(x, w - 1), Math.min(y, h - 1));
    const l = clamp(linearToSrgb(lumaAt(px, w, Math.min(x, w - 1), Math.min(y, h - 1))));
    const li = Math.round(l * 255), lab = rgbToLab(r, g, b), hsl = rgbToHsl(r, g, b);
    const linR = srgbToLinear(r), linG = srgbToLinear(g), linB = srgbToLinear(b);
    rh[Math.round(r * 255)]++; gh[Math.round(g * 255)]++; bh[Math.round(b * 255)]++; lh[li]++;
    lumas.push(l); sumL += l; count++;
    if (r <= 2 / 255 || g <= 2 / 255 || b <= 2 / 255) low++;
    if (r >= 253 / 255 || g >= 253 / 255 || b >= 253 / 255) high++;
    sr += linR; sg += linG; sb += linB; grayCount++;
    saturations.push(hsl.s); chromas.push(Math.max(r, g, b) - Math.min(r, g, b)); rgValues.push(r - g); ybValues.push((r + g) / 2 - b);
    labs[zoneForLuma(l)].push(lab);
    pixels.push({ rgb: [r, g, b], lab, l });
    const flat = isSkin(r, g, b);
    const cell = Math.min(SK - 1, Math.floor((y / h) * SK)) * SK + Math.min(SK - 1, Math.floor((x / w) * SK));
    allCells[cell]++;
    if (flat) { skinCount++; skinL += l; skinCells[cell]++; }
    const gx = Math.floor(x / step), gy = Math.floor(y / step); grid[gy * gridW + gx] = l;
    if (y < h / 3) { topCount++; if (b > r * 1.08 && b > g * 1.02 && l > 0.18) topBlue++; }
  }
  const sorted = [...lumas].sort((a, b) => a - b);
  const p1 = percentile(sorted, 0.01), p5 = percentile(sorted, 0.05), p50 = percentile(sorted, 0.5), p95 = percentile(sorted, 0.95), p99 = percentile(sorted, 0.99);
  const meanLuma = count ? sumL / count : 0;
  const centerX0 = Math.floor(gridW * 0.25), centerX1 = Math.ceil(gridW * 0.75), centerY0 = Math.floor(gridH * 0.25), centerY1 = Math.ceil(gridH * 0.75);
  const gradients: number[] = [];
  for (let gy = 1; gy < gridH - 1; gy++) for (let gx = 1; gx < gridW - 1; gx++) {
    const i = gy * gridW + gx, dx = (grid[i + 1] - grid[i - 1]) / 2, dy = (grid[i + gridW] - grid[i - gridW]) / 2;
    const mag = Math.hypot(dx, dy); gradients.push(mag); if (mag > 0.055) edgeCount++;
    const lap = grid[i - 1] + grid[i + 1] + grid[i - gridW] + grid[i + gridW] - 4 * grid[i];
    sharpSum += lap * lap;
    if (gx >= centerX0 && gx < centerX1 && gy >= centerY0 && gy < centerY1) { centerSharpSum += lap * lap; centerCount++; }
    if (mag > 0.045 && mag < 0.18) highPass.push(Math.abs(lap));
  }
  const medHp = median(highPass), mad = highPass.length ? median(highPass.map(v => Math.abs(v - medHp))) : 0;
  const means = { r: sr / Math.max(1, grayCount), g: sg / Math.max(1, grayCount), b: sb / Math.max(1, grayCount) };
  const meanAndStd = (values: number[]): { mean: number; std: number } => { const mean = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length); return { mean, std: Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length)) }; };
  const rg = meanAndStd(rgValues), yb = meanAndStd(ybValues);
  const colorfulness = (Math.hypot(rg.std, yb.std) + 0.3 * Math.hypot(rg.mean, yb.mean)) * 100;
  const raw = { temp: clamp(-(means.r - means.b) / Math.max(0.05, means.r + means.b) * 190, -100, 100), tint: clamp((means.r + means.b - 2 * means.g) / Math.max(0.05, means.r + means.b) * 150, -100, 100) };
  const warmScene = clamp((means.r - means.b) * 4 + (saturations.reduce((a, b) => a + b, 0) / Math.max(1, saturations.length)) * 0.25, 0, 0.6);
  const dampFactor = 1 - warmScene * 0.55;
  const damped = { temp: raw.temp * dampFactor, tint: raw.tint * (1 - Math.min(0.35, warmScene * 0.35)) };
  const zoneStats = (zone: LabValue[]): LabZoneStats => {
    if (!zone.length) return { mean: { L: 0, a: 0, b: 0 }, std: { L: 0, a: 0, b: 0 }, count: 0 };
    const mean = { L: zone.reduce((s, v) => s + v.L, 0) / zone.length, a: zone.reduce((s, v) => s + v.a, 0) / zone.length, b: zone.reduce((s, v) => s + v.b, 0) / zone.length };
    const std = { L: Math.sqrt(zone.reduce((s, v) => s + (v.L - mean.L) ** 2, 0) / zone.length), a: Math.sqrt(zone.reduce((s, v) => s + (v.a - mean.a) ** 2, 0) / zone.length), b: Math.sqrt(zone.reduce((s, v) => s + (v.b - mean.b) ** 2, 0) / zone.length) };
    return { mean, std, count: zone.length };
  };
  const labMeans = { shadows: zoneStats(labs.shadows), mids: zoneStats(labs.mids), highlights: zoneStats(labs.highlights) };
  const palette = makePalette(pixels);
  const dynamicRange = Math.max(0, Math.log2(Math.max(1e-4, srgbToLinear(p99)) / Math.max(1e-4, srgbToLinear(p1))));
  return {
    width: w, height: h, sampleCount: count, histograms: { r: rh, g: gh, b: bh, luma: lh }, r: rh, g: gh, b: bh, luma: lh,
    p1, p5, p50, p95, p99, meanLuma, clipLow: low / Math.max(1, count), clipHigh: high / Math.max(1, count),
    grayWorld: means, grayWorldMeans: means, wbEstimate: { ...damped, raw, damped }, noiseSigma: 1.4826 * mad,
    meanSaturation: saturations.reduce((a, b) => a + b, 0) / Math.max(1, saturations.length),
    colorfulness,
    skinFraction: skinCount / Math.max(1, count), skinMeanLuma: skinCount ? skinL / skinCount : 0,
    skinBox: largestSkinCluster(skinCells, allCells, SK),
    sharpness: sharpSum / Math.max(1, gradients.length), centerSharpness: centerSharpSum / Math.max(1, centerCount),
    edgeDensity: edgeCount / Math.max(1, gradients.length), topBlueFraction: topBlue / Math.max(1, topCount), dynamicRange, palette, labMeans,
  };
}

function makePalette(points: Array<{ rgb: [number, number, number]; lab: LabValue; l: number }>): RgbColor[] {
  if (!points.length) return [];
  const k = Math.min(5, points.length), centers = Array.from({ length: k }, (_, i) => points[Math.floor(i * (points.length - 1) / Math.max(1, k - 1))].lab);
  const assignments = new Uint8Array(points.length);
  for (let iteration = 0; iteration < 8; iteration++) {
    const sums = centers.map(() => ({ L: 0, a: 0, b: 0, n: 0 }));
    for (let i = 0; i < points.length; i++) {
      let best = 0, bestD = Infinity;
      for (let c = 0; c < centers.length; c++) { const d = (points[i].lab.L - centers[c].L) ** 2 + (points[i].lab.a - centers[c].a) ** 2 + (points[i].lab.b - centers[c].b) ** 2; if (d < bestD) { bestD = d; best = c; } }
      assignments[i] = best; const s = sums[best]; s.L += points[i].lab.L; s.a += points[i].lab.a; s.b += points[i].lab.b; s.n++;
    }
    for (let c = 0; c < centers.length; c++) if (sums[c].n) { centers[c].L = sums[c].L / sums[c].n; centers[c].a = sums[c].a / sums[c].n; centers[c].b = sums[c].b / sums[c].n; }
  }
  const counts = new Uint32Array(k); for (const a of assignments) counts[a]++;
  return centers.map((c, i) => ({ rgb: labToRgb(c.L, c.a, c.b).map(v => Math.round(v * 255)) as [number, number, number], weight: counts[i] / points.length })).sort((a, b) => b.weight - a.weight);
}

export function luminanceHistogramToPoints(hist: Uint32Array): Point[] {
  const total = hist.reduce((a, b) => a + b, 0); let cumulative = 0; const out: Point[] = [];
  for (let i = 0; i < hist.length; i++) { cumulative += hist[i]; if (hist[i] || i === 0 || i === hist.length - 1) out.push({ x: i / 255, y: cumulative / Math.max(1, total) }); }
  return out;
}

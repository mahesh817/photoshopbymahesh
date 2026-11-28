/**
 * Color + geometry math shared by the GPU engine (uniform preparation), the
 * UI (eyedroppers, overlays) and the tests. GLSL in ../shaders mirrors the
 * per-pixel functions documented here.
 */
import {
  clamp,
  HSL_CENTERS,
  type ColorGrading,
  type EditStack,
  type Geometry,
  type Point,
  type ToneCurve,
  type Wheel,
} from "@shared/editSchema";

/* ------------------------------------------------------------------------- */
/* Transfer functions                                                        */
/* ------------------------------------------------------------------------- */

export const srgbToLinear = (v: number): number =>
  v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
export const linearToSrgb = (v: number): number =>
  v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055;

/** Working "perceptual" encoding used by the tone stages: pure gamma 2.2. */
export const WORK_GAMMA = 2.2;
export const toPerceptual = (lin: number): number => Math.pow(Math.max(lin, 0), 1 / WORK_GAMMA);
export const fromPerceptual = (p: number): number => Math.pow(Math.max(p, 0), WORK_GAMMA);

export const LUMA = [0.2126, 0.7152, 0.0722] as const;
export const luma = (r: number, g: number, b: number): number => LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;

/* ------------------------------------------------------------------------- */
/* White balance                                                             */
/* ------------------------------------------------------------------------- */

const TEMP_STOPS = 0.45; // log2 gain on R/B at |temp| = 100
const TINT_STOPS = 0.3; // log2 gain on G at |tint| = 100

/** Linear-light RGB multipliers for relative temp/tint (luminance preserving). */
export function wbMultipliers(temp: number, tint: number): [number, number, number] {
  const t = clamp(temp, -100, 100) / 100;
  const m = clamp(tint, -100, 100) / 100;
  const r = Math.pow(2, TEMP_STOPS * t);
  const g = Math.pow(2, -TINT_STOPS * m);
  const b = Math.pow(2, -TEMP_STOPS * t);
  const y = luma(r, g, b);
  return [r / y, g / y, b / y];
}

/** Solve temp/tint so that the given linear RGB sample becomes neutral. */
export function solveWbFromSample(rgb: [number, number, number]): { temp: number; tint: number } {
  const [r, g, b] = rgb.map(v => Math.max(v, 1e-5)) as [number, number, number];
  const lr = Math.log2(r);
  const lg = Math.log2(g);
  const lb = Math.log2(b);
  const t = (lb - lr) / (2 * TEMP_STOPS);
  const m = (lg - lr - TEMP_STOPS * t) / TINT_STOPS;
  return { temp: clamp(Math.round(t * 100), -100, 100), tint: clamp(Math.round(m * 100), -100, 100) };
}

/* ------------------------------------------------------------------------- */
/* Curves                                                                    */
/* ------------------------------------------------------------------------- */

/** Monotone cubic (Fritsch–Carlson) interpolant through sorted points. */
export function monotoneSpline(pts: Point[]): (x: number) => number {
  const n = pts.length;
  if (n < 2) return x => x;
  const xs = pts.map(p => p.x);
  const ys = pts.map(p => p.y);
  const d: number[] = [];
  const m: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * m[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * m[i + 1]
    );
  };
}

/** Parametric (region) curve: smooth bumps per zone, splits in percent. */
export function parametricCurve(p: ToneCurve["parametric"]): (x: number) => number {
  const s1 = p.split1 / 100;
  const s2 = p.split2 / 100;
  const s3 = p.split3 / 100;
  const zones: [number, number, number][] = [
    [0, s1, p.shadows],
    [s1, s2, p.darks],
    [s2, s3, p.lights],
    [s3, 1, p.highlights],
  ];
  return (x: number) => {
    let y = x;
    for (const [a, b, amt] of zones) {
      if (amt === 0) continue;
      // bump spans the zone plus half of the neighbours for smoothness
      const c = (a + b) / 2;
      const w = (b - a) / 2 + 0.12;
      const t = (x - c) / w;
      if (Math.abs(t) < 1) {
        const bump = 0.5 + 0.5 * Math.cos(Math.PI * t);
        y += (amt / 100) * 0.16 * bump * Math.min(1, x * 6) * Math.min(1, (1 - x) * 6);
      }
    }
    return y;
  };
}

export function isIdentityCurve(pts: Point[]): boolean {
  return pts.every(p => Math.abs(p.x - p.y) < 1e-4);
}

export function isToneCurveIdentity(tc: ToneCurve): boolean {
  const p = tc.parametric;
  return (
    isIdentityCurve(tc.rgb) &&
    isIdentityCurve(tc.r) &&
    isIdentityCurve(tc.g) &&
    isIdentityCurve(tc.b) &&
    p.highlights === 0 &&
    p.lights === 0 &&
    p.darks === 0 &&
    p.shadows === 0
  );
}

export const CURVE_LUT_SIZE = 1024;

/** Build the combined per-channel curve LUT (RGBA float, A unused). */
export function buildCurveLut(tc: ToneCurve, size = CURVE_LUT_SIZE): Float32Array {
  const param = parametricCurve(tc.parametric);
  const rgb = monotoneSpline(tc.rgb);
  const cr = monotoneSpline(tc.r);
  const cg = monotoneSpline(tc.g);
  const cb = monotoneSpline(tc.b);
  const out = new Float32Array(size * 4);
  for (let i = 0; i < size; i++) {
    const x = i / (size - 1);
    const base = clamp(rgb(clamp(param(x), 0, 1)), 0, 1);
    out[i * 4] = clamp(cr(base), 0, 1);
    out[i * 4 + 1] = clamp(cg(base), 0, 1);
    out[i * 4 + 2] = clamp(cb(base), 0, 1);
    out[i * 4 + 3] = 1;
  }
  return out;
}

/** Evaluate the master curve (for drawing the curve editor). */
export function evalMasterCurve(tc: ToneCurve, channel: "rgb" | "r" | "g" | "b"): (x: number) => number {
  if (channel === "rgb") {
    const param = parametricCurve(tc.parametric);
    const rgb = monotoneSpline(tc.rgb);
    return x => clamp(rgb(clamp(param(x), 0, 1)), 0, 1);
  }
  const c = monotoneSpline(tc[channel]);
  return x => clamp(c(x), 0, 1);
}

/* ------------------------------------------------------------------------- */
/* Hue / color grading                                                       */
/* ------------------------------------------------------------------------- */

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const hh = (((h % 360) + 360) % 360) / 60;
  const i = Math.floor(hh);
  const f = hh - i;
  const p = v * (1 - s);
  const q = v * (1 - s * f);
  const t = v * (1 - s * (1 - f));
  switch (i) {
    case 0:
      return [v, t, p];
    case 1:
      return [q, v, p];
    case 2:
      return [p, v, t];
    case 3:
      return [p, q, v];
    case 4:
      return [t, p, v];
    default:
      return [v, p, q];
  }
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d > 1e-6) {
    if (mx === r) h = 60 * (((g - b) / d) % 6);
    else if (mx === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return [h, mx <= 0 ? 0 : d / mx, mx];
}

/** Zero-luminance RGB offset for a grading wheel, scaled by its saturation. */
export function wheelOffset(w: Wheel): [number, number, number, number] {
  const [r, g, b] = hsvToRgb(w.hue, 1, 1);
  const y = luma(r, g, b);
  const k = (w.sat / 100) * 0.22;
  return [(r - y) * k, (g - y) * k, (b - y) * k, w.lum / 100];
}

export function colorGradingUniforms(cg: ColorGrading) {
  return {
    shadows: wheelOffset(cg.shadows),
    midtones: wheelOffset(cg.midtones),
    highlights: wheelOffset(cg.highlights),
    global: wheelOffset(cg.global),
    blending: cg.blending / 100,
    balance: cg.balance / 100,
  };
}

/** Cosine partition-of-unity weights of the 8 HSL channels for a hue. */
export function hslWeights(hue: number): number[] {
  const c = HSL_CENTERS;
  const w = new Array(8).fill(0);
  for (let i = 0; i < 8; i++) {
    const d = ((hue - c[i] + 540) % 360) - 180;
    const next = (c[(i + 1) % 8] - c[i] + 360) % 360;
    const prev = (c[i] - c[(i + 7) % 8] + 360) % 360;
    const span = d >= 0 ? next : prev;
    const t = Math.abs(d) / span;
    w[i] = t < 1 ? 0.5 + 0.5 * Math.cos(Math.PI * t) : 0;
  }
  return w;
}

/* ------------------------------------------------------------------------- */
/* Geometry                                                                  */
/* ------------------------------------------------------------------------- */

export interface GeoParams {
  /** source (EXIF-oriented) pixel dimensions */
  srcW: number;
  srcH: number;
  /** dimensions after rotate90 */
  ow: number;
  oh: number;
  rot: number;
  flipH: boolean;
  flipV: boolean;
  crop: { x: number; y: number; w: number; h: number };
  /** cos/sin of straighten+perspective rotation */
  cos: number;
  sin: number;
  /** combined zoom (auto-constrain * perspective scale) */
  scale: number;
  kv: number;
  kh: number;
  kd: number;
}

export function orientedSize(srcW: number, srcH: number, rot: number): [number, number] {
  return rot % 2 === 1 ? [srcH, srcW] : [srcW, srcH];
}

/** Scale needed so that a W×H frame rotated by `deg` still covers the output. */
export function constrainScale(deg: number, w: number, h: number): number {
  const t = (Math.abs(deg) * Math.PI) / 180;
  const ratio = Math.max(w / h, h / w);
  return Math.cos(t) + ratio * Math.sin(t);
}

export function geoParams(g: Geometry, srcW: number, srcH: number): GeoParams {
  const rot = ((Math.round(g.rotate90) % 4) + 4) % 4;
  const [ow, oh] = orientedSize(srcW, srcH, rot);
  const deg = g.angle + g.perspective.rotate;
  const rad = (deg * Math.PI) / 180;
  const scale = constrainScale(deg, ow, oh) * (g.perspective.scale / 100);
  return autoFill({
    srcW,
    srcH,
    ow,
    oh,
    rot,
    flipH: g.flipH,
    flipV: g.flipV,
    crop: { ...g.crop },
    cos: Math.cos(rad),
    sin: Math.sin(rad),
    scale,
    kv: (g.perspective.vertical / 100) * 0.45,
    kh: (g.perspective.horizontal / 100) * 0.45,
    kd: 0,
  });
}

/** Same as geoParams but includes lens distortion from the optics group. */
export function geoParamsFromStack(s: EditStack, srcW: number, srcH: number): GeoParams {
  const p = geoParams(s.geometry, srcW, srcH);
  p.kd = (s.optics.distortion / 100) * 0.22;
  return autoFill(p);
}

/**
 * Extra zoom so keystone / lens-distortion corrections never reveal empty
 * borders ("constrain crop"). Binary-searches the smallest zoom for which all
 * frame-border samples map inside the source.
 */
export function autoFill(p: GeoParams): GeoParams {
  if (p.kv === 0 && p.kh === 0 && p.kd === 0) return p;
  const probe: GeoParams = { ...p, crop: { x: 0, y: 0, w: 1, h: 1 } };
  const pts: [number, number][] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    pts.push([t, 0], [t, 1], [0, t], [1, t]);
  }
  const fits = (m: number) => {
    probe.scale = p.scale * m;
    return pts.every(([x, y]) => {
      const [sx, sy] = cropToSource(probe, x, y);
      return sx >= -1e-4 && sx <= 1 + 1e-4 && sy >= -1e-4 && sy <= 1 + 1e-4;
    });
  };
  if (fits(1)) return p;
  let lo = 1;
  let hi = 3;
  if (!fits(hi)) return { ...p, scale: p.scale * hi };
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  return { ...p, scale: p.scale * hi };
}

/** Output (crop space, 0..1) → source normalized coordinates. Mirrors GLSL `cropToSource`. */
export function cropToSource(p: GeoParams, qx: number, qy: number): [number, number] {
  const half = Math.max(p.ow, p.oh) / 2;
  // crop space → oriented pixel, centered
  const px = (p.crop.x + qx * p.crop.w) * p.ow - p.ow / 2;
  const py = (p.crop.y + qy * p.crop.h) * p.oh - p.oh / 2;
  // inverse straighten
  let x = (p.cos * px + p.sin * py) / p.scale / half;
  let y = (-p.sin * px + p.cos * py) / p.scale / half;
  // inverse keystone
  const w = 1 + p.kv * y + p.kh * x;
  x /= w;
  y /= w;
  // lens distortion
  const r2 = x * x + y * y;
  const f = 1 + p.kd * r2;
  x *= f;
  y *= f;
  let ox = (x * half + p.ow / 2) / p.ow;
  let oy = (y * half + p.oh / 2) / p.oh;
  if (p.flipH) ox = 1 - ox;
  if (p.flipV) oy = 1 - oy;
  switch (p.rot) {
    case 1:
      return [oy, 1 - ox];
    case 2:
      return [1 - ox, 1 - oy];
    case 3:
      return [1 - oy, ox];
    default:
      return [ox, oy];
  }
}

/** Source normalized → crop space (numerical inverse via Newton iterations). */
export function sourceToCrop(p: GeoParams, sx: number, sy: number): [number, number] {
  let qx = 0.5;
  let qy = 0.5;
  // initial guess from the inverse of rotation/flip/crop only
  for (let iter = 0; iter < 25; iter++) {
    const [fx, fy] = cropToSource(p, qx, qy);
    const ex = fx - sx;
    const ey = fy - sy;
    if (Math.abs(ex) < 1e-7 && Math.abs(ey) < 1e-7) break;
    const h = 1e-4;
    const [ax, ay] = cropToSource(p, qx + h, qy);
    const [bx, by] = cropToSource(p, qx, qy + h);
    const j11 = (ax - fx) / h;
    const j21 = (ay - fy) / h;
    const j12 = (bx - fx) / h;
    const j22 = (by - fy) / h;
    const det = j11 * j22 - j12 * j21;
    if (Math.abs(det) < 1e-12) break;
    qx -= (j22 * ex - j12 * ey) / det;
    qy -= (-j21 * ex + j11 * ey) / det;
  }
  return [qx, qy];
}

/** Output pixel dimensions of the cropped image at a given source scale. */
export function croppedSize(p: GeoParams, scale = 1): [number, number] {
  return [Math.max(1, Math.round(p.ow * p.crop.w * scale)), Math.max(1, Math.round(p.oh * p.crop.h * scale))];
}

/** Aspect ratio presets for the crop tool (w/h, 0 = free, -1 = original). */
export const ASPECT_PRESETS: { id: string; label: string; ratio: number }[] = [
  { id: "free", label: "Free", ratio: 0 },
  { id: "original", label: "Original", ratio: -1 },
  { id: "1:1", label: "1 : 1", ratio: 1 },
  { id: "4:5", label: "4 : 5", ratio: 4 / 5 },
  { id: "5:4", label: "5 : 4", ratio: 5 / 4 },
  { id: "3:2", label: "3 : 2", ratio: 3 / 2 },
  { id: "2:3", label: "2 : 3", ratio: 2 / 3 },
  { id: "4:3", label: "4 : 3", ratio: 4 / 3 },
  { id: "16:9", label: "16 : 9", ratio: 16 / 9 },
  { id: "9:16", label: "9 : 16", ratio: 9 / 16 },
  { id: "2.39:1", label: "2.39 : 1", ratio: 2.39 },
];

/** Fit a crop rect (normalized in oriented space) to an aspect ratio, keeping its center. */
export function fitCropToAspect(
  crop: { x: number; y: number; w: number; h: number },
  ratio: number,
  ow: number,
  oh: number
): { x: number; y: number; w: number; h: number } {
  if (ratio <= 0) return crop;
  const cx = crop.x + crop.w / 2;
  const cy = crop.y + crop.h / 2;
  // ratio in pixels: (w*ow)/(h*oh) = ratio
  let w = crop.w;
  let h = (w * ow) / (ratio * oh);
  if (h > crop.h) {
    h = crop.h;
    w = (h * ratio * oh) / ow;
  }
  // grow to the largest that fits in the image around the center
  const maxW = Math.min(cx, 1 - cx) * 2;
  const maxH = Math.min(cy, 1 - cy) * 2;
  const k = Math.min(maxW / w, maxH / h, 1 / w, 1 / h);
  if (k > 1 && crop.w >= 0.999 && crop.h >= 0.999) {
    w *= k;
    h *= k;
  }
  w = Math.min(w, 1);
  h = Math.min(h, 1);
  return {
    x: clamp(cx - w / 2, 0, 1 - w),
    y: clamp(cy - h / 2, 0, 1 - h),
    w,
    h,
  };
}

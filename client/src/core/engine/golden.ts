/**
 * In-browser golden-image harness for the WebGL2 pipeline.
 * Renders a deterministic synthetic chart through each shader stage and
 * exposes results on `window.__golden` for the Playwright runner
 * (tests/golden/run_golden.py), which compares them to stored references.
 */
import { defaultEditStack, type EditStack } from "@shared/editSchema";
import { Renderer } from "../engine/renderer";
import { parseCubeLut, cubeTo2DTexture } from "../presets/cube";

export interface GoldenCase {
  name: string;
  stage: string;
  mutate: (s: EditStack) => void;
  /** semantic assertion on [before, after] mean sRGB stats */
  expect?: (base: Stats, cur: Stats) => string | null;
}

export interface Stats {
  mean: [number, number, number];
  topMean: number;
  bottomMean: number;
  cornerMean: number;
  centerMean: number;
  width: number;
  height: number;
}

export interface GoldenResult {
  name: string;
  stage: string;
  ok: boolean;
  error: string | null;
  stats: Stats;
  /** PNG data URL of the render for golden comparison */
  png: string;
}

const W = 384;
const H = 256;

export function makeChart(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  // top: gray ramp
  for (let x = 0; x < W; x++) {
    const v = Math.round((x / (W - 1)) * 255);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, 0, 1, H / 2);
  }
  // bottom: hue bars with saturation falloff
  for (let x = 0; x < W; x++) {
    for (let y = H / 2; y < H; y += 4) {
      const hue = (x / W) * 360;
      const sat = 100 - ((y - H / 2) / (H / 2)) * 80;
      ctx.fillStyle = `hsl(${hue} ${sat}% 50%)`;
      ctx.fillRect(x, y, 1, 4);
    }
  }
  // fine detail block (for sharpen / NR)
  for (let y = 100; y < 124; y += 2) {
    ctx.fillStyle = "#202020";
    ctx.fillRect(170, y, 44, 1);
  }
  return c;
}

const lum = (d: Uint8ClampedArray, i: number) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

export function computeStats(p: { data: Uint8ClampedArray; width: number; height: number }): Stats {
  const { data, width, height } = p;
  let r = 0;
  let g = 0;
  let b = 0;
  let top = 0;
  let nt = 0;
  let bot = 0;
  let nb = 0;
  let corner = 0;
  let nc = 0;
  let center = 0;
  let nce = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      const L = lum(data, i);
      if (y < height / 2) {
        top += L;
        nt++;
      } else {
        bot += L;
        nb++;
      }
      const dx = Math.abs(x / width - 0.5);
      const dy = Math.abs(y / height - 0.5);
      if (dx > 0.42 && dy > 0.4) {
        corner += L;
        nc++;
      }
      if (dx < 0.1 && dy < 0.1) {
        center += L;
        nce++;
      }
    }
  }
  const n = width * height;
  return {
    mean: [r / n, g / n, b / n],
    topMean: top / Math.max(1, nt),
    bottomMean: bot / Math.max(1, nb),
    cornerMean: corner / Math.max(1, nc),
    centerMean: center / Math.max(1, nce),
    width,
    height,
  };
}

const L = (s: Stats) => (s.mean[0] * 0.2126 + s.mean[1] * 0.7152 + s.mean[2] * 0.0722);
const need = (cond: boolean, msg: string) => (cond ? null : msg);

const IDENTITY_LUT = (() => {
  const n = 9;
  const lines = [`TITLE "warm"`, `LUT_3D_SIZE ${n}`];
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) lines.push(`${Math.min(1, (r / (n - 1)) * 1.1).toFixed(4)} ${(g / (n - 1)).toFixed(4)} ${((b / (n - 1)) * 0.85).toFixed(4)}`);
  return lines.join("\n");
})();

export const GOLDEN_CASES: GoldenCase[] = [
  { name: "identity", stage: "prep+output", mutate: () => {} },
  { name: "exposure_plus1", stage: "main", mutate: s => (s.basic.exposure = 1), expect: (a, b) => need(L(b) > L(a) + 15, "exposure +1 should brighten") },
  { name: "exposure_minus1", stage: "main", mutate: s => (s.basic.exposure = -1), expect: (a, b) => need(L(b) < L(a) - 15, "exposure -1 should darken") },
  { name: "temp_warm", stage: "main", mutate: s => (s.basic.temp = 60), expect: (a, b) => need(b.mean[0] - b.mean[2] > a.mean[0] - a.mean[2] + 8, "warm temp should raise R-B") },
  { name: "tint_magenta", stage: "main", mutate: s => (s.basic.tint = 60), expect: (a, b) => need(b.mean[1] < a.mean[1] - 2, "magenta tint should lower G") },
  { name: "contrast", stage: "main", mutate: s => (s.basic.contrast = 80) },
  { name: "highlights_shadows", stage: "main", mutate: s => { s.basic.highlights = -80; s.basic.shadows = 80; } },
  { name: "whites_blacks", stage: "main", mutate: s => { s.basic.whites = 60; s.basic.blacks = -60; } },
  { name: "clarity_texture", stage: "main", mutate: s => { s.basic.clarity = 70; s.basic.texture = 60; } },
  { name: "dehaze", stage: "main", mutate: s => (s.basic.dehaze = 60) },
  { name: "saturation_minus100", stage: "main", mutate: s => (s.basic.saturation = -100), expect: (_a, b) => need(Math.abs(b.mean[0] - b.mean[2]) < 3 && Math.abs(b.mean[0] - b.mean[1]) < 3, "saturation -100 should be neutral") },
  { name: "vibrance", stage: "main", mutate: s => (s.basic.vibrance = 80) },
  { name: "tone_curve", stage: "main", mutate: s => { s.toneCurve.rgb = [{ x: 0, y: 0 }, { x: 0.25, y: 0.15 }, { x: 0.75, y: 0.85 }, { x: 1, y: 1 }]; s.toneCurve.parametric.shadows = -40; } },
  { name: "hsl_blue_sat", stage: "main", mutate: s => { s.hsl.sat[5] = -100; s.hsl.lum[3] = 50; s.hsl.hue[0] = 30; } },
  { name: "color_grading", stage: "main", mutate: s => { s.colorGrading.shadows = { hue: 220, sat: 60, lum: 0 }; s.colorGrading.highlights = { hue: 40, sat: 60, lum: 0 }; } },
  { name: "lut_warm", stage: "main", mutate: s => (s.lut = { id: "golden-lut", amount: 100 }), expect: (a, b) => need(b.mean[2] < a.mean[2] - 5, "warm LUT should reduce blue") },
  {
    name: "local_radial",
    stage: "local",
    mutate: s => s.local.push({ id: "m1", name: "Radial", enabled: true, invert: false, amount: 100, components: [{ id: "c1", type: "radial", op: "add", invert: false, cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2, angle: 0, feather: 50 }], adjust: { ...zeroLocal(), exposure: 2 } }),
    expect: (a, b) => need(b.centerMean > a.centerMean + 10 && Math.abs(b.cornerMean - a.cornerMean) < 4, "radial mask should brighten only center"),
  },
  {
    name: "local_linear",
    stage: "local",
    mutate: s => s.local.push({ id: "m2", name: "Linear", enabled: true, invert: false, amount: 100, components: [{ id: "c2", type: "linear", op: "add", invert: false, x0: 0.5, y0: 0.0, x1: 0.5, y1: 0.5 }], adjust: { ...zeroLocal(), exposure: -2 } }),
    expect: (a, b) => need(b.topMean < a.topMean - 5, "linear gradient should darken top"),
  },
  {
    name: "local_brush",
    stage: "local",
    mutate: s => s.local.push({ id: "m3", name: "Brush", enabled: true, invert: false, amount: 100, components: [{ id: "c3", type: "brush", op: "add", invert: false, strokes: [{ points: [[0.3, 0.5, 1], [0.7, 0.5, 1]], size: 0.15, feather: 30, flow: 100, erase: false, autoMask: false }] }], adjust: { ...zeroLocal(), saturation: -100, exposure: 1 } }),
    expect: (a, b) => need(b.centerMean > a.centerMean + 5, "brush should brighten center band"),
  },
  {
    name: "local_luminance",
    stage: "local",
    mutate: s => s.local.push({ id: "m4", name: "Lum", enabled: true, invert: false, amount: 100, components: [{ id: "c4", type: "luminance", op: "add", invert: false, min: 0.7, max: 1, feather: 0.1 }], adjust: { ...zeroLocal(), exposure: -1.5 } }),
  },
  {
    name: "local_color",
    stage: "local",
    mutate: s => s.local.push({ id: "m5", name: "Color", enabled: true, invert: false, amount: 100, components: [{ id: "c5", type: "color", op: "add", invert: false, samples: [[0.0, 0.0, 0.8]], tolerance: 40 }], adjust: { ...zeroLocal(), hue: 90 } }),
  },
  { name: "sharpen", stage: "detail", mutate: s => { s.detail.sharpen.amount = 120; s.detail.sharpen.radius = 1.5; } },
  { name: "noise_reduction", stage: "detail", mutate: s => { s.detail.nr.luma = 80; s.detail.nr.chroma = 60; } },
  { name: "vignette", stage: "output", mutate: s => (s.optics.vignette.amount = -80), expect: (a, b) => need(b.cornerMean < a.cornerMean - 5 && Math.abs(b.centerMean - a.centerMean) < 6, "vignette should darken corners only") },
  { name: "grain", stage: "output", mutate: s => (s.optics.grain.amount = 60) },
  { name: "chromatic_aberration", stage: "prep", mutate: s => (s.optics.chromaticAberration.redCyan = 80) },
  { name: "distortion", stage: "prep", mutate: s => (s.optics.distortion = 50) },
  { name: "crop_half", stage: "prep", mutate: s => (s.geometry.crop = { x: 0, y: 0, w: 1, h: 0.5 }), expect: (_a, b) => need(Math.abs(b.width / b.height - (384 / 128)) < 0.05 && Math.abs(b.bottomMean - b.topMean) < 30, "crop to top half should keep gray ramp only") },
  { name: "rotate90", stage: "prep", mutate: s => (s.geometry.rotate90 = 1), expect: (_a, b) => need(b.height > b.width, "rotate 90 should swap dimensions") },
  { name: "straighten", stage: "prep", mutate: s => (s.geometry.angle = 10) },
  { name: "flip_h", stage: "prep", mutate: s => (s.geometry.flipH = true) },
  { name: "perspective", stage: "prep", mutate: s => (s.geometry.perspective.vertical = 40) },
  { name: "heal_spot", stage: "prep", mutate: s => s.heal.push({ id: "h1", mode: "heal", x: 0.5, y: 0.44, sx: 0.5, sy: 0.2, radius: 0.04, feather: 50, opacity: 100 }) },
];

function zeroLocal(): EditStack["local"][number]["adjust"] {
  return { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temp: 0, tint: 0, saturation: 0, clarity: 0, dehaze: 0, texture: 0, hue: 0, sharpness: 0 };
}

function toPng(p: { data: Uint8ClampedArray; width: number; height: number }): string {
  const c = document.createElement("canvas");
  c.width = p.width;
  c.height = p.height;
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(p.data), p.width, p.height), 0, 0);
  return c.toDataURL("image/png");
}

export async function runGolden(): Promise<{ caps: Renderer["caps"]; results: GoldenResult[] }> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const r = new Renderer(canvas);
  const chart = makeChart();
  const bmp = await createImageBitmap(chart);
  r.setProxy(bmp, W, H, W, H);
  const lut = parseCubeLut(IDENTITY_LUT);
  const tex = cubeTo2DTexture(lut);
  r.setLut("golden-lut", { ...tex, size: lut.size });
  const baseStack = defaultEditStack();
  const basePx = r.renderToPixels(baseStack, 1024);
  if (!basePx) throw new Error("renderToPixels returned null");
  const base = computeStats(basePx);
  const results: GoldenResult[] = [];
  for (const c of GOLDEN_CASES) {
    const s = defaultEditStack();
    c.mutate(s);
    let error: string | null = null;
    let px = basePx;
    try {
      const out = r.renderToPixels(s, 1024);
      if (!out) throw new Error("no output");
      px = out;
      const err = r.gl.getError();
      if (err !== r.gl.NO_ERROR) error = `GL error 0x${err.toString(16)}`;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const stats = computeStats(px);
    if (!error && c.expect) error = c.expect(base, stats);
    if (!error && c.name === "identity") {
      // identity must reproduce the chart within 2/255 on average
      const src = chart.getContext("2d")?.getImageData(0, 0, W, H).data;
      if (src) {
        let d = 0;
        for (let i = 0; i < src.length; i += 4) d += Math.abs(src[i] - px.data[i]) + Math.abs(src[i + 1] - px.data[i + 1]) + Math.abs(src[i + 2] - px.data[i + 2]);
        const avg = d / ((src.length / 4) * 3);
        if (avg > 2) error = `identity mean abs error ${avg.toFixed(2)} > 2`;
      }
    }
    results.push({ name: c.name, stage: c.stage, ok: !error, error, stats, png: toPng(px) });
  }
  // full-res tiled export must match the single-pass render
  try {
    const s = defaultEditStack();
    s.basic.exposure = 0.5;
    s.basic.clarity = 40;
    const single = r.renderToPixels(s, 1024);
    const tiled = await r.renderFull(s, W, H, { tileSize: 100 });
    let d = 0;
    if (single) for (let i = 0; i < tiled.data.length; i += 4) d += Math.abs(single.data[i] - tiled.data[i]);
    const avg = d / (tiled.data.length / 4);
    results.push({ name: "tiled_export_matches", stage: "export", ok: avg < 2.5, error: avg < 2.5 ? null : `tiled vs single mean abs diff ${avg.toFixed(2)}`, stats: computeStats(tiled), png: toPng(tiled) });
  } catch (e) {
    results.push({ name: "tiled_export_matches", stage: "export", ok: false, error: e instanceof Error ? e.message : String(e), stats: base, png: "" });
  }
  const caps = r.caps;
  r.dispose();
  return { caps, results };
}

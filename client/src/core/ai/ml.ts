/**
 * On-device ML (transformers.js / ONNX Runtime Web). Models are downloaded
 * from the Hugging Face hub on first use and cached by the browser.
 *  - Scene/lighting: CLIP ViT-B/32 zero-shot (Xenova/clip-vit-base-patch32)
 *  - Segmentation masks: SegFormer-B0 ADE20k (Xenova/segformer-b0-finetuned-ade-512-512)
 * Every function has a deterministic heuristic fallback so the feature keeps
 * working offline or when WebGPU/WASM model loading fails.
 */
import type { AiMaskKind } from "@shared/editSchema";
import { LIGHTING_LABELS, LIGHTING_PROMPTS, SCENE_LABELS, SCENE_PROMPTS, type SceneResult } from "./labels";

type Pipe = (input: unknown, ...args: unknown[]) => Promise<unknown>;

const CLIP_MODEL = "Xenova/clip-vit-base-patch32";
const SEG_MODEL = "Xenova/segformer-b0-finetuned-ade-512-512";

export type MlStatus = "idle" | "loading" | "ready" | "failed";
const status: Record<"clip" | "seg", MlStatus> = { clip: "idle", seg: "idle" };
const listeners = new Set<() => void>();
export function mlStatus(): Record<"clip" | "seg", MlStatus> {
  return { ...status };
}
export function onMlStatus(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function setStatus(k: "clip" | "seg", s: MlStatus) {
  status[k] = s;
  listeners.forEach(l => l());
}

let mlDisabled = false;
export function setMlEnabled(on: boolean): void {
  mlDisabled = !on;
}

const pipes = new Map<string, Promise<Pipe>>();
async function getPipe(task: string, model: string, key: "clip" | "seg"): Promise<Pipe> {
  const k = `${task}:${model}`;
  let p = pipes.get(k);
  if (!p) {
    setStatus(key, "loading");
    p = (async () => {
      const tf = await import("@huggingface/transformers");
      tf.env.allowLocalModels = false;
      const hasGpu = typeof navigator !== "undefined" && "gpu" in navigator;
      const make = (device: "webgpu" | "wasm") =>
        (tf.pipeline as unknown as (t: string, m: string, o: Record<string, unknown>) => Promise<Pipe>)(task, model, {
          device,
          dtype: device === "webgpu" ? "fp32" : "q8",
        });
      try {
        return hasGpu ? await make("webgpu") : await make("wasm");
      } catch {
        return await make("wasm");
      }
    })();
    pipes.set(k, p);
    p.then(() => setStatus(key, "ready")).catch(() => {
      setStatus(key, "failed");
      pipes.delete(k);
    });
  }
  return p;
}

async function toBlobUrl(img: ImageBitmap, max: number): Promise<string> {
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const w = Math.round(img.width * k);
  const h = Math.round(img.height * k);
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext("2d") as OffscreenCanvasRenderingContext2D;
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  return URL.createObjectURL(blob);
}

/* ------------------------------------------------------------------------- */
/* Scene classification                                                        */
/* ------------------------------------------------------------------------- */

export async function classifySceneMl(img: ImageBitmap): Promise<SceneResult | null> {
  if (mlDisabled) return null;
  let url = "";
  try {
    const clf = await getPipe("zero-shot-image-classification", CLIP_MODEL, "clip");
    url = await toBlobUrl(img, 384);
    const scenePrompts = SCENE_LABELS.map(l => SCENE_PROMPTS[l]);
    const lightPrompts = LIGHTING_LABELS.map(l => LIGHTING_PROMPTS[l]);
    const [sr, lr] = (await Promise.all([clf(url, scenePrompts), clf(url, lightPrompts)])) as { label: string; score: number }[][];
    const scene = Object.fromEntries(SCENE_LABELS.map(l => [l, sr.find(r => r.label === SCENE_PROMPTS[l])?.score ?? 0])) as SceneResult["scene"];
    const lighting = Object.fromEntries(LIGHTING_LABELS.map(l => [l, lr.find(r => r.label === LIGHTING_PROMPTS[l])?.score ?? 0])) as SceneResult["lighting"];
    const topScene = SCENE_LABELS.reduce((a, b) => (scene[b] > scene[a] ? b : a));
    const topLighting = LIGHTING_LABELS.reduce((a, b) => (lighting[b] > lighting[a] ? b : a));
    return { scene, lighting, topScene, topLighting, method: "ml" };
  } catch {
    return null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

/* ------------------------------------------------------------------------- */
/* Segmentation masks                                                          */
/* ------------------------------------------------------------------------- */

const BACKGROUND_CLASSES = new Set([
  "wall", "building", "sky", "floor", "tree", "ceiling", "road", "grass", "sidewalk", "earth", "mountain", "plant", "water", "sea", "field", "fence", "rock", "sand", "skyscraper", "path", "stairs", "runway", "river", "bridge", "hill", "dirt track", "land", "waterfall", "lake", "house", "windowpane", "door", "railing", "column", "stairway", "step", "ground", "palm", "flower", "curtain", "rug", "floor;flooring", "sky;", "tower", "awning", "streetlight", "pole", "signboard", "bannister", "escalator", "screen door", "hovel", "canopy", "booth",
]);

export interface MaskResult {
  alpha: Uint8Array;
  width: number;
  height: number;
  method: "ml" | "heuristic";
}

interface SegOut {
  label: string;
  mask: { data: Uint8Array | Uint8ClampedArray; width: number; height: number };
}

function combine(segs: SegOut[], pick: (label: string) => boolean): { data: Uint8Array; w: number; h: number } | null {
  const chosen = segs.filter(s => pick(s.label.toLowerCase()));
  if (!segs.length) return null;
  const { width: w, height: h } = segs[0].mask;
  const out = new Uint8Array(w * h);
  for (const s of chosen) {
    const d = s.mask.data;
    for (let i = 0; i < out.length; i++) if (d[i] > out[i]) out[i] = d[i];
  }
  return { data: out, w, h };
}

function resizeAlpha(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const fy = ((y + 0.5) / dh) * sh - 0.5;
    const y0 = Math.max(0, Math.floor(fy));
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = Math.min(1, Math.max(0, fy - y0));
    for (let x = 0; x < dw; x++) {
      const fx = ((x + 0.5) / dw) * sw - 0.5;
      const x0 = Math.max(0, Math.floor(fx));
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = Math.min(1, Math.max(0, fx - x0));
      const a = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx;
      const b = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx;
      out[y * dw + x] = Math.round(a * (1 - ty) + b * ty);
    }
  }
  return out;
}

export async function segmentMl(img: ImageBitmap, kind: AiMaskKind, outW: number, outH: number): Promise<MaskResult | null> {
  if (mlDisabled) return null;
  let url = "";
  try {
    const seg = await getPipe("image-segmentation", SEG_MODEL, "seg");
    url = await toBlobUrl(img, 512);
    const segs = (await seg(url)) as SegOut[];
    const pick =
      kind === "sky"
        ? (l: string) => l.startsWith("sky")
        : kind === "person"
          ? (l: string) => l.startsWith("person")
          : (l: string) => !BACKGROUND_CLASSES.has(l) && !l.startsWith("sky") && !l.startsWith("wall") && !l.startsWith("floor");
    let res = combine(segs, pick);
    if (!res) return null;
    if (kind === "background") res = { ...res, data: res.data.map(v => 255 - v) as Uint8Array };
    const any = res.data.some(v => v > 127);
    if (!any && kind !== "background") return null;
    return { alpha: resizeAlpha(res.data, res.w, res.h, outW, outH), width: outW, height: outH, method: "ml" };
  } catch {
    return null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

/* ------------------------------------------------------------------------- */
/* Heuristic fallbacks                                                         */
/* ------------------------------------------------------------------------- */

export function heuristicMask(px: { data: Uint8ClampedArray; width: number; height: number }, kind: AiMaskKind): MaskResult {
  const { data, width: w, height: h } = px;
  const out = new Uint8Array(w * h);
  if (kind === "sky") {
    // column-wise flood from the top over bright, low-texture, blue-ish/neutral pixels
    for (let x = 0; x < w; x++) {
      let open = true;
      for (let y = 0; y < h && open; y++) {
        const i = (y * w + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const blueish = b >= r - 6 && b >= g - 12;
        const below = y + 1 < h ? (y + 1) * w + x : y * w + x;
        const j = below * 4;
        const grad = Math.abs(L - (0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2]));
        if ((L > 110 && (blueish || L > 200)) && grad < 18) out[y * w + x] = 255;
        else open = false;
      }
    }
  } else {
    // center-weighted color saliency against the border mean
    let br = 0;
    let bg = 0;
    let bb = 0;
    let n = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (x > 2 && y > 2 && x < w - 3 && y < h - 3) continue;
        const i = (y * w + x) * 4;
        br += data[i];
        bg += data[i + 1];
        bb += data[i + 2];
        n++;
      }
    br /= n;
    bg /= n;
    bb /= n;
    const sal = new Float32Array(w * h);
    let max = 1;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const dx = (x / w - 0.5) * 2;
        const dy = (y / h - 0.5) * 2;
        const center = Math.exp(-(dx * dx + dy * dy) * 1.4);
        let s = Math.hypot(data[i] - br, data[i + 1] - bg, data[i + 2] - bb) * center;
        if (kind === "person") {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const skin = r > 80 && r > g && g > b && r - b > 20 && r - g < 90 ? 1.6 : 0.6;
          s *= skin;
        }
        sal[y * w + x] = s;
        if (s > max) max = s;
      }
    const thr = max * 0.35;
    for (let i = 0; i < sal.length; i++) out[i] = sal[i] > thr ? 255 : Math.round(Math.min(1, sal[i] / thr) * 120);
    if (kind === "background") for (let i = 0; i < out.length; i++) out[i] = 255 - out[i];
  }
  return { alpha: out, width: w, height: h, method: "heuristic" };
}

/** Binary-ish refine: smooth edges with a box blur, then contrast-stretch. */
export function refineMask(alpha: Uint8Array, w: number, h: number, radius: number, contrast = 1.6): Uint8Array {
  if (radius <= 0) return alpha;
  const tmp = new Float32Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -radius; x <= radius; x++) acc += alpha[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (radius * 2 + 1);
      acc += alpha[y * w + Math.min(w - 1, x + radius + 1)] - alpha[y * w + Math.max(0, x - radius)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -radius; y <= radius; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      const v = acc / (radius * 2 + 1) / 255;
      const c = Math.min(1, Math.max(0, (v - 0.5) * contrast + 0.5));
      out[y * w + x] = Math.round(c * 255);
      acc += tmp[Math.min(h - 1, y + radius + 1) * w + x] - tmp[Math.max(0, y - radius) * w + x];
    }
  }
  return out;
}

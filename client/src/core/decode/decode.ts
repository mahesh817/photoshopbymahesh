/**
 * Decoding: native browser codecs (JPEG/PNG/WebP/AVIF/HEIC where supported,
 * EXIF orientation applied by createImageBitmap) and camera RAW through
 * LibRaw compiled to WebAssembly (runs in its own worker). If RAW demosaic
 * fails we fall back to the embedded JPEG preview and say so.
 */
import exifr from "exifr";
import type { ExifSummary } from "../db/db";
import type { GuideImage } from "../masks/brush";

export const RAW_EXTENSIONS = [
  "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "raf", "orf", "rw2", "pef", "dng", "srw", "3fr", "iiq", "erf", "mef", "mos", "mrw", "x3f", "kdc", "dcr", "rwl",
];
export const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "avif", "heic", "heif", "gif", "bmp", "tif", "tiff"];

export const extOf = (name: string): string => (name.split(".").pop() ?? "").toLowerCase();
export const isRawName = (name: string): boolean => RAW_EXTENSIONS.includes(extOf(name));
export const isSupportedName = (name: string): boolean =>
  RAW_EXTENSIONS.includes(extOf(name)) || IMAGE_EXTENSIONS.includes(extOf(name));

export async function sha256(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, "0")).join("");
}

/* ------------------------------------------------------------------------- */
/* EXIF                                                                       */
/* ------------------------------------------------------------------------- */

type ExifRaw = Record<string, unknown>;

export async function readExif(buf: ArrayBuffer): Promise<ExifSummary> {
  let raw: ExifRaw | undefined;
  try {
    raw = (await exifr.parse(buf, { tiff: true, exif: true, gps: true, xmp: false, icc: false, iptc: true, mergeOutput: true })) as ExifRaw | undefined;
  } catch {
    raw = undefined;
  }
  if (!raw) return {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const date = raw.DateTimeOriginal ?? raw.CreateDate ?? raw.ModifyDate;
  const all: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined || v === null || k === "thumbnail" || k === "makerNote" || k === "MakerNote" || k === "userComment") continue;
    if (v instanceof Uint8Array || ArrayBuffer.isView(v)) continue;
    const s = v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (s.length < 200) all[k] = s;
  }
  const lat = num(raw.latitude);
  const lon = num(raw.longitude);
  return {
    make: str(raw.Make),
    model: str(raw.Model),
    lens: str(raw.LensModel) ?? str(raw.Lens),
    iso: num(raw.ISO) ?? num(raw.ISOSpeedRatings),
    exposureTime: num(raw.ExposureTime),
    fNumber: num(raw.FNumber),
    focalLength: num(raw.FocalLength),
    flash: typeof raw.Flash === "string" ? !/did not fire|off|no flash/i.test(raw.Flash) : typeof raw.Flash === "number" ? (raw.Flash & 1) === 1 : undefined,
    captureTime: date instanceof Date && !Number.isNaN(date.getTime()) ? date.getTime() : undefined,
    gps: lat !== undefined && lon !== undefined ? { lat, lon } : undefined,
    orientation: num(raw.Orientation),
    software: str(raw.Software),
    artist: str(raw.Artist),
    copyright: str(raw.Copyright),
    all,
  };
}

export function formatShutter(t?: number): string {
  if (!t) return "–";
  return t >= 1 ? `${t.toFixed(t < 10 ? 1 : 0)}s` : `1/${Math.round(1 / t)}s`;
}

/* ------------------------------------------------------------------------- */
/* Pixel decode                                                               */
/* ------------------------------------------------------------------------- */

export interface Decoded {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  /** "native" | "raw" | "raw-embedded-preview" */
  method: "native" | "raw" | "raw-embedded-preview";
}

type LibRawCtor = typeof import("libraw-wasm").default;
let librawCtor: Promise<LibRawCtor> | null = null;
const loadLibRaw = () => (librawCtor ??= import("libraw-wasm").then(m => m.default));

function rgbToBitmap(data: Uint8Array | Uint16Array, w: number, h: number, colors: number, bits: number): Promise<ImageBitmap> {
  const out = new Uint8ClampedArray(w * h * 4);
  const shift = bits > 8 ? 8 : 0;
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const s = i * colors;
    const r = data[s] >> shift;
    out[i * 4] = r;
    out[i * 4 + 1] = colors > 1 ? data[s + 1] >> shift : r;
    out[i * 4 + 2] = colors > 2 ? data[s + 2] >> shift : r;
    out[i * 4 + 3] = 255;
  }
  return createImageBitmap(new ImageData(out, w, h));
}

export async function decodeRaw(bytes: ArrayBuffer, opts: { half: boolean }): Promise<Decoded> {
  const LibRaw = await loadLibRaw();
  const lr = new LibRaw();
  try {
    await lr.open(new Uint8Array(bytes.slice(0)), {
      useCameraWb: true,
      halfSize: opts.half,
      outputBps: 8,
      userQual: opts.half ? 0 : 3,
      outputColor: 1,
      noAutoBright: false,
      highlight: 0,
    });
    try {
      const img = await lr.imageData();
      if (img && img.width > 0 && img.height > 0) {
        const bmp = await rgbToBitmap(img.data, img.width, img.height, img.colors, img.bits);
        return { bitmap: bmp, width: img.width, height: img.height, method: "raw" };
      }
    } catch {
      /* fall back to the embedded preview below */
    }
    const th = await lr.thumbnailData();
    if (th && th.format === "jpeg" && th.data.length > 0) {
      const bmp = await createImageBitmap(new Blob([th.data as BlobPart], { type: "image/jpeg" }), { imageOrientation: "from-image" });
      return { bitmap: bmp, width: bmp.width, height: bmp.height, method: "raw-embedded-preview" };
    }
    throw new Error("This RAW format could not be decoded");
  } finally {
    lr.dispose();
  }
}

export async function decodeNative(blob: Blob): Promise<Decoded> {
  try {
    const bmp = await createImageBitmap(blob, { imageOrientation: "from-image", colorSpaceConversion: "default" });
    return { bitmap: bmp, width: bmp.width, height: bmp.height, method: "native" };
  } catch {
    // Fallback via <img> (some Safari versions / HEIC)
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
      await img.decode();
      const bmp = await createImageBitmap(img);
      return { bitmap: bmp, width: bmp.width, height: bmp.height, method: "native" };
    } catch {
      throw new Error("This browser cannot decode this image format");
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export async function decodeFile(blob: Blob, name: string, opts: { half?: boolean } = {}): Promise<Decoded> {
  if (isRawName(name)) return decodeRaw(await blob.arrayBuffer(), { half: opts.half ?? false });
  return decodeNative(blob);
}

/* ------------------------------------------------------------------------- */
/* Resizing helpers                                                           */
/* ------------------------------------------------------------------------- */

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function fitSize(w: number, h: number, max: number): [number, number] {
  const k = Math.min(1, max / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/** High-quality downscale (progressive halving) to an ImageBitmap. */
export async function downscale(src: ImageBitmap, max: number): Promise<ImageBitmap> {
  const [tw, th] = fitSize(src.width, src.height, max);
  if (tw === src.width && th === src.height) return createImageBitmap(src);
  let cur: CanvasImageSource = src;
  let cw = src.width;
  let ch = src.height;
  while (cw / 2 >= tw && ch / 2 >= th) {
    const nw = Math.round(cw / 2);
    const nh = Math.round(ch / 2);
    const c = makeCanvas(nw, nh);
    const ctx = c.getContext("2d") as Ctx2D;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cur, 0, 0, nw, nh);
    cur = c as CanvasImageSource;
    cw = nw;
    ch = nh;
  }
  const c = makeCanvas(tw, th);
  const ctx = c.getContext("2d") as Ctx2D;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(cur, 0, 0, tw, th);
  return createImageBitmap(c);
}

export function bitmapPixels(bmp: ImageBitmap, max: number): { data: Uint8ClampedArray; width: number; height: number } {
  const [w, h] = fitSize(bmp.width, bmp.height, max);
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d", { willReadFrequently: true }) as Ctx2D;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

export function guideFromBitmap(bmp: ImageBitmap): GuideImage {
  return bitmapPixels(bmp, 512);
}

export async function bitmapToBlob(bmp: ImageBitmap | { data: Uint8ClampedArray; width: number; height: number }, type = "image/jpeg", quality = 0.9): Promise<Blob> {
  const w = bmp.width;
  const h = bmp.height;
  const c = makeCanvas(w, h);
  const ctx = c.getContext("2d") as Ctx2D;
  if ("data" in bmp) ctx.putImageData(new ImageData(new Uint8ClampedArray(bmp.data), w, h), 0, 0);
  else ctx.drawImage(bmp, 0, 0);
  if ("convertToBlob" in c) return c.convertToBlob({ type, quality });
  return new Promise((res, rej) => (c as HTMLCanvasElement).toBlob(b => (b ? res(b) : rej(new Error("encode failed"))), type, quality));
}

export function pixelsToImageData(p: { data: Uint8ClampedArray; width: number; height: number }): ImageData {
  return new ImageData(new Uint8ClampedArray(p.data), p.width, p.height);
}

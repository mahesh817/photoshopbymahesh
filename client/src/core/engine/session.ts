/**
 * Engine session glue between stores, storage and the GPU renderer.
 *  - EditorSession: the interactive develop canvas (proxy first, full-res on idle,
 *    rAF-coalesced renders so stale frames are dropped, hi-res tiles at 1:1).
 *  - BatchEngine: a second WebGL context for thumbnails, batch sync, preset
 *    previews and tiled full-resolution export.
 */
import type { AiMaskKind, EditStack } from "@shared/editSchema";
import { croppedSize, geoParamsFromStack } from "../color/colorMath";
import { db, getOriginal, type PhotoRecord } from "../db/db";
import { bitmapToBlob, decodeFile, downscale, guideFromBitmap, bitmapPixels } from "../decode/decode";
import { cubeTo2DTexture } from "../presets/cube";
import { heuristicMask, refineMask, segmentMl, type MaskResult } from "../ai/ml";
import { effectiveStack, onStackCommitted, useDevelop } from "../store/develop";
import { useLibrary } from "../store/library";
import { Renderer, type DisplayState } from "./renderer";

/* ------------------------------------------------------------------------- */
/* Source loading                                                             */
/* ------------------------------------------------------------------------- */

export async function loadProxyBitmap(photo: PhotoRecord): Promise<ImageBitmap> {
  const rec = await db.proxies.get(photo.hash);
  if (rec) return createImageBitmap(rec.blob);
  const orig = await getOriginal(photo.hash);
  if (!orig) throw new Error("Original file is missing from local storage");
  const dec = await decodeFile(orig, photo.fileName, { half: true });
  const proxy = await downscale(dec.bitmap, 2048);
  dec.bitmap.close();
  await db.proxies.put({ key: photo.hash, blob: await bitmapToBlob(proxy, "image/jpeg", 0.94) });
  return proxy;
}

export async function loadFullBitmap(photo: PhotoRecord, maxTex: number): Promise<ImageBitmap> {
  const orig = await getOriginal(photo.hash);
  if (!orig) throw new Error("Original file is missing from local storage");
  const dec = await decodeFile(orig, photo.fileName, { half: false });
  if (dec.width !== photo.width || dec.height !== photo.height) {
    // correct dimensions estimated at import (RAW half-size decode)
    void useLibrary.getState().updatePhotos(
      useLibrary.getState().photos.filter(p => p.hash === photo.hash).map(p => p.id),
      { width: dec.width, height: dec.height }
    );
    photo = { ...photo, width: dec.width, height: dec.height };
  }
  if (Math.max(dec.width, dec.height) > maxTex) {
    const small = await downscale(dec.bitmap, maxTex);
    dec.bitmap.close();
    return small;
  }
  return dec.bitmap;
}

export async function ensureLut(r: Renderer, s: EditStack): Promise<void> {
  if (!s.lut) return;
  if (r.loadedLutId === s.lut.id) return;
  const rec = await db.luts.get(s.lut.id);
  if (!rec) return;
  const tex = cubeTo2DTexture(rec.lut);
  r.setLut(rec.id, { ...tex, size: rec.lut.size });
}

export function aiKindsIn(s: EditStack): AiMaskKind[] {
  const kinds = new Set<AiMaskKind>();
  for (const m of s.local) for (const c of m.components) if (c.type === "ai") kinds.add(c.kind);
  return [...kinds];
}

const maskJobs = new Map<string, Promise<MaskResult>>();

/** Compute (or load cached) AI mask for a photo. Source-space, ≤1024 px. */
export function computeAiMask(photo: PhotoRecord, kind: AiMaskKind, proxy?: ImageBitmap, force = false): Promise<MaskResult> {
  const key = `${photo.hash}:${kind}`;
  if (!force) {
    const running = maskJobs.get(key);
    if (running) return running;
  }
  const job = (async (): Promise<MaskResult> => {
    if (!force) {
      const cached = await db.masks.get(key);
      if (cached) return { alpha: cached.alpha, width: cached.width, height: cached.height, method: "ml" };
    }
    const bmp = proxy ?? (await loadProxyBitmap(photo));
    const small = bitmapPixels(bmp, 1024);
    let res = await segmentMl(bmp, kind, small.width, small.height);
    if (!res) {
      const tiny = bitmapPixels(bmp, 256);
      const h = heuristicMask(tiny, kind);
      const up = bitmapPixels(await createImageBitmap(new ImageData(expandAlpha(h.alpha), tiny.width, tiny.height)), 1024);
      const alpha = new Uint8Array(up.width * up.height);
      for (let i = 0; i < alpha.length; i++) alpha[i] = up.data[i * 4];
      res = { alpha: refineMask(alpha, up.width, up.height, 3), width: up.width, height: up.height, method: "heuristic" };
    }
    await db.masks.put({ key, width: res.width, height: res.height, alpha: res.alpha, at: Date.now() });
    return res;
  })();
  maskJobs.set(key, job);
  job.finally(() => maskJobs.delete(key)).catch(() => undefined);
  return job;
}

function expandAlpha(a: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(a.length * 4));
  for (let i = 0; i < a.length; i++) {
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = a[i];
    out[i * 4 + 3] = 255;
  }
  return out;
}

async function ensureAiMasks(r: Renderer, photo: PhotoRecord, s: EditStack, proxy?: ImageBitmap): Promise<boolean> {
  let changed = false;
  for (const kind of aiKindsIn(s)) {
    if (r.hasAiMask(kind)) continue;
    const m = await computeAiMask(photo, kind, proxy);
    r.setAiMask(kind, m.alpha, m.width, m.height);
    changed = true;
  }
  return changed;
}

/* ------------------------------------------------------------------------- */
/* Interactive session                                                        */
/* ------------------------------------------------------------------------- */

export interface ViewRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** canvas px per full-res image px */
  scale: number;
}

export function computeViewRect(cw: number, ch: number, imgW: number, imgH: number, view: { zoom: "fit" | "fill" | number; cx: number; cy: number }, pad = 16): ViewRect {
  let scale: number;
  if (view.zoom === "fit") scale = Math.min((cw - pad * 2) / imgW, (ch - pad * 2) / imgH);
  else if (view.zoom === "fill") scale = Math.max(cw / imgW, ch / imgH);
  else scale = view.zoom;
  const w = imgW * scale;
  const h = imgH * scale;
  let x: number;
  let y: number;
  if (view.zoom === "fit") {
    x = (cw - w) / 2;
    y = (ch - h) / 2;
  } else {
    x = cw / 2 - view.cx * w;
    y = ch / 2 - view.cy * h;
    if (w <= cw) x = (cw - w) / 2;
    else x = Math.min(0, Math.max(cw - w, x));
    if (h <= ch) y = (ch - h) / 2;
    else y = Math.min(0, Math.max(ch - h, y));
  }
  return { x, y, w, h, scale };
}

export class EditorSession {
  renderer: Renderer | null = null;
  canvas: HTMLCanvasElement | null = null;
  photo: PhotoRecord | null = null;
  proxy: ImageBitmap | null = null;
  private raf = 0;
  private hiTimer: ReturnType<typeof setTimeout> | null = null;
  private fullTimer: ReturnType<typeof setTimeout> | null = null;
  private histTimer: ReturnType<typeof setTimeout> | null = null;
  private loadToken = 0;
  private unsub: (() => void) | null = null;
  /** full-resolution cropped size of the current render */
  imgSize: [number, number] = [1, 1];
  lastView: ViewRect | null = null;
  error: string | null = null;

  attach(canvas: HTMLCanvasElement): void {
    if (this.canvas === canvas && this.renderer) return;
    this.detach();
    this.canvas = canvas;
    try {
      this.renderer = new Renderer(canvas);
    } catch (e) {
      this.error = e instanceof Error ? e.message : "WebGL2 is not available";
      throw e;
    }
    this.renderer.onContextLost = () => undefined;
    this.renderer.onContextRestored = () => {
      if (this.photo) void this.setPhoto(this.photo, true);
    };
    this.unsub = useDevelop.subscribe((s, prev) => {
      if (
        s.stack !== prev.stack ||
        s.ghost !== prev.ghost ||
        s.preview !== prev.preview ||
        s.view !== prev.view ||
        s.compare !== prev.compare ||
        s.splitPos !== prev.splitPos ||
        s.clipping !== prev.clipping ||
        s.tempClipping !== prev.tempClipping ||
        s.activeMaskId !== prev.activeMaskId ||
        s.showMaskOverlay !== prev.showMaskOverlay ||
        s.tool !== prev.tool ||
        s.displayColorSpace !== prev.displayColorSpace
      )
        this.requestRender();
    });
    if (this.photo) void this.setPhoto(this.photo, true);
  }

  detach(): void {
    this.unsub?.();
    this.unsub = null;
    cancelAnimationFrame(this.raf);
    this.renderer?.dispose();
    this.renderer = null;
    this.canvas = null;
  }

  async setPhoto(photo: PhotoRecord, force = false): Promise<void> {
    if (!force && this.photo?.id === photo.id && this.renderer?.hasSource) return;
    const token = ++this.loadToken;
    const sameSource = this.photo?.hash === photo.hash && this.renderer?.hasSource && !force;
    this.photo = photo;
    if (this.fullTimer) clearTimeout(this.fullTimer);
    const r = this.renderer;
    if (!r) return;
    useDevelop.getState().set("renderInfo", { ...useDevelop.getState().renderInfo, fullLoaded: false, source: "proxy" });
    if (!sameSource) {
      const bmp = await loadProxyBitmap(photo);
      if (token !== this.loadToken) return;
      this.proxy?.close();
      this.proxy = bmp;
      r.releaseFull();
      r.clearAiMasks();
      r.setProxy(bmp, bmp.width, bmp.height, photo.width, photo.height, guideFromBitmap(bmp));
    }
    this.requestRender();
    // full resolution on idle
    this.fullTimer = setTimeout(() => void this.loadFull(token), 900);
  }

  private async loadFull(token: number): Promise<void> {
    const r = this.renderer;
    const photo = this.photo;
    if (!r || !photo || token !== this.loadToken || r.hasFull) return;
    try {
      const full = await loadFullBitmap(photo, Math.min(r.caps.maxTextureSize, 16384));
      if (token !== this.loadToken || !this.renderer) {
        full.close();
        return;
      }
      r.setFull(full, full.width, full.height);
      full.close();
      useDevelop.getState().set("renderInfo", { ...useDevelop.getState().renderInfo, fullLoaded: true, source: "full" });
      this.requestRender();
    } catch (e) {
      console.warn("full-resolution load failed", e);
    }
  }

  requestRender(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.renderNow();
    });
  }

  private pendingAssets = false;
  private frameListeners = new Set<() => void>();

  /** called after every displayed frame (overlays re-project themselves) */
  onFrame(fn: () => void): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  private renderNow(): void {
    const r = this.renderer;
    const c = this.canvas;
    if (!r || !c || !r.hasSource || !this.photo) return;
    const st = useDevelop.getState();
    const stack = displayStack(st);
    // async assets (LUT, AI masks) → render now, re-render when ready
    if (!this.pendingAssets && ((stack.lut && r.loadedLutId !== stack.lut.id) || aiKindsIn(stack).some(k => !r.hasAiMask(k)))) {
      this.pendingAssets = true;
      const photo = this.photo;
      void Promise.all([ensureLut(r, stack), ensureAiMasks(r, photo, stack, this.proxy ?? undefined)])
        .catch(e => console.warn("asset load failed", e))
        .finally(() => {
          this.pendingAssets = false;
          this.requestRender();
        });
    }
    const t0 = performance.now();
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.max(1, Math.round(c.clientWidth * dpr));
    const ch = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== cw || c.height !== ch) {
      c.width = cw;
      c.height = ch;
    }
    r.setDisplayColorSpace(st.displayColorSpace);
    const out = r.render(stack, 2048, { colorSpace: st.displayColorSpace });
    const g = geoParamsFromStack(stack, this.photo.width, this.photo.height);
    const [iw, ih] = croppedSize(g, 1);
    this.imgSize = [iw, ih];
    const compare = st.compare;
    if (compare !== "off") r.renderBefore(stack);
    const maskOn = !!st.activeMaskId && st.showMaskOverlay && ["brush", "linear", "radial", "maskBrush", "colorSample", "none"].includes(st.tool);
    if (maskOn) r.renderMaskOverlay(stack, st.activeMaskId);
    const bg = canvasBackground();
    const base: Omit<DisplayState, "view"> = {
      canvasW: cw,
      canvasH: ch,
      split: -1,
      showBefore: compare === "before",
      clipping: st.clipping || st.tempClipping,
      maskOverlay: maskOn,
      maskColor: [0.95, 0.25, 0.35],
      background: bg,
    };
    if (compare === "side") {
      const half = Math.floor(cw / 2);
      const v = computeViewRect(half, ch, iw, ih, st.view, 12 * dpr);
      this.lastView = v;
      r.display({ ...base, view: v, showBefore: true, region: { x: 0, y: 0, w: half, h: ch } });
      r.display({ ...base, view: v, showBefore: false, region: { x: half, y: 0, w: cw - half, h: ch } });
    } else {
      const v = computeViewRect(cw, ch, iw, ih, st.view, 16 * dpr);
      this.lastView = v;
      r.display({ ...base, view: v, split: compare === "split" ? v.x + v.w * st.splitPos : -1 });
    }
    const ms = performance.now() - t0;
    st.set("renderInfo", { width: out.width, height: out.height, ms, fullLoaded: r.hasFull, source: r.hasFull ? "full" : "proxy" });
    this.scheduleHistogram();
    this.scheduleHiRes(stack, iw, ih);
    this.frameListeners.forEach(f => f());
  }

  private scheduleHistogram(): void {
    if (this.histTimer) return;
    this.histTimer = setTimeout(() => {
      this.histTimer = null;
      const h = this.renderer?.histogram();
      if (h) useDevelop.getState().set("histogram", h);
    }, 90);
  }

  private scheduleHiRes(stack: EditStack, iw: number, ih: number): void {
    if (this.hiTimer) clearTimeout(this.hiTimer);
    const r = this.renderer;
    const v = this.lastView;
    if (!r || !v || !r.hasFull || useDevelop.getState().compare === "side") return;
    const outW = r.outW;
    // only needed when the display shows more pixels than the proxy has
    if (v.w <= outW * 1.05) {
      r.clearHiRes();
      return;
    }
    this.hiTimer = setTimeout(() => {
      const c = this.canvas;
      if (!c || !this.renderer) return;
      const x0 = Math.max(0, -v.x / v.w);
      const y0 = Math.max(0, -v.y / v.h);
      const x1 = Math.min(1, (c.width - v.x) / v.w);
      const y1 = Math.min(1, (c.height - v.y) / v.h);
      const region: [number, number, number, number] = [x0, y0, x1 - x0, y1 - y0];
      const w = Math.min(4096, Math.round(region[2] * iw * Math.min(1, v.scale * 1.0001 > 1 ? 1 : v.scale) + 1));
      const h = Math.min(4096, Math.round(region[3] * ih * Math.min(1, v.scale > 1 ? 1 : v.scale) + 1));
      const pw = Math.max(1, Math.min(w, Math.round(region[2] * iw)));
      const ph = Math.max(1, Math.min(h, Math.round(region[3] * ih)));
      if (this.renderer.renderHiRes(stack, region, pw, ph)) this.requestRender2();
    }, 220);
  }

  /** redraw without scheduling new hi-res work */
  private requestRender2(): void {
    const r = this.renderer;
    const c = this.canvas;
    const v = this.lastView;
    if (!r || !c || !v) return;
    const st = useDevelop.getState();
    if (st.compare === "side") return;
    r.display({
      canvasW: c.width,
      canvasH: c.height,
      view: v,
      split: st.compare === "split" ? v.x + v.w * st.splitPos : -1,
      showBefore: st.compare === "before",
      clipping: st.clipping || st.tempClipping,
      maskOverlay: false,
      maskColor: [0.95, 0.25, 0.35],
      background: canvasBackground(),
    });
  }

  /** canvas css px → crop-space normalized coords */
  canvasToImage(clientX: number, clientY: number): [number, number] | null {
    const c = this.canvas;
    const v = this.lastView;
    if (!c || !v) return null;
    const rect = c.getBoundingClientRect();
    const dpr = c.width / Math.max(1, rect.width);
    let px = (clientX - rect.left) * dpr;
    const py = (clientY - rect.top) * dpr;
    if (useDevelop.getState().compare === "side") {
      const half = Math.floor(c.width / 2);
      if (px >= half) px -= half;
    }
    return [(px - v.x) / v.w, (py - v.y) / v.h];
  }

  /** crop-space normalized → canvas css px */
  imageToCanvas(qx: number, qy: number): [number, number] | null {
    const c = this.canvas;
    const v = this.lastView;
    if (!c || !v) return null;
    const rect = c.getBoundingClientRect();
    const dpr = c.width / Math.max(1, rect.width);
    let x = v.x + qx * v.w;
    if (useDevelop.getState().compare === "side") x += Math.floor(c.width / 2);
    return [x / dpr, (v.y + qy * v.h) / dpr];
  }

  async refreshAiMask(kind: AiMaskKind, opts: { force?: boolean } = {}): Promise<MaskResult | null> {
    if (!this.photo || !this.renderer) return null;
    const m = await computeAiMask(this.photo, kind, this.proxy ?? undefined, opts.force);
    this.renderer.setAiMask(kind, m.alpha, m.width, m.height);
    this.requestRender();
    return m;
  }

  /** current output pixels at ≤max px (AI stats, previews) */
  pixels(stack: EditStack, max: number): { data: Uint8ClampedArray; width: number; height: number } | null {
    return this.renderer?.renderToPixels(stack, max) ?? null;
  }
}

/** canvas surround colour matching the --canvas-bg token of the active theme */
export function canvasBackground(): [number, number, number] {
  const dark = document.documentElement.classList.contains("dark");
  return dark ? [0.075, 0.075, 0.075] : [0.74, 0.74, 0.74];
}

/**
 * Stack used for on-screen display. While the crop tool is active the image
 * is shown uncropped so the crop frame can be edited over the full frame.
 */
export function displayStack(st: Parameters<typeof effectiveStack>[0] & { tool: string }): EditStack {
  const s = effectiveStack(st);
  if (st.tool !== "crop") return s;
  return { ...s, geometry: { ...s.geometry, crop: { x: 0, y: 0, w: 1, h: 1 } } };
}

export const editorSession = new EditorSession();

/* ------------------------------------------------------------------------- */
/* Batch engine (offscreen)                                                    */
/* ------------------------------------------------------------------------- */

export class BatchEngine {
  private r: Renderer | null = null;
  private loadedHash: string | null = null;
  private loadedFull = false;
  private proxy: ImageBitmap | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  private get renderer(): Renderer {
    if (!this.r || this.r.isLost) {
      const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(16, 16) : document.createElement("canvas");
      this.r = new Renderer(canvas);
      this.loadedHash = null;
    }
    return this.r;
  }

  /** Serialize GPU jobs on this context. */
  run<T>(fn: (r: Renderer) => Promise<T>): Promise<T> {
    const job = this.queue.then(() => fn(this.renderer));
    this.queue = job.catch(() => undefined);
    return job;
  }

  private async load(r: Renderer, photo: PhotoRecord, full: boolean): Promise<void> {
    if (this.loadedHash !== photo.hash) {
      const bmp = await loadProxyBitmap(photo);
      this.proxy?.close();
      this.proxy = bmp;
      r.releaseFull();
      r.setProxy(bmp, bmp.width, bmp.height, photo.width, photo.height, guideFromBitmap(bmp));
      this.loadedHash = photo.hash;
      this.loadedFull = false;
      // AI masks are per-photo → drop by reloading on demand
      r.clearAiMasks();
      this.maskHash = photo.hash;
      this.maskKinds.clear();
    }
    if (full && !this.loadedFull) {
      const bmp = await loadFullBitmap(photo, Math.min(r.caps.maxTextureSize, 16384));
      r.setFull(bmp, bmp.width, bmp.height);
      bmp.close();
      this.loadedFull = true;
    }
  }

  private maskHash: string | null = null;
  private maskKinds = new Set<string>();

  private async assets(r: Renderer, photo: PhotoRecord, s: EditStack): Promise<void> {
    await ensureLut(r, s);
    for (const kind of aiKindsIn(s)) {
      if (this.maskHash === photo.hash && this.maskKinds.has(kind)) continue;
      const m = await computeAiMask(photo, kind, this.proxy ?? undefined);
      r.setAiMask(kind, m.alpha, m.width, m.height);
      this.maskKinds.add(kind);
    }
  }

  renderPreview(photo: PhotoRecord, s: EditStack, max: number): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
    return this.run(async r => {
      await this.load(r, photo, false);
      await this.assets(r, photo, s);
      const px = r.renderToPixels(s, max);
      if (!px) throw new Error("render failed");
      return px;
    });
  }

  renderExport(
    photo: PhotoRecord,
    s: EditStack,
    outW: number,
    outH: number,
    opts: { colorSpace: "srgb" | "display-p3"; outputSharpen: number; onProgress?: (p: number) => void; signal?: AbortSignal }
  ): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
    return this.run(async r => {
      await this.load(r, photo, true);
      await this.assets(r, photo, s);
      return r.renderFull(s, outW, outH, opts);
    });
  }

  /** full-resolution cropped size of a photo for a stack */
  static croppedFullSize(photo: PhotoRecord, s: EditStack): [number, number] {
    return croppedSize(geoParamsFromStack(s, photo.width, photo.height), 1);
  }
}

export const batchEngine = new BatchEngine();

/* ------------------------------------------------------------------------- */
/* Thumbnails follow committed edits                                          */
/* ------------------------------------------------------------------------- */

export async function regenerateThumb(photoId: string, stack: EditStack): Promise<void> {
  const photo = useLibrary.getState().byId.get(photoId);
  if (!photo) return;
  const px = await batchEngine.renderPreview(photo, stack, 480);
  const blob = await bitmapToBlob(px, "image/jpeg", 0.85);
  await db.thumbs.put({ key: photoId, blob });
  useLibrary.getState().bumpThumb(photoId);
}

let thumbHooked = false;
export function hookThumbnails(): void {
  if (thumbHooked) return;
  thumbHooked = true;
  onStackCommitted((id, stack) => {
    void regenerateThumb(id, stack).catch(e => console.warn("thumbnail failed", e));
    void useLibrary.getState().load();
  });
}

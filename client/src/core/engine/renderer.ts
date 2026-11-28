/**
 * LumaAI WebGL2 renderer. One instance owns one GL context.
 *
 * Passes: prep → blur(analysis) → main → local masks → detail → output →
 * display. Interactive renders work on a ≤2048 px proxy of the cropped image;
 * `renderRegion` renders any crop-space region at arbitrary resolution (used
 * for 1:1 zoom tiles and tiled full-resolution export) with blur textures
 * shared from the whole-image proxy so tiles match the preview seamlessly.
 */
import {
  defaultEditStack,
  type EditStack,
  type Mask,
  type MaskComponent,
} from "@shared/editSchema";
import {
  buildCurveLut,
  colorGradingUniforms,
  croppedSize,
  CURVE_LUT_SIZE,
  geoParamsFromStack,
  isToneCurveIdentity,
  wbMultipliers,
  type GeoParams,
} from "../color/colorMath";
import { maskSizeFor, rasterizeStrokes, type GuideImage } from "../masks/brush";
import {
  BLUR_FRAG,
  COPY_FRAG,
  DETAIL_FRAG,
  DISPLAY_FRAG,
  DOWN_FRAG,
  LOCAL_FRAG,
  MAIN_FRAG,
  OUTPUT_FRAG,
  PREP_FRAG,
  VERT,
} from "../shaders/sources";
import { createQuad, createTexture, Program, Target, TargetPool, type GL, type TexFormat } from "./gl";

export interface RendererCaps {
  floatTargets: boolean;
  maxTextureSize: number;
  p3Canvas: boolean;
}

export interface Histogram {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  l: Uint32Array;
  clipHigh: number;
  clipLow: number;
  total: number;
}

export interface DisplayState {
  canvasW: number;
  canvasH: number;
  /** image rect in canvas pixels */
  view: { x: number; y: number; w: number; h: number };
  split: number; // -1 = off
  showBefore: boolean;
  clipping: boolean;
  maskOverlay: boolean;
  maskColor: [number, number, number];
  background: [number, number, number];
  /** optional sub-rectangle of the canvas (top-left origin, canvas px) */
  region?: { x: number; y: number; w: number; h: number };
}

export interface RenderOptions {
  colorSpace?: "srgb" | "display-p3";
  /** extra output sharpening 0..1 (export) */
  outputSharpen?: number;
}

interface SourceTex {
  tex: WebGLTexture;
  width: number;
  height: number;
  /** pixel dimensions of the full-resolution original */
  fullW: number;
  fullH: number;
}

const BLUR_SIZE = 320;

export class Renderer {
  readonly gl: GL;
  caps: RendererCaps;
  private quad!: WebGLVertexArrayObject;
  private progs!: Record<
    "prep" | "down" | "blur" | "main" | "local" | "detail" | "output" | "display" | "copy",
    Program
  >;
  private pool!: TargetPool;
  private F16!: TexFormat;
  private U8!: TexFormat;
  private proxy: SourceTex | null = null;
  private full: SourceTex | null = null;
  private curveTex!: WebGLTexture;
  private curveKey = "";
  private curveOn = false;
  private lutTex: WebGLTexture | null = null;
  private lutSize = 0;
  private lutId: string | null = null;
  private dummyTex!: WebGLTexture;
  private maskTex = new Map<string, { tex: WebGLTexture; key: string }>();
  private aiMasks = new Map<string, WebGLTexture>();
  private blurKey = "";
  private beforeKey = "";
  private guide: GuideImage | null = null;
  /** last interactive output */
  outW = 0;
  outH = 0;
  private lastStack: EditStack | null = null;
  private hiRect: [number, number, number, number] = [0, 0, 0, 0];
  private lost = false;
  onContextLost?: () => void;
  onContextRestored?: () => void;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext("webgl2", {
      premultipliedAlpha: false,
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    }) as GL | null;
    if (!gl) throw new Error("WebGL2 is not available in this browser.");
    this.gl = gl;
    this.caps = { floatTargets: false, maxTextureSize: 4096, p3Canvas: false };
    this.init();
    if ("addEventListener" in canvas) {
      (canvas as HTMLCanvasElement).addEventListener("webglcontextlost", e => {
        e.preventDefault();
        this.lost = true;
        this.onContextLost?.();
      });
      (canvas as HTMLCanvasElement).addEventListener("webglcontextrestored", () => {
        this.lost = false;
        this.proxy = null;
        this.full = null;
        this.maskTex.clear();
        this.aiMasks.clear();
        this.lutId = null;
        this.init();
        this.onContextRestored?.();
      });
    }
  }

  get isLost(): boolean {
    return this.lost || this.gl.isContextLost();
  }

  private init(): void {
    const gl = this.gl;
    const cbf = gl.getExtension("EXT_color_buffer_float");
    gl.getExtension("OES_texture_float_linear");
    this.caps = {
      floatTargets: !!cbf,
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
      p3Canvas: "drawingBufferColorSpace" in gl,
    };
    this.F16 = cbf
      ? { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT }
      : { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    this.U8 = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    this.quad = createQuad(gl);
    this.pool = new TargetPool(gl);
    const mk = (frag: string, n: string) => new Program(gl, VERT, frag, n);
    this.progs = {
      prep: mk(PREP_FRAG, "prep"),
      down: mk(DOWN_FRAG, "down"),
      blur: mk(BLUR_FRAG, "blur"),
      main: mk(MAIN_FRAG, "main"),
      local: mk(LOCAL_FRAG, "local"),
      detail: mk(DETAIL_FRAG, "detail"),
      output: mk(OUTPUT_FRAG, "output"),
      display: mk(DISPLAY_FRAG, "display"),
      copy: mk(COPY_FRAG, "copy"),
    };
    this.curveTex = createTexture(gl);
    this.curveKey = "";
    this.dummyTex = createTexture(gl, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.blurKey = "";
    this.beforeKey = "";
  }

  /* ----------------------------------------------------------------------- */
  /* Sources                                                                 */
  /* ----------------------------------------------------------------------- */

  private upload(img: TexImageSource, w: number, h: number, fullW: number, fullH: number): SourceTex {
    const gl = this.gl;
    const tex = createTexture(gl, gl.LINEAR_MIPMAP_LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    return { tex, width: w, height: h, fullW, fullH };
  }

  /** Set the interactive proxy (≤2048 px) source. Resets caches. */
  setProxy(img: TexImageSource, w: number, h: number, fullW: number, fullH: number, guide?: GuideImage): void {
    if (this.proxy) this.gl.deleteTexture(this.proxy.tex);
    if (this.full) this.gl.deleteTexture(this.full.tex);
    this.full = null;
    this.proxy = this.upload(img, w, h, fullW, fullH);
    this.guide = guide ?? null;
    this.blurKey = "";
    this.beforeKey = "";
    this.hiRect = [0, 0, 0, 0];
    this.maskTex.forEach(m => this.gl.deleteTexture(m.tex));
    this.maskTex.clear();
    this.aiMasks.forEach(t => this.gl.deleteTexture(t));
    this.aiMasks.clear();
  }

  /** Attach the full-resolution source (for 1:1 zoom and export). */
  setFull(img: TexImageSource, w: number, h: number): void {
    if (this.full) this.gl.deleteTexture(this.full.tex);
    const fw = this.proxy?.fullW ?? w;
    const fh = this.proxy?.fullH ?? h;
    this.full = this.upload(img, w, h, fw, fh);
  }

  releaseFull(): void {
    if (this.full) this.gl.deleteTexture(this.full.tex);
    this.full = null;
  }

  get hasFull(): boolean {
    return !!this.full;
  }

  get hasSource(): boolean {
    return !!this.proxy;
  }

  get sourceSize(): [number, number] {
    return this.proxy ? [this.proxy.fullW, this.proxy.fullH] : [1, 1];
  }

  setAiMask(kind: string, alpha: Uint8Array, w: number, h: number): void {
    const gl = this.gl;
    let t = this.aiMasks.get(kind);
    if (!t) {
      t = createTexture(gl);
      this.aiMasks.set(kind, t);
    }
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, alpha);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  /** drop all AI mask textures (photo changed) */
  clearAiMasks(): void {
    this.aiMasks.forEach(t => this.gl.deleteTexture(t));
    this.aiMasks.clear();
  }

  hasAiMask(kind: string): boolean {
    return this.aiMasks.has(kind);
  }

  setLut(id: string | null, atlas?: { width: number; height: number; pixels: Uint8Array; size: number }): void {
    const gl = this.gl;
    if (!id || !atlas) {
      this.lutId = null;
      return;
    }
    if (!this.lutTex) this.lutTex = createTexture(gl);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, atlas.width, atlas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas.pixels);
    this.lutSize = atlas.size;
    this.lutId = id;
  }

  get loadedLutId(): string | null {
    return this.lutId;
  }

  /* ----------------------------------------------------------------------- */
  /* Pipeline                                                                */
  /* ----------------------------------------------------------------------- */

  private draw(): void {
    const gl = this.gl;
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private setGeo(p: Program, g: GeoParams, tile: [number, number, number, number]): void {
    p.f2("uOSize", g.ow, g.oh)
      .i1("uRot", g.rot)
      .f2("uFlip", g.flipH ? 1 : 0, g.flipV ? 1 : 0)
      .f4("uCrop", g.crop.x, g.crop.y, g.crop.w, g.crop.h)
      .f2("uCS", g.cos, g.sin)
      .f1("uScale", g.scale)
      .f3("uKeys", g.kv, g.kh, g.kd)
      .f4("uTile", tile[0], tile[1], tile[2], tile[3]);
  }

  private prepPass(s: EditStack, src: SourceTex, g: GeoParams, tile: [number, number, number, number], target: Target): void {
    const p = this.progs.prep.use();
    target.bind();
    this.setGeo(p, g, tile);
    // source texels per output pixel → mip level
    const outPxPerSrcPx = (target.width / (tile[2] * g.crop.w * (g.rot % 2 ? src.height : src.width))) * 1;
    const lod = Math.max(0, Math.log2(1 / Math.max(outPxPerSrcPx, 1e-6)) - 0.35);
    p.tex("uSrc", 0, src.tex).f2("uSrcSize", src.width, src.height).f1("uLod", lod);
    p.f2("uCA", (s.optics.chromaticAberration.redCyan / 100) * 0.004, (s.optics.chromaticAberration.blueYellow / 100) * 0.004);
    const n = Math.min(48, s.heal.length);
    const A = new Float32Array(48 * 4);
    const B = new Float32Array(48 * 4);
    for (let i = 0; i < n; i++) {
      const h = s.heal[i];
      A.set([h.x, h.y, h.radius, Math.max(0.01, h.feather / 100)], i * 4);
      B.set([h.sx, h.sy, h.opacity / 100, h.mode === "clone" ? 1 : 0], i * 4);
    }
    p.i1("uHealN", n).f4v("uHealA", A).f4v("uHealB", B);
    this.draw();
  }

  private prepKey(s: EditStack, src: SourceTex): string {
    return JSON.stringify([s.geometry, s.heal, s.optics.distortion, s.optics.chromaticAberration, src.width]);
  }

  /** Compute the whole-image analysis blurs from the proxy. */
  private ensureBlur(s: EditStack): void {
    if (!this.proxy) return;
    const key = this.prepKey(s, this.proxy);
    if (key === this.blurKey && this.pool.peek("blurA")) return;
    const g = geoParamsFromStack(s, this.proxy.fullW, this.proxy.fullH);
    const [cw, ch] = croppedSize(g, 1);
    const k = Math.min(1, 1024 / Math.max(cw, ch));
    const pw = Math.max(8, Math.round(cw * k));
    const ph = Math.max(8, Math.round(ch * k));
    const prep = this.pool.get("blurPrep", pw, ph, this.F16);
    this.prepPass(s, this.proxy, g, [0, 0, 1, 1], prep);
    const kb = BLUR_SIZE / Math.max(pw, ph);
    const bw = Math.max(4, Math.round(pw * kb));
    const bh = Math.max(4, Math.round(ph * kb));
    const down = this.pool.get("blurDown", bw, bh, this.F16);
    const p = this.progs.down.use();
    down.bind();
    p.tex("uTex", 0, prep.tex).f2("uTexel", 1 / pw, 1 / ph);
    this.draw();
    const tmp = this.pool.get("blurTmp", bw, bh, this.F16);
    const blurA = this.pool.get("blurA", bw, bh, this.F16);
    const blurB = this.pool.get("blurB", bw, bh, this.F16);
    const blur = (src: Target, dst: Target, sigma: number) => {
      const b = this.progs.blur.use();
      tmp.bind();
      b.tex("uTex", 0, src.tex).f2("uDir", 1 / bw, 0).f1("uSigma", sigma);
      this.draw();
      dst.bind();
      b.tex("uTex", 0, tmp.tex).f2("uDir", 0, 1 / bh).f1("uSigma", sigma);
      this.draw();
    };
    blur(down, blurA, BLUR_SIZE * 0.012);
    blur(down, blurB, BLUR_SIZE * 0.045);
    this.blurKey = key;
  }

  private updateCurve(s: EditStack): void {
    const key = JSON.stringify(s.toneCurve);
    if (key === this.curveKey) return;
    this.curveKey = key;
    this.curveOn = !isToneCurveIdentity(s.toneCurve);
    const gl = this.gl;
    const data = buildCurveLut(s.toneCurve, CURVE_LUT_SIZE);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, CURVE_LUT_SIZE, 1, 0, gl.RGBA, gl.FLOAT, data);
  }

  private mainPass(s: EditStack, work: Target, tile: [number, number, number, number], detailScale: number, dst: Target): void {
    const p = this.progs.main.use();
    dst.bind();
    const b = s.basic;
    const wb = wbMultipliers(b.temp, b.tint);
    p.tex("uWork", 0, work.tex).f2("uWorkTexel", 1 / work.width, 1 / work.height);
    p.tex("uBlurA", 1, this.pool.peek("blurA")?.tex ?? this.dummyTex);
    p.tex("uBlurB", 2, this.pool.peek("blurB")?.tex ?? this.dummyTex);
    p.f4("uTile", tile[0], tile[1], tile[2], tile[3]);
    p.tex("uCurve", 3, this.curveTex).f1("uCurveOn", this.curveOn ? 1 : 0);
    const lutOn = s.lut && this.lutId === s.lut.id && this.lutTex;
    p.tex("uLut", 4, lutOn ? this.lutTex : this.dummyTex)
      .f1("uLutSize", this.lutSize || 2)
      .f1("uLutAmount", lutOn && s.lut ? s.lut.amount / 100 : 0);
    p.f3("uWb", wb[0], wb[1], wb[2]).f1("uExposure", b.exposure);
    p.f4("uTone", b.highlights / 100, b.shadows / 100, b.whites / 100, b.blacks / 100);
    p.f1("uContrast", b.contrast / 100);
    p.f3("uLocal", b.texture / 100, b.clarity / 100, b.dehaze / 100);
    p.f1("uDetailScale", detailScale);
    p.f2("uVibSat", b.vibrance / 100, b.saturation / 100);
    const hslOn = [...s.hsl.hue, ...s.hsl.sat, ...s.hsl.lum].some(v => v !== 0);
    p.f1("uHslOn", hslOn ? 1 : 0)
      .f1v("uHslHue", s.hsl.hue.map(v => v / 100))
      .f1v("uHslSat", s.hsl.sat.map(v => v / 100))
      .f1v("uHslLum", s.hsl.lum.map(v => v / 100));
    const cg = colorGradingUniforms(s.colorGrading);
    p.f4("uCgSh", ...cg.shadows)
      .f4("uCgMid", ...cg.midtones)
      .f4("uCgHi", ...cg.highlights)
      .f4("uCgGlobal", ...cg.global)
      .f2("uCgBlend", cg.blending, cg.balance);
    this.draw();
  }

  private ensureMaskTextures(mask: Mask): (WebGLTexture | null)[] {
    const out: (WebGLTexture | null)[] = [];
    const gl = this.gl;
    const [sw, sh] = this.sourceSize;
    for (const c of mask.components) {
      if (c.type === "brush") {
        const key = JSON.stringify(c.strokes);
        let entry = this.maskTex.get(c.id);
        if (!entry || entry.key !== key) {
          const [mw, mh] = maskSizeFor(sw, sh, 1024);
          const alpha = rasterizeStrokes(c.strokes, mw, mh, this.guide ?? undefined);
          const tex = entry?.tex ?? createTexture(gl);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, mw, mh, 0, gl.RED, gl.UNSIGNED_BYTE, alpha);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
          entry = { tex, key };
          this.maskTex.set(c.id, entry);
        }
        out.push(entry.tex);
      } else if (c.type === "ai") {
        out.push(this.aiMasks.get(c.kind) ?? null);
      }
    }
    return out;
  }

  private localPass(
    mask: Mask,
    src: Target,
    dst: Target,
    g: GeoParams,
    tile: [number, number, number, number],
    detailScale: number,
    mode: 0 | 1
  ): void {
    const p = this.progs.local.use();
    dst.bind();
    this.setGeo(p, g, tile);
    p.tex("uImg", 0, src.tex).f2("uImgTexel", 1 / src.width, 1 / src.height);
    p.tex("uBlurA", 1, this.pool.peek("blurA")?.tex ?? this.dummyTex);
    const [sw, sh] = this.sourceSize;
    const md = Math.max(sw, sh);
    p.f2("uSrcAspect", sw / md, sh / md);
    const texes = this.ensureMaskTextures(mask);
    const comps = mask.components.slice(0, 8);
    const meta = new Int32Array(32);
    const A = new Float32Array(32);
    const B = new Float32Array(32);
    const C = new Float32Array(32);
    let texIdx = 0;
    let ti = 0;
    const units: (WebGLTexture | null)[] = [null, null, null, null];
    comps.forEach((c: MaskComponent, i) => {
      const op = c.op === "add" ? 0 : c.op === "subtract" ? 1 : 2;
      let type = 0;
      let tIndex = 0;
      switch (c.type) {
        case "brush":
        case "ai": {
          type = c.type === "brush" ? 0 : 5;
          const t = texes[ti++] ?? null;
          if (texIdx < 4) {
            units[texIdx] = t;
            tIndex = texIdx++;
          }
          if (!t) {
            // missing AI mask → contributes nothing
            type = 3;
            A.set([2, 2, 0.001, 0], i * 4);
          }
          break;
        }
        case "linear":
          type = 1;
          A.set([c.x0, c.y0, c.x1, c.y1], i * 4);
          break;
        case "radial": {
          type = 2;
          const a = (c.angle * Math.PI) / 180;
          A.set([c.cx, c.cy, c.rx, c.ry], i * 4);
          B.set([Math.cos(a), Math.sin(a), Math.max(0.001, c.feather / 100), 0], i * 4);
          break;
        }
        case "luminance":
          type = 3;
          A.set([c.min, c.max, c.feather, 0], i * 4);
          break;
        case "color": {
          type = 4;
          const toP = (v: number) => Math.pow(Math.max(v, 0), 1 / 2.2);
          const sm = c.samples.length ? c.samples : [[0.5, 0.5, 0.5] as [number, number, number]];
          const s0 = sm[0].map(toP);
          const s1 = (sm[1] ?? sm[0]).map(toP);
          const s2 = (sm[2] ?? sm[0]).map(toP);
          A.set([0.05 + (c.tolerance / 100) * 0.45, sm.length, s2[2], 0], i * 4);
          B.set([s0[0], s0[1], s0[2], s2[0]], i * 4);
          C.set([s1[0], s1[1], s1[2], s2[1]], i * 4);
          break;
        }
      }
      meta.set([type, op, c.invert ? 1 : 0, tIndex], i * 4);
    });
    p.i1("uCompN", comps.length).i4v("uCompMeta", meta).f4v("uCompA", A).f4v("uCompB", B).f4v("uCompC", C);
    p.tex("uMaskTex0", 2, units[0] ?? this.dummyTex)
      .tex("uMaskTex1", 3, units[1] ?? this.dummyTex)
      .tex("uMaskTex2", 4, units[2] ?? this.dummyTex)
      .tex("uMaskTex3", 5, units[3] ?? this.dummyTex);
    p.f1("uMaskInvert", mask.invert ? 1 : 0).f1("uMaskAmount", mask.amount / 100).i1("uMode", mode);
    const a = mask.adjust;
    const wb = wbMultipliers(a.temp, a.tint);
    p.f3("uLWb", wb[0], wb[1], wb[2]).f1("uLExposure", a.exposure).f1("uLContrast", a.contrast / 100);
    p.f4("uLTone", a.highlights / 100, a.shadows / 100, a.whites / 100, a.blacks / 100);
    p.f4("uLColor", a.saturation / 100, a.clarity / 100, a.dehaze / 100, a.hue / 180);
    p.f2("uLDetail", a.texture / 100, a.sharpness / 100);
    p.f1("uDetailScale", detailScale);
    this.draw();
  }

  private detailPass(s: EditStack, src: Target, dst: Target, detailScale: number, extraSharpen: number): void {
    const p = this.progs.detail.use();
    dst.bind();
    const d = s.detail;
    p.tex("uImg", 0, src.tex).f2("uTexel", 1 / src.width, 1 / src.height);
    p.f3("uNr", d.nr.luma / 100, d.nr.chroma / 100, d.nr.detail / 100);
    p.f4("uSharp", d.sharpen.amount / 100 + extraSharpen, d.sharpen.radius, d.sharpen.detail / 100, d.sharpen.masking / 100);
    p.f1("uDetailScale", detailScale);
    this.draw();
  }

  private outputPass(s: EditStack, src: Target, dst: Target, tile: [number, number, number, number], cropPx: [number, number], p3: boolean): void {
    const p = this.progs.output.use();
    dst.bind();
    const v = s.optics.vignette;
    const gr = s.optics.grain;
    p.tex("uImg", 0, src.tex).f4("uTile", tile[0], tile[1], tile[2], tile[3]).f2("uCropPx", cropPx[0], cropPx[1]);
    p.f4("uVig", v.amount / 100, v.midpoint / 100, v.roundness / 100, v.feather / 100).f1("uVigHi", v.highlights / 100);
    p.f3("uGrain", gr.amount / 100, gr.size / 100, gr.roughness / 100);
    p.i1("uP3", p3 ? 1 : 0);
    this.draw();
  }

  private needsDetail(s: EditStack, extra: number): boolean {
    return s.detail.sharpen.amount > 0 || s.detail.nr.luma > 0 || s.detail.nr.chroma > 0 || extra > 0;
  }

  /**
   * Render a crop-space region into `prefix` targets at w×h.
   * Returns the RGBA8 output target.
   */
  private renderRegionInternal(
    s: EditStack,
    src: SourceTex,
    tile: [number, number, number, number],
    w: number,
    h: number,
    prefix: string,
    opts: RenderOptions
  ): Target {
    const g = geoParamsFromStack(s, src.fullW, src.fullH);
    this.ensureBlur(s);
    this.updateCurve(s);
    const [cw, ch] = croppedSize(g, 1);
    const detailScale = Math.min(1, w / Math.max(1, cw * tile[2]));
    const work = this.pool.get(`${prefix}work`, w, h, this.F16);
    this.prepPass(s, src, g, tile, work);
    let a = this.pool.get(`${prefix}A`, w, h, this.F16);
    let b = this.pool.get(`${prefix}B`, w, h, this.F16);
    this.mainPass(s, work, tile, detailScale, a);
    for (const m of s.local) {
      if (!m.enabled || m.components.length === 0) continue;
      this.localPass(m, a, b, g, tile, detailScale, 0);
      [a, b] = [b, a];
    }
    const extra = opts.outputSharpen ?? 0;
    if (this.needsDetail(s, extra)) {
      this.detailPass(s, a, b, detailScale, extra);
      // eslint-disable-next-line no-useless-assignment -- ping-pong swap; b is intentionally dead after the last pass
      [a, b] = [b, a];
    }
    const out = this.pool.get(`${prefix}out`, w, h, this.U8);
    this.outputPass(s, a, out, tile, [cw, ch], opts.colorSpace === "display-p3");
    if (prefix === "") this.lastLinear = a;
    return out;
  }

  private lastLinear: Target | null = null;

  /** Interactive render of the whole cropped image at ≤ maxSize. */
  render(s: EditStack, maxSize = 2048, opts: RenderOptions = {}): { width: number; height: number } {
    if (!this.proxy || this.isLost) return { width: 0, height: 0 };
    const src = this.chooseSource(s, maxSize);
    const g = geoParamsFromStack(s, src.fullW, src.fullH);
    const [cw, ch] = croppedSize(g, 1);
    const k = Math.min(1, maxSize / Math.max(cw, ch));
    const w = Math.max(1, Math.round(cw * k));
    const h = Math.max(1, Math.round(ch * k));
    this.renderRegionInternal(s, src, [0, 0, 1, 1], w, h, "", opts);
    this.outW = w;
    this.outH = h;
    if (this.lastStack && JSON.stringify(this.lastStack) !== JSON.stringify(s)) this.hiRect = [0, 0, 0, 0];
    this.lastStack = s;
    return { width: w, height: h };
  }

  private chooseSource(s: EditStack, maxSize: number): SourceTex {
    const p = this.proxy as SourceTex;
    if (!this.full) return p;
    const g = geoParamsFromStack(s, p.fullW, p.fullH);
    const [cw, ch] = croppedSize(g, p.width / p.fullW);
    return Math.max(cw, ch) < maxSize * 0.9 ? this.full : p;
  }

  /** Render the "before" view (no adjustments, same geometry). */
  renderBefore(s: EditStack, maxSize = 2048): void {
    if (!this.proxy) return;
    const base = defaultEditStack();
    base.geometry = s.geometry;
    const key = JSON.stringify([s.geometry, maxSize, this.proxy.width]);
    if (key === this.beforeKey && this.pool.peek("beforeout")) return;
    const src = this.chooseSource(base, maxSize);
    const g = geoParamsFromStack(base, src.fullW, src.fullH);
    const [cw, ch] = croppedSize(g, 1);
    const k = Math.min(1, maxSize / Math.max(cw, ch));
    this.renderRegionInternal(base, src, [0, 0, 1, 1], Math.max(1, Math.round(cw * k)), Math.max(1, Math.round(ch * k)), "before", {});
    // restore blur cache for the real stack on next render
    this.blurKey = this.blurKey === this.prepKey(s, this.proxy) ? this.blurKey : "";
    this.beforeKey = key;
  }

  /** Render a crop-space region at native resolution for 1:1 zoom. */
  renderHiRes(s: EditStack, region: [number, number, number, number], w: number, h: number): boolean {
    if (!this.full || !this.proxy) return false;
    const W = Math.min(w, this.caps.maxTextureSize, 4096);
    const H = Math.min(h, this.caps.maxTextureSize, 4096);
    const out = this.renderRegionInternal(s, this.full, region, W, H, "hi", {});
    // copy to a stable texture
    const dst = this.pool.get("hiStable", W, H, this.U8);
    this.copy(out, dst);
    this.hiRect = region;
    return true;
  }

  clearHiRes(): void {
    this.hiRect = [0, 0, 0, 0];
  }

  private copy(src: Target, dst: Target): void {
    const p = this.progs.copy.use();
    dst.bind();
    p.tex("uTex", 0, src.tex);
    this.draw();
  }

  /** Render mask alpha for overlay display. */
  renderMaskOverlay(s: EditStack, maskId: string | null): void {
    const out = this.pool.peek("out");
    if (!out || !this.proxy) return;
    const target = this.pool.get("maskView", out.width, out.height, this.U8);
    const mask = s.local.find(m => m.id === maskId);
    if (!mask) {
      target.bind();
      this.gl.clearColor(0, 0, 0, 1);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      return;
    }
    const g = geoParamsFromStack(s, this.proxy.fullW, this.proxy.fullH);
    const linear = this.lastLinear ?? out;
    this.localPass({ ...mask, enabled: true, amount: 100 }, linear, target, g, [0, 0, 1, 1], 1, 1);
  }

  /** Draw to the canvas. */
  display(d: DisplayState): void {
    if (this.isLost) return;
    const gl = this.gl;
    const out = this.pool.peek("out");
    if (!out) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const rg = d.region ?? { x: 0, y: 0, w: d.canvasW, h: d.canvasH };
    gl.viewport(rg.x, d.canvasH - rg.y - rg.h, rg.w, rg.h);
    const p = this.progs.display.use();
    p.tex("uImg", 0, out.tex);
    p.tex("uBefore", 1, this.pool.peek("beforeout")?.tex ?? out.tex);
    const hi = this.pool.peek("hiStable");
    p.tex("uHiRes", 2, hi?.tex ?? this.dummyTex);
    p.tex("uMask", 3, this.pool.peek("maskView")?.tex ?? this.dummyTex);
    p.f2("uCanvas", rg.w, rg.h);
    p.f4("uView", d.view.x, d.view.y, d.view.w, d.view.h);
    p.f4("uHiRect", ...(hi ? this.hiRect : ([0, 0, 0, 0] as [number, number, number, number])));
    p.f1("uSplit", d.split);
    p.i1("uBeforeMode", d.showBefore ? 1 : 0);
    p.i1("uClip", d.clipping ? 1 : 0);
    p.i1("uMaskShow", d.maskOverlay ? 1 : 0);
    p.f3("uMaskColor", ...d.maskColor);
    p.f3("uBg", ...d.background);
    this.draw();
  }

  setDisplayColorSpace(cs: "srgb" | "display-p3"): void {
    const gl = this.gl as GL & { drawingBufferColorSpace?: string };
    if ("drawingBufferColorSpace" in gl) gl.drawingBufferColorSpace = cs;
  }

  /* ----------------------------------------------------------------------- */
  /* Readback                                                                */
  /* ----------------------------------------------------------------------- */

  private readTarget(t: Target): Uint8Array {
    const gl = this.gl;
    const buf = new Uint8Array(t.width * t.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readPixels(0, 0, t.width, t.height, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return buf;
  }

  /** Histogram of the current output (downsampled to ≤256 px). */
  histogram(): Histogram | null {
    const out = this.pool.peek("out");
    if (!out) return null;
    const k = Math.min(1, 256 / Math.max(out.width, out.height));
    const small = this.pool.get("hist", Math.max(1, Math.round(out.width * k)), Math.max(1, Math.round(out.height * k)), this.U8);
    this.copy(out, small);
    const px = this.readTarget(small);
    const r = new Uint32Array(256);
    const g = new Uint32Array(256);
    const b = new Uint32Array(256);
    const l = new Uint32Array(256);
    let hiC = 0;
    let loC = 0;
    for (let i = 0; i < px.length; i += 4) {
      const R = px[i];
      const G = px[i + 1];
      const B = px[i + 2];
      r[R]++;
      g[G]++;
      b[B]++;
      l[Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B)]++;
      if (R >= 254 || G >= 254 || B >= 254) hiC++;
      if (R <= 1 && G <= 1 && B <= 1) loC++;
    }
    const total = px.length / 4;
    return { r, g, b, l, clipHigh: hiC / total, clipLow: loC / total, total };
  }

  /** Read the current output into an ImageData-compatible buffer (≤maxSize). */
  readOutput(maxSize = 4096): { data: Uint8ClampedArray; width: number; height: number } | null {
    const out = this.pool.peek("out");
    if (!out) return null;
    let t = out;
    if (Math.max(out.width, out.height) > maxSize) {
      const k = maxSize / Math.max(out.width, out.height);
      t = this.pool.get("readSmall", Math.round(out.width * k), Math.round(out.height * k), this.U8);
      this.copy(out, t);
    }
    return { data: new Uint8ClampedArray(this.readTarget(t).buffer), width: t.width, height: t.height };
  }

  /** Render a stack to pixels at ≤maxSize (thumbnails, preset previews, AI previews). */
  renderToPixels(s: EditStack, maxSize: number, opts: RenderOptions = {}): { data: Uint8ClampedArray; width: number; height: number } | null {
    if (!this.proxy) return null;
    const g = geoParamsFromStack(s, this.proxy.fullW, this.proxy.fullH);
    const [cw, ch] = croppedSize(g, 1);
    const k = Math.min(1, maxSize / Math.max(cw, ch));
    const w = Math.max(1, Math.round(cw * k));
    const h = Math.max(1, Math.round(ch * k));
    const out = this.renderRegionInternal(s, this.proxy, [0, 0, 1, 1], w, h, "thumb", opts);
    return { data: new Uint8ClampedArray(this.readTarget(out).buffer), width: w, height: h };
  }

  /** Average linear RGB of the prep (pre-adjustment) image around crop-space point. */
  sampleSourceLinear(qx: number, qy: number): [number, number, number] | null {
    const work = this.pool.peek("work");
    if (!work || !this.caps.floatTargets) return this.sampleOutputLinear(qx, qy);
    return this.sampleFloat(work, qx, qy);
  }

  /** Linear RGB of the current (post-global) image at crop-space point. */
  sampleCurrentLinear(qx: number, qy: number): [number, number, number] | null {
    if (!this.lastLinear || !this.caps.floatTargets) return this.sampleOutputLinear(qx, qy);
    return this.sampleFloat(this.lastLinear, qx, qy);
  }

  private sampleFloat(t: Target, qx: number, qy: number): [number, number, number] {
    const gl = this.gl;
    const x = Math.min(t.width - 3, Math.max(0, Math.round(qx * t.width) - 2));
    const y = Math.min(t.height - 3, Math.max(0, Math.round(qy * t.height) - 2));
    const buf = new Float32Array(5 * 5 * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readPixels(x, y, 5, 5, gl.RGBA, gl.FLOAT, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < 25; i++) {
      r += buf[i * 4];
      g += buf[i * 4 + 1];
      b += buf[i * 4 + 2];
    }
    return [r / 25, g / 25, b / 25];
  }

  /** sRGB 0..255 of the output at crop-space point. */
  sampleOutput(qx: number, qy: number): [number, number, number] | null {
    const out = this.pool.peek("out");
    if (!out) return null;
    const gl = this.gl;
    const x = Math.min(out.width - 1, Math.max(0, Math.floor(qx * out.width)));
    const y = Math.min(out.height - 1, Math.max(0, Math.floor(qy * out.height)));
    const buf = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return [buf[0], buf[1], buf[2]];
  }

  private sampleOutputLinear(qx: number, qy: number): [number, number, number] | null {
    const s = this.sampleOutput(qx, qy);
    if (!s) return null;
    const lin = (v: number) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return [lin(s[0]), lin(s[1]), lin(s[2])];
  }

  /* ----------------------------------------------------------------------- */
  /* Full-resolution tiled render (export)                                   */
  /* ----------------------------------------------------------------------- */

  async renderFull(
    s: EditStack,
    outW: number,
    outH: number,
    opts: RenderOptions & { onProgress?: (p: number) => void; signal?: AbortSignal; tileSize?: number } = {}
  ): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
    const src = this.full ?? this.proxy;
    if (!src) throw new Error("No source loaded");
    const T = Math.min(opts.tileSize ?? 1536, this.caps.maxTextureSize - 64);
    const apron = 16;
    const data = new Uint8ClampedArray(outW * outH * 4);
    const nx = Math.ceil(outW / T);
    const ny = Math.ceil(outH / T);
    const gl = this.gl;
    let done = 0;
    for (let ty = 0; ty < ny; ty++) {
      for (let tx = 0; tx < nx; tx++) {
        if (opts.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
        if (this.isLost) throw new Error("GPU context lost during export");
        const x0 = tx * T;
        const y0 = ty * T;
        const tw = Math.min(T, outW - x0);
        const th = Math.min(T, outH - y0);
        const ax0 = Math.max(0, x0 - apron);
        const ay0 = Math.max(0, y0 - apron);
        const ax1 = Math.min(outW, x0 + tw + apron);
        const ay1 = Math.min(outH, y0 + th + apron);
        const aw = ax1 - ax0;
        const ah = ay1 - ay0;
        const region: [number, number, number, number] = [ax0 / outW, ay0 / outH, aw / outW, ah / outH];
        const out = this.renderRegionInternal(s, src, region, aw, ah, "tile", opts);
        const buf = new Uint8Array(aw * ah * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
        gl.readPixels(0, 0, aw, ah, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const ox = x0 - ax0;
        const oy = y0 - ay0;
        for (let row = 0; row < th; row++) {
          const srcOff = ((row + oy) * aw + ox) * 4;
          const dstOff = ((y0 + row) * outW + x0) * 4;
          data.set(buf.subarray(srcOff, srcOff + tw * 4), dstOff);
        }
        done++;
        opts.onProgress?.(done / (nx * ny));
        await new Promise(r => setTimeout(r, 0));
      }
    }
    ["tilework", "tileA", "tileB", "tileout"].forEach(n => this.pool.drop(n));
    return { data, width: outW, height: outH };
  }

  dispose(): void {
    this.pool.clear();
    Object.values(this.progs).forEach(p => p.dispose());
    if (this.proxy) this.gl.deleteTexture(this.proxy.tex);
    if (this.full) this.gl.deleteTexture(this.full.tex);
    this.maskTex.forEach(m => this.gl.deleteTexture(m.tex));
    this.aiMasks.forEach(t => this.gl.deleteTexture(t));
    const lose = this.gl.getExtension("WEBGL_lose_context");
    lose?.loseContext();
  }
}

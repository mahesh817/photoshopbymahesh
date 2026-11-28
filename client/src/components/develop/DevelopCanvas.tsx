/**
 * The develop viewport: owns the WebGL canvas (through `editorSession`) and
 * the base pointer interactions — zoom (wheel / pinch / click), pan, colour
 * readout, white-balance eyedropper, targeted adjustment (TAT) and colour
 * range sampling. Tool-specific overlays are stacked on top.
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from "react";
import { toast } from "sonner";
import { clamp, HSL_CHANNELS, type MaskComponent } from "@shared/editSchema";
import { hslWeights, rgbToHsv, solveWbFromSample, toPerceptual } from "@/core/color/colorMath";
import { editorSession, computeViewRect } from "@/core/engine/session";
import { useDevelop } from "@/core/store/develop";
import type { PhotoRecord } from "@/core/db/db";
import { uid } from "@/core/db/db";
import { cn } from "@/lib/utils";
import { CropOverlay } from "./overlays/CropOverlay";
import { MaskGizmos } from "./overlays/MaskGizmos";
import { BrushLayer } from "./overlays/BrushLayer";
import { HealLayer } from "./overlays/HealLayer";
import { SplitHandle } from "./overlays/SplitHandle";

type TatMode = "hue" | "sat" | "lum";
const readTat = (): TatMode => {
  const v = localStorage.getItem("luma.tatMode");
  return v === "hue" || v === "lum" ? v : "sat";
};

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 8;

export function DevelopCanvas({ photo }: { photo: PhotoRecord }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [glError, setGlError] = useState<string | null>(null);
  const tool = useDevelop(s => s.tool);
  const zoom = useDevelop(s => s.view.zoom);
  const compare = useDevelop(s => s.compare);
  const loading = useDevelop(s => s.loading);
  const tatMode = useRef<TatMode>(readTat());
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<
    | { kind: "pan"; x: number; y: number; cx: number; cy: number; moved: boolean }
    | { kind: "pinch"; dist: number; zoom: number }
    | { kind: "tat"; y: number; hue: number; start: number[] }
    | null
  >(null);
  const readoutRaf = useRef(0);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    try {
      editorSession.attach(c);
    } catch (e) {
      setGlError(e instanceof Error ? e.message : "WebGL2 unavailable");
    }
    return () => editorSession.detach();
  }, []);

  useEffect(() => {
    void editorSession.setPhoto(photo);
  }, [photo]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => editorSession.requestRender());
    ro.observe(el);
    const onTat = (e: Event) => {
      const d = (e as CustomEvent<TatMode>).detail;
      if (d === "hue" || d === "sat" || d === "lum") tatMode.current = d;
    };
    window.addEventListener("luma:tatmode", onTat);
    return () => {
      ro.disconnect();
      window.removeEventListener("luma:tatmode", onTat);
    };
  }, []);

  /** current scale (device px per image px) and canvas metrics */
  const metrics = () => {
    const c = canvasRef.current;
    const v = editorSession.lastView;
    if (!c || !v) return null;
    const rect = c.getBoundingClientRect();
    const dpr = c.width / Math.max(1, rect.width);
    const side = useDevelop.getState().compare === "side";
    const cw = side ? Math.floor(c.width / 2) : c.width;
    return { c, v, rect, dpr, cw, ch: c.height };
  };

  /** zoom to `z` keeping the client point under the cursor fixed */
  const zoomAt = (z: number, clientX: number, clientY: number) => {
    const m = metrics();
    if (!m) return;
    const q = editorSession.canvasToImage(clientX, clientY) ?? [0.5, 0.5];
    const [iw, ih] = editorSession.imgSize;
    const nz = clamp(z, MIN_ZOOM, MAX_ZOOM);
    let px = (clientX - m.rect.left) * m.dpr;
    if (useDevelop.getState().compare === "side" && px >= m.cw) px -= m.cw;
    const py = (clientY - m.rect.top) * m.dpr;
    const w = iw * nz;
    const h = ih * nz;
    const cx = clamp(q[0] + (m.cw / 2 - px) / w, 0, 1);
    const cy = clamp(q[1] + (m.ch / 2 - py) / h, 0, 1);
    useDevelop.getState().setView({ zoom: nz, cx, cy });
  };

  const currentScale = () => editorSession.lastView?.scale ?? 1;

  const fitScale = () => {
    const m = metrics();
    if (!m) return 1;
    const [iw, ih] = editorSession.imgSize;
    return computeViewRect(m.cw, m.ch, iw, ih, { zoom: "fit", cx: 0.5, cy: 0.5 }, 16 * m.dpr).scale;
  };

  const onWheel = (e: RWheelEvent<HTMLDivElement>) => {
    if (tool === "brush" || tool === "maskBrush") {
      if (e.altKey || e.ctrlKey) return;
    }
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018));
    const z = currentScale() * factor;
    if (z <= fitScale() * 1.001 && factor < 1) {
      useDevelop.getState().setView({ zoom: "fit" });
      return;
    }
    zoomAt(z, e.clientX, e.clientY);
  };

  const updateReadout = (clientX: number, clientY: number) => {
    if (readoutRaf.current) return;
    readoutRaf.current = requestAnimationFrame(() => {
      readoutRaf.current = 0;
      const q = editorSession.canvasToImage(clientX, clientY);
      const r = editorSession.renderer;
      if (!q || !r || q[0] < 0 || q[1] < 0 || q[0] > 1 || q[1] > 1) {
        useDevelop.getState().set("readout", null);
        return;
      }
      const s = r.sampleOutput(q[0], q[1]);
      useDevelop.getState().set("readout", s ? { r: s[0], g: s[1], b: s[2] } : null);
    });
  };

  const pointInImage = (clientX: number, clientY: number) => {
    const q = editorSession.canvasToImage(clientX, clientY);
    if (!q || q[0] < 0 || q[1] < 0 || q[0] > 1 || q[1] > 1) return null;
    return q;
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const st = useDevelop.getState();
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: currentScale() };
      return;
    }
    const q = pointInImage(e.clientX, e.clientY);
    if (st.tool === "wb" && q) {
      const s = editorSession.renderer?.sampleSourceLinear(q[0], q[1]);
      if (s) {
        const { temp, tint } = solveWbFromSample(s);
        st.update(x => {
          x.basic.temp = temp;
          x.basic.tint = tint;
        });
        st.commit("White balance (eyedropper)");
        st.setTool("wb");
        toast.success(`White balance set: temp ${temp > 0 ? "+" : ""}${temp}, tint ${tint > 0 ? "+" : ""}${tint}`);
      }
      return;
    }
    if (st.tool === "tat" && q) {
      const s = editorSession.renderer?.sampleCurrentLinear(q[0], q[1]);
      if (s) {
        const [h] = rgbToHsv(toPerceptual(s[0]), toPerceptual(s[1]), toPerceptual(s[2]));
        const arr = st.stack.hsl[tatMode.current === "hue" ? "hue" : tatMode.current === "sat" ? "sat" : "lum"];
        gesture.current = { kind: "tat", y: e.clientY, hue: h, start: [...arr] };
      }
      return;
    }
    if (st.tool === "colorSample" && q) {
      sampleColor(q);
      return;
    }
    gesture.current = { kind: "pan", x: e.clientX, y: e.clientY, cx: 0, cy: 0, moved: false };
    const v = st.view;
    if (v.zoom !== "fit") gesture.current.cx = v.cx;
    if (v.zoom !== "fit") gesture.current.cy = v.cy;
  };

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    updateReadout(e.clientX, e.clientY);
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const st = useDevelop.getState();
    if (g.kind === "pinch" && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt(g.zoom * (d / Math.max(1, g.dist)), (a.x + b.x) / 2, (a.y + b.y) / 2);
      return;
    }
    if (g.kind === "tat") {
      const delta = (g.y - e.clientY) * (e.shiftKey ? 0.15 : 0.6);
      const w = hslWeights(g.hue);
      const mx = Math.max(...w, 1e-6);
      const key = tatMode.current === "hue" ? "hue" : tatMode.current === "sat" ? "sat" : "lum";
      st.update(s => {
        for (let i = 0; i < HSL_CHANNELS.length; i++) s.hsl[key][i] = Math.round(clamp(g.start[i] + (delta * w[i]) / mx, -100, 100));
      });
      return;
    }
    if (g.kind === "pan") {
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) g.moved = true;
      const v = st.view;
      if (v.zoom === "fit" || !g.moved) return;
      const m = metrics();
      if (!m) return;
      st.setView({ cx: clamp(g.cx - (dx * m.dpr) / m.v.w, 0, 1), cy: clamp(g.cy - (dy * m.dpr) / m.v.h, 0, 1) });
    }
  };

  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    const st = useDevelop.getState();
    if (pointers.current.size > 0) return;
    gesture.current = null;
    if (!g) return;
    if (g.kind === "tat") {
      st.commit(`HSL ${tatMode.current} (targeted)`);
      return;
    }
    if (g.kind === "pan" && !g.moved && st.tool === "none" && e.pointerType !== "touch") {
      // click toggles fit ↔ 100% at the clicked point
      if (st.view.zoom === "fit") zoomAt(1, e.clientX, e.clientY);
      else st.setView({ zoom: "fit" });
    }
  };

  const onDoubleTap = (e: React.MouseEvent) => {
    // touch double-tap equivalent for zoom toggle
    if (useDevelop.getState().tool !== "none") return;
    e.preventDefault();
  };

  const cursor =
    tool === "wb" || tool === "colorSample"
      ? "crosshair"
      : tool === "tat"
        ? "ns-resize"
        : zoom === "fit"
          ? "zoom-in"
          : "grab";

  return (
    <div
      ref={wrapRef}
      className="relative h-full w-full overflow-hidden bg-canvas"
      data-testid="develop-canvas"
      style={{ cursor, touchAction: "none" }}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => useDevelop.getState().set("readout", null)}
      onDoubleClick={onDoubleTap}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-label="Photo preview" />
      {glError && (
        <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-sm text-muted-foreground">
          WebGL2 is required for the develop module and is not available in this browser ({glError}).
        </div>
      )}
      {loading && <div className="absolute left-3 top-3 animate-pulse rounded bg-panel/80 px-2 py-1 text-[11px]">Loading…</div>}
      {compare === "split" && <SplitHandle />}
      {compare === "side" && (
        <>
          <span className="pointer-events-none absolute left-3 top-3 rounded bg-black/50 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-white/80">Before</span>
          <span className="pointer-events-none absolute right-3 top-3 rounded bg-black/50 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-white/80">After</span>
        </>
      )}
      {compare === "before" && (
        <span className="pointer-events-none absolute left-3 top-3 rounded bg-black/50 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-white/80">Before</span>
      )}
      <div className={cn("pointer-events-none absolute inset-0")}>
        {tool === "crop" && <CropOverlay />}
        {(tool === "linear" || tool === "radial" || tool === "none" || tool === "colorSample") && <MaskGizmos />}
        {(tool === "brush" || tool === "maskBrush") && <BrushLayer />}
        {tool === "heal" && <HealLayer />}
      </div>
    </div>
  );
}

/** add a colour sample to the active mask's colour-range component (or create one) */
function sampleColor(q: [number, number]): void {
  const st = useDevelop.getState();
  const s = editorSession.renderer?.sampleCurrentLinear(q[0], q[1]);
  const maskId = st.activeMaskId;
  if (!s || !maskId) {
    toast.message("Select a mask first, then sample a colour.");
    return;
  }
  st.update(stack => {
    const m = stack.local.find(x => x.id === maskId);
    if (!m) return;
    let c = m.components.find((x): x is Extract<MaskComponent, { type: "color" }> => x.type === "color");
    if (!c) {
      c = { id: uid("c_"), type: "color", op: m.components.length ? "intersect" : "add", invert: false, samples: [], tolerance: 30 };
      m.components.push(c);
    }
    if (c.samples.length >= 3) c.samples.shift();
    c.samples.push([s[0], s[1], s[2]]);
  });
  st.commit("Mask: sample colour");
}

/**
 * Crop tool overlay. While active, the canvas shows the uncropped frame, so
 * crop-space coordinates of the display equal the crop rect's coordinates.
 * Drag inside to move, handles to resize (aspect-locked when set, Shift
 * toggles a temporary lock), drag outside to straighten. Enter / double-click
 * applies, Esc cancels.
 */
import { useEffect, useRef } from "react";
import { clamp, type EditStack } from "@shared/editSchema";
import { ASPECT_PRESETS, orientedSize } from "@/core/color/colorMath";
import { editorSession } from "@/core/engine/session";
import { useDevelop } from "@/core/store/develop";
import { qToCss, useFrameTick } from "./project";

type Rect = { x: number; y: number; w: number; h: number };
type Handle = "move" | "rotate" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

function aspectRatio(stack: EditStack): number {
  const p = editorSession.photo;
  const preset = ASPECT_PRESETS.find(a => a.id === stack.geometry.aspect);
  if (!p || !preset) return 0;
  if (preset.ratio === -1) return p.width / p.height;
  return preset.ratio;
}

function oriented(stack: EditStack): [number, number] {
  const p = editorSession.photo;
  if (!p) return [1, 1];
  return orientedSize(p.width, p.height, ((Math.round(stack.geometry.rotate90) % 4) + 4) % 4);
}

/** enforce aspect ratio (pixel ratio) on a rect anchored at a fixed point */
function constrain(r: Rect, ratio: number, ow: number, oh: number, anchor: [number, number], handle: Handle): Rect {
  let { w, h } = r;
  let x: number;
  let y: number;
  w = clamp(w, 0.02, 1);
  h = clamp(h, 0.02, 1);
  if (ratio > 0) {
    // ratio = (w*ow)/(h*oh)
    if (handle === "n" || handle === "s") w = (h * ratio * oh) / ow;
    else h = (w * ow) / (ratio * oh);
    if (w > 1) {
      w = 1;
      h = (w * ow) / (ratio * oh);
    }
    if (h > 1) {
      h = 1;
      w = (h * ratio * oh) / ow;
    }
  }
  // place relative to anchor
  const [ax, ay] = anchor;
  if (handle.includes("w")) x = ax - w;
  else if (handle.includes("e")) x = ax;
  else x = ax - w / 2;
  if (handle.includes("n")) y = ay - h;
  else if (handle.includes("s")) y = ay;
  else y = ay - h / 2;
  // keep inside, shrinking (with aspect) if needed
  if (x < 0 || y < 0 || x + w > 1 || y + h > 1) {
    const maxW = handle.includes("w") ? ax : handle.includes("e") ? 1 - ax : Math.min(ax, 1 - ax) * 2;
    const maxH = handle.includes("n") ? ay : handle.includes("s") ? 1 - ay : Math.min(ay, 1 - ay) * 2;
    const k = Math.min(1, maxW / w, maxH / h);
    if (k < 1) {
      w *= ratio > 0 ? k : Math.min(1, maxW / w);
      h *= ratio > 0 ? k : Math.min(1, maxH / h);
      return constrain({ x, y, w, h }, 0, ow, oh, anchor, handle);
    }
  }
  return { x: clamp(x, 0, 1 - w), y: clamp(y, 0, 1 - h), w, h };
}

export function CropOverlay() {
  useFrameTick();
  const crop = useDevelop(s => s.stack.geometry.crop);
  const guides = useDevelop(s => s.guides);
  const aspect = useDevelop(s => s.stack.geometry.aspect);
  const start = useRef<EditStack | null>(null);
  const drag = useRef<{ handle: Handle; q0: [number, number]; rect: Rect; angle: number; a0: number } | null>(null);

  // snapshot to support cancel
  useEffect(() => {
    start.current = useDevelop.getState().stack;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      const st = useDevelop.getState();
      if (e.key === "Enter") {
        e.preventDefault();
        st.setTool("none");
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (start.current) {
          const orig = start.current;
          st.update(s => {
            s.geometry = orig.geometry;
          });
          st.commit("Cancel crop");
        }
        st.set("tool", "none");
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // re-fit when the aspect preset changes
  useEffect(() => {
    const st = useDevelop.getState();
    const ratio = aspectRatio(st.stack);
    if (ratio <= 0) return;
    const [ow, oh] = oriented(st.stack);
    const c = st.stack.geometry.crop;
    const next = constrain(c, ratio, ow, oh, [c.x + c.w / 2, c.y + c.h / 2], "move");
    // grow to the largest fitting rect around the center when shrinking left space
    if (Math.abs(next.w - c.w) > 1e-4 || Math.abs(next.h - c.h) > 1e-4) {
      st.update(s => {
        s.geometry.crop = next;
      });
      st.commit(`Crop aspect ${aspect}`);
    }
  }, [aspect]);

  const tl = qToCss(crop.x, crop.y);
  const br = qToCss(crop.x + crop.w, crop.y + crop.h);
  const full0 = qToCss(0, 0);
  const full1 = qToCss(1, 1);
  if (!tl || !br || !full0 || !full1) return null;
  const [x0, y0] = tl;
  const [x1, y1] = br;
  const w = x1 - x0;
  const h = y1 - y0;

  const begin = (handle: Handle) => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const q = editorSession.canvasToImage(e.clientX, e.clientY);
    if (!q) return;
    const st = useDevelop.getState();
    const c = st.stack.geometry.crop;
    const cx = c.x + c.w / 2;
    const cy = c.y + c.h / 2;
    drag.current = { handle, q0: q, rect: { ...c }, angle: st.stack.geometry.angle, a0: Math.atan2(q[1] - cy, q[0] - cx) };
  };

  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const q = editorSession.canvasToImage(e.clientX, e.clientY);
    if (!q) return;
    const st = useDevelop.getState();
    const [ow, oh] = oriented(st.stack);
    let ratio = aspectRatio(st.stack);
    if (e.shiftKey && ratio === 0) ratio = (d.rect.w * ow) / (d.rect.h * oh);
    const r = d.rect;
    let next: Rect;
    if (d.handle === "rotate") {
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const a = Math.atan2(q[1] - cy, q[0] - cx);
      const deg = clamp(d.angle + ((a - d.a0) * 180) / Math.PI, -45, 45);
      st.update(s => {
        s.geometry.angle = Math.round(deg * 10) / 10;
      });
      return;
    }
    if (d.handle === "move") {
      next = { ...r, x: clamp(r.x + q[0] - d.q0[0], 0, 1 - r.w), y: clamp(r.y + q[1] - d.q0[1], 0, 1 - r.h) };
    } else {
      const hnd = d.handle;
      const ax = hnd.includes("w") ? r.x + r.w : hnd.includes("e") ? r.x : r.x + r.w / 2;
      const ay = hnd.includes("n") ? r.y + r.h : hnd.includes("s") ? r.y : r.y + r.h / 2;
      const qx = clamp(q[0], 0, 1);
      const qy = clamp(q[1], 0, 1);
      let nw = r.w;
      let nh = r.h;
      if (hnd.includes("w")) nw = ax - qx;
      if (hnd.includes("e")) nw = qx - ax;
      if (hnd.includes("n")) nh = ay - qy;
      if (hnd.includes("s")) nh = qy - ay;
      next = constrain({ x: 0, y: 0, w: Math.max(0.02, nw), h: Math.max(0.02, nh) }, ratio, ow, oh, [ax, ay], hnd);
    }
    st.update(s => {
      s.geometry.crop = next;
    });
  };

  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (d) useDevelop.getState().commit(d.handle === "rotate" ? "Straighten" : "Crop");
  };

  const guideLines: [number, number, number, number][] = [];
  if (guides === "thirds" || guides === "grid" || guides === "golden") {
    const fr = guides === "thirds" ? [1 / 3, 2 / 3] : guides === "golden" ? [0.382, 0.618] : [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875];
    for (const f of fr) {
      guideLines.push([x0 + w * f, y0, x0 + w * f, y1]);
      guideLines.push([x0, y0 + h * f, x1, y0 + h * f]);
    }
  } else if (guides === "diagonal") {
    guideLines.push([x0, y0, x1, y1], [x1, y0, x0, y1]);
    const m = Math.min(w, h);
    guideLines.push([x0, y0, x0 + m, y0 + m], [x1, y0, x1 - m, y0 + m], [x0, y1, x0 + m, y1 - m], [x1, y1, x1 - m, y1 - m]);
  }

  const hs: [Handle, number, number][] = [
    ["nw", x0, y0],
    ["n", x0 + w / 2, y0],
    ["ne", x1, y0],
    ["e", x1, y0 + h / 2],
    ["se", x1, y1],
    ["s", x0 + w / 2, y1],
    ["sw", x0, y1],
    ["w", x0, y0 + h / 2],
  ];
  const cursorFor: Record<string, string> = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };
  const [p0x, p0y] = full0;
  const [p1x, p1y] = full1;

  return (
    <svg className="pointer-events-auto absolute inset-0 h-full w-full touch-none" data-testid="crop-overlay" onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      {/* outside region: drag to rotate */}
      <rect x={0} y={0} width="100%" height="100%" fill="transparent" style={{ cursor: "alias" }} onPointerDown={begin("rotate")} />
      <path
        d={`M${p0x},${p0y}H${p1x}V${p1y}H${p0x}Z M${x0},${y0}V${y1}H${x1}V${y0}Z`}
        fill="rgba(0,0,0,0.55)"
        fillRule="evenodd"
        pointerEvents="none"
      />
      <rect
        x={x0}
        y={y0}
        width={Math.max(0, w)}
        height={Math.max(0, h)}
        fill="transparent"
        stroke="white"
        strokeWidth={1}
        style={{ cursor: "move" }}
        onPointerDown={begin("move")}
        onDoubleClick={() => useDevelop.getState().setTool("none")}
      />
      {guideLines.map(([a, b, c, d], i) => (
        <line key={i} x1={a} y1={b} x2={c} y2={d} stroke="white" strokeOpacity={0.45} strokeWidth={0.75} pointerEvents="none" />
      ))}
      {hs.map(([id, x, y]) => (
        <rect
          key={id}
          x={x - 6}
          y={y - 6}
          width={12}
          height={12}
          fill="white"
          stroke="black"
          strokeOpacity={0.5}
          style={{ cursor: cursorFor[id] }}
          onPointerDown={begin(id)}
          aria-label={`Crop handle ${id}`}
        />
      ))}
      <text x={x0 + 6} y={y1 - 8} fill="white" fontSize={11} fontFamily="IBM Plex Mono, monospace" pointerEvents="none">
        {Math.round(crop.w * oriented(useDevelop.getState().stack)[0])} × {Math.round(crop.h * oriented(useDevelop.getState().stack)[1])}
      </text>
    </svg>
  );
}

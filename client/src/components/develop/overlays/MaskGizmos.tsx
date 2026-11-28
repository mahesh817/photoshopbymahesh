/**
 * Linear / radial gradient gizmos. With the linear or radial tool active,
 * dragging on the image creates a component (new mask or added to the active
 * mask according to maskOp). Handles of the active mask's components can be
 * dragged in any tool mode. All geometry is in source-normalized space and
 * projected through the current crop/rotation/perspective transform.
 */
import { useRef } from "react";
import { clamp, type MaskComponent } from "@shared/editSchema";
import { editorSession } from "@/core/engine/session";
import { useDevelop } from "@/core/store/develop";
import { cssToSrc, srcToCss, useFrameTick } from "./project";
import { insertComponent } from "./maskOps";

type Linear = Extract<MaskComponent, { type: "linear" }>;
type Radial = Extract<MaskComponent, { type: "radial" }>;

function aspect(): [number, number] {
  const p = editorSession.photo;
  if (!p) return [1, 1];
  const md = Math.max(p.width, p.height);
  return [p.width / md, p.height / md];
}

/** point on the radial ellipse boundary at local coords (u, v) */
function radialPoint(c: Radial, u: number, v: number): [number, number] {
  const [ax, ay] = aspect();
  const a = (c.angle * Math.PI) / 180;
  const co = Math.cos(a);
  const si = Math.sin(a);
  return [c.cx + (co * u - si * v) / ax, c.cy + (si * u + co * v) / ay];
}

function pathFrom(points: ([number, number] | null)[], close = false): string {
  const ok = points.filter((p): p is [number, number] => !!p);
  if (ok.length < 2) return "";
  return "M" + ok.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("L") + (close ? "Z" : "");
}

type DragState =
  | { kind: "create-linear" | "create-radial"; maskId: string; compId: string; s0: [number, number] }
  | { kind: "lin-p0" | "lin-p1" | "lin-move"; compId: string; s0: [number, number]; orig: Linear }
  | { kind: "rad-center" | "rad-x" | "rad-y"; compId: string; s0: [number, number]; orig: Radial };

export function MaskGizmos() {
  useFrameTick();
  const tool = useDevelop(s => s.tool);
  const activeMaskId = useDevelop(s => s.activeMaskId);
  const mask = useDevelop(s => s.stack.local.find(m => m.id === s.activeMaskId) ?? null);
  const drag = useRef<DragState | null>(null);
  const rootRef = useRef<SVGSVGElement>(null);
  const creating = tool === "linear" || tool === "radial";

  const findComp = (id: string) => {
    for (const m of useDevelop.getState().stack.local) for (const c of m.components) if (c.id === id) return { m, c };
    return null;
  };

  const onDown = (e: React.PointerEvent) => {
    if (!creating) return;
    e.stopPropagation();
    const s = cssToSrc(e.clientX, e.clientY);
    if (!s) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const st = useDevelop.getState();
    let ids: [string, string] = ["", ""];
    st.update(stack => {
      ids =
        tool === "linear"
          ? insertComponent(stack, { type: "linear", invert: false, x0: s[0], y0: s[1], x1: s[0], y1: s[1] + 0.001 })
          : insertComponent(stack, { type: "radial", invert: false, cx: s[0], cy: s[1], rx: 0.01, ry: 0.01, angle: 0, feather: 50 });
    });
    st.setActiveMask(ids[0]);
    drag.current = { kind: tool === "linear" ? "create-linear" : "create-radial", maskId: ids[0], compId: ids[1], s0: s };
  };

  const startHandle = (d: DragState) => (e: React.PointerEvent) => {
    e.stopPropagation();
    (rootRef.current ?? (e.currentTarget as Element)).setPointerCapture(e.pointerId);
    drag.current = d;
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const s = cssToSrc(e.clientX, e.clientY);
    if (!s) return;
    const [ax, ay] = aspect();
    const st = useDevelop.getState();
    st.update(stack => {
      let comp: MaskComponent | undefined;
      for (const m of stack.local) for (const c of m.components) if (c.id === d.compId) comp = c;
      if (!comp) return;
      if (comp.type === "linear") {
        if (d.kind === "create-linear" || d.kind === "lin-p1") {
          comp.x1 = s[0];
          comp.y1 = s[1];
        } else if (d.kind === "lin-p0") {
          comp.x0 = s[0];
          comp.y0 = s[1];
        } else if (d.kind === "lin-move") {
          const dx = s[0] - d.s0[0];
          const dy = s[1] - d.s0[1];
          comp.x0 = d.orig.x0 + dx;
          comp.y0 = d.orig.y0 + dy;
          comp.x1 = d.orig.x1 + dx;
          comp.y1 = d.orig.y1 + dy;
        }
        comp.x0 = clamp(comp.x0, -1, 2);
        comp.x1 = clamp(comp.x1, -1, 2);
        comp.y0 = clamp(comp.y0, -1, 2);
        comp.y1 = clamp(comp.y1, -1, 2);
      } else if (comp.type === "radial") {
        const dx = (s[0] - comp.cx) * ax;
        const dy = (s[1] - comp.cy) * ay;
        if (d.kind === "create-radial") {
          const sx = (s[0] - d.s0[0]) * ax;
          const sy = (s[1] - d.s0[1]) * ay;
          comp.rx = clamp(Math.abs(sx), 0.005, 2);
          comp.ry = clamp(e.shiftKey ? Math.abs(sx) : Math.abs(sy), 0.005, 2);
        } else if (d.kind === "rad-center") {
          comp.cx = clamp(d.orig.cx + s[0] - d.s0[0], -1, 2);
          comp.cy = clamp(d.orig.cy + s[1] - d.s0[1], -1, 2);
        } else if (d.kind === "rad-x") {
          comp.rx = clamp(Math.hypot(dx, dy), 0.005, 2);
          comp.angle = clamp((Math.atan2(dy, dx) * 180) / Math.PI, -180, 180);
        } else if (d.kind === "rad-y") {
          const a = (comp.angle * Math.PI) / 180;
          comp.ry = clamp(Math.abs(-Math.sin(a) * dx + Math.cos(a) * dy), 0.005, 2);
        }
      }
    });
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const st = useDevelop.getState();
    if (d.kind === "create-linear" || d.kind === "create-radial") {
      const f = findComp(d.compId);
      // a click without drag creates a sensible default size
      if (f && f.c.type === "radial" && f.c.rx <= 0.012) {
        st.update(stack => {
          for (const m of stack.local) for (const c of m.components) if (c.id === d.compId && c.type === "radial") {
            c.rx = 0.2;
            c.ry = 0.2;
          }
        });
      }
      if (f && f.c.type === "linear" && Math.hypot(f.c.x1 - f.c.x0, f.c.y1 - f.c.y0) < 0.01) {
        st.update(stack => {
          for (const m of stack.local) for (const c of m.components) if (c.id === d.compId && c.type === "linear") c.y1 = c.y0 + 0.25;
        });
      }
      st.commit(d.kind === "create-linear" ? "Add linear gradient" : "Add radial gradient");
    } else st.commit("Edit gradient");
  };

  const comps = mask && mask.enabled ? mask.components : [];
  const lin = comps.filter((c): c is Linear => c.type === "linear");
  const rad = comps.filter((c): c is Radial => c.type === "radial");
  void activeMaskId;

  return (
    <svg
      ref={rootRef}
      className="absolute inset-0 h-full w-full touch-none"
      style={{ pointerEvents: creating ? "auto" : "none", cursor: creating ? "crosshair" : undefined }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      data-testid="mask-gizmos"
    >
      {lin.map(c => {
        const [ax, ay] = aspect();
        const dx = (c.x1 - c.x0) * ax;
        const dy = (c.y1 - c.y0) * ay;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const line = (fx: number, fy: number) => {
          const pts: ([number, number] | null)[] = [];
          for (let t = -3; t <= 3; t += 0.25) pts.push(srcToCss(fx + (nx * t) / ax, fy + (ny * t) / ay));
          return pathFrom(pts);
        };
        const p0 = srcToCss(c.x0, c.y0);
        const p1 = srcToCss(c.x1, c.y1);
        const mid = srcToCss((c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2);
        return (
          <g key={c.id}>
            <path d={line(c.x0, c.y0)} stroke="white" strokeWidth={1.2} fill="none" pointerEvents="none" />
            <path d={line((c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2)} stroke="white" strokeDasharray="4 4" strokeWidth={1} fill="none" pointerEvents="none" />
            <path d={line(c.x1, c.y1)} stroke="white" strokeOpacity={0.6} strokeWidth={1} fill="none" pointerEvents="none" />
            {p0 && <Pin x={p0[0]} y={p0[1]} label="Gradient start" onDown={startHandle({ kind: "lin-p0", compId: c.id, s0: [c.x0, c.y0], orig: c })} />}
            {p1 && <Pin x={p1[0]} y={p1[1]} label="Gradient end" onDown={startHandle({ kind: "lin-p1", compId: c.id, s0: [c.x1, c.y1], orig: c })} />}
            {mid && (
              <Pin
                x={mid[0]}
                y={mid[1]}
                big
                label="Move gradient"
                onDown={e => {
                  const s = cssToSrc(e.clientX, e.clientY);
                  if (s) startHandle({ kind: "lin-move", compId: c.id, s0: s, orig: { ...c } })(e);
                }}
              />
            )}
          </g>
        );
      })}
      {rad.map(c => {
        const outline: ([number, number] | null)[] = [];
        const inner: ([number, number] | null)[] = [];
        const fe = 1 - c.feather / 100;
        for (let i = 0; i <= 64; i++) {
          const t = (i / 64) * Math.PI * 2;
          const [sx, sy] = radialPoint(c, Math.cos(t) * c.rx, Math.sin(t) * c.ry);
          outline.push(srcToCss(sx, sy));
          const [ix, iy] = radialPoint(c, Math.cos(t) * c.rx * fe, Math.sin(t) * c.ry * fe);
          inner.push(srcToCss(ix, iy));
        }
        const center = srcToCss(c.cx, c.cy);
        const hx = srcToCss(...radialPoint(c, c.rx, 0));
        const hy = srcToCss(...radialPoint(c, 0, c.ry));
        return (
          <g key={c.id}>
            <path d={pathFrom(outline, true)} stroke="white" strokeWidth={1.2} fill="none" pointerEvents="none" />
            {c.feather > 1 && <path d={pathFrom(inner, true)} stroke="white" strokeOpacity={0.5} strokeDasharray="3 4" fill="none" pointerEvents="none" />}
            {center && (
              <Pin
                x={center[0]}
                y={center[1]}
                big
                label="Move radial"
                onDown={e => {
                  const s = cssToSrc(e.clientX, e.clientY);
                  if (s) startHandle({ kind: "rad-center", compId: c.id, s0: s, orig: { ...c } })(e);
                }}
              />
            )}
            {hx && <Pin x={hx[0]} y={hx[1]} label="Radial width / rotation" onDown={startHandle({ kind: "rad-x", compId: c.id, s0: [c.cx, c.cy], orig: c })} />}
            {hy && <Pin x={hy[0]} y={hy[1]} label="Radial height" onDown={startHandle({ kind: "rad-y", compId: c.id, s0: [c.cx, c.cy], orig: c })} />}
          </g>
        );
      })}
    </svg>
  );
}

function Pin({ x, y, big, label, onDown }: { x: number; y: number; big?: boolean; label: string; onDown: (e: React.PointerEvent) => void }) {
  return (
    <circle
      cx={x}
      cy={y}
      r={big ? 7 : 5}
      fill={big ? "var(--luma-amber)" : "white"}
      stroke="black"
      strokeOpacity={0.6}
      style={{ pointerEvents: "auto", cursor: "grab" }}
      onPointerDown={onDown}
      aria-label={label}
    >
      <title>{label}</title>
    </circle>
  );
}


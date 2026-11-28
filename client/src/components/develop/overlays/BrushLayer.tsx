/**
 * Brush painting overlay. Paints strokes (source-normalized points with
 * pressure) into the active mask's brush component, creating a brush mask
 * when needed. Alt (or the Erase setting) paints an erasing stroke.
 * Brush size: [ and ] keys or Alt+wheel; feather: Shift+[ / Shift+].
 */
import { useEffect, useRef, useState } from "react";
import { clamp, type MaskComponent } from "@shared/editSchema";
import { useDevelop } from "@/core/store/develop";
import { cssToSrc, srcLongEdgeCss, toLocal, useFrameTick } from "./project";
import { insertComponent } from "./maskOps";

type Brush = Extract<MaskComponent, { type: "brush" }>;

export function BrushLayer() {
  useFrameTick();
  const brush = useDevelop(s => s.brush);
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const [alt, setAlt] = useState(false);
  const painting = useRef<{ compId: string; raf: number; pending: [number, number, number][] } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      setAlt(e.altKey);
      const t = e.target as HTMLElement | null;
      if (e.type !== "keydown" || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA"))) return;
      const st = useDevelop.getState();
      const b = st.brush;
      if (e.key === "[" || e.key === "]" || e.key === "{" || e.key === "}") {
        e.preventDefault();
        const up = e.key === "]" || e.key === "}";
        if (e.shiftKey) st.set("brush", { ...b, feather: clamp(b.feather + (up ? 10 : -10), 0, 100) });
        else st.set("brush", { ...b, size: clamp(b.size * (up ? 1.15 : 1 / 1.15), 0.002, 0.5) });
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, []);

  const flush = () => {
    const p = painting.current;
    if (!p) return;
    p.raf = 0;
    if (!p.pending.length) return;
    const pts = p.pending.splice(0);
    useDevelop.getState().update(stack => {
      for (const m of stack.local)
        for (const c of m.components)
          if (c.id === p.compId && c.type === "brush") {
            const stroke = c.strokes[c.strokes.length - 1];
            if (stroke && stroke.points.length + pts.length <= 5000) stroke.points.push(...pts);
          }
    });
  };

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = cssToSrc(e.clientX, e.clientY);
    if (!s) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const st = useDevelop.getState();
    const b = st.brush;
    const pressure = e.pointerType === "pen" ? clamp(e.pressure || 0.5, 0.05, 1) : 1;
    const stroke = { points: [[s[0], s[1], pressure] as [number, number, number]], size: b.size, feather: b.feather, flow: b.flow, erase: b.erase || e.altKey, autoMask: b.autoMask };
    let compId = "";
    st.update(stack => {
      // continue painting into the active mask's brush component when present
      const active = st.activeMaskId ? stack.local.find(m => m.id === st.activeMaskId) : undefined;
      const existing = active?.components.find((c): c is Brush => c.type === "brush");
      if (existing && (st.maskOp === "new" || st.maskOp === "add" || stroke.erase)) {
        if (existing.strokes.length >= 500) existing.strokes.shift();
        existing.strokes.push(stroke);
        compId = existing.id;
        return;
      }
      if (stroke.erase && !existing) return;
      const [maskId, cid] = insertComponent(stack, { type: "brush", invert: false, strokes: [stroke] }, "Brush");
      compId = cid;
      if (maskId !== st.activeMaskId) queueMicrotask(() => useDevelop.getState().setActiveMask(maskId));
    });
    if (compId) painting.current = { compId, raf: 0, pending: [] };
  };

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const el = svgRef.current;
    if (el) setCursor(toLocal(el, e.clientX, e.clientY));
    const p = painting.current;
    if (!p) return;
    const s = cssToSrc(e.clientX, e.clientY);
    if (!s) return;
    const pressure = e.pointerType === "pen" ? clamp(e.pressure || 0.5, 0.05, 1) : 1;
    p.pending.push([s[0], s[1], pressure]);
    if (!p.raf) p.raf = requestAnimationFrame(flush);
  };

  const onUp = () => {
    const p = painting.current;
    if (!p) return;
    if (p.raf) cancelAnimationFrame(p.raf);
    flush();
    painting.current = null;
    useDevelop.getState().commit(alt || brush.erase ? "Brush erase" : "Brush stroke");
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!e.altKey) return;
    e.stopPropagation();
    const st = useDevelop.getState();
    st.set("brush", { ...st.brush, size: clamp(st.brush.size * Math.exp(-e.deltaY * 0.002), 0.002, 0.5) });
  };

  const r = (brush.size * srcLongEdgeCss()) / 2;
  const inner = r * (1 - brush.feather / 100);
  const erase = alt || brush.erase;
  return (
    <svg
      ref={svgRef}
      className="pointer-events-auto absolute inset-0 h-full w-full touch-none"
      style={{ cursor: "none" }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => setCursor(null)}
      onWheel={onWheel}
      data-testid="brush-layer"
    >
      {cursor && (
        <g pointerEvents="none">
          <circle cx={cursor[0]} cy={cursor[1]} r={Math.max(2, r)} fill="none" stroke="white" strokeWidth={1.2} />
          <circle cx={cursor[0]} cy={cursor[1]} r={Math.max(2, r)} fill="none" stroke="black" strokeOpacity={0.4} strokeWidth={0.6} strokeDasharray="2 3" />
          {brush.feather > 2 && <circle cx={cursor[0]} cy={cursor[1]} r={Math.max(1, inner)} fill="none" stroke="white" strokeOpacity={0.5} strokeWidth={0.8} />}
          <text x={cursor[0]} y={cursor[1] + 4} textAnchor="middle" fill="white" fontSize={12}>
            {erase ? "−" : "+"}
          </text>
        </g>
      )}
    </svg>
  );
}

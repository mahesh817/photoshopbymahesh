/**
 * Healing / clone overlay. Click to add a spot (source auto-suggested),
 * drag the destination or source circles to adjust, Delete removes the
 * selected spot. Radii are normalized to the source long edge.
 */
import { useEffect, useRef, useState } from "react";
import { clamp } from "@shared/editSchema";
import { uid } from "@/core/db/db";
import { editorSession } from "@/core/engine/session";
import { smallImageFrom, suggestHealSource } from "@/core/masks/healSuggest";
import { useDevelop } from "@/core/store/develop";
import { cssToSrc, srcLongEdgeCss, srcToCss, toLocal, useFrameTick } from "./project";

export function suggestFor(x: number, y: number, radius: number): [number, number] {
  const p = editorSession.photo;
  const bmp = editorSession.proxy;
  if (!p || !bmp) return [clamp(x + radius * 3, 0, 1), y];
  const img = smallImageFrom(bmp, p.hash);
  if (!img) return [clamp(x + radius * 3, 0, 1), y];
  return suggestHealSource(img, x, y, radius);
}

export function HealLayer() {
  useFrameTick();
  const spots = useDevelop(s => s.stack.heal);
  const selected = useDevelop(s => s.healSelected);
  const settings = useDevelop(s => s.healSettings);
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; part: "dst" | "src"; s0: [number, number]; o: [number, number] } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      const st = useDevelop.getState();
      if ((e.key === "Delete" || e.key === "Backspace") && st.healSelected) {
        e.preventDefault();
        const id = st.healSelected;
        st.update(s => {
          s.heal = s.heal.filter(h => h.id !== id);
        });
        st.commit("Remove heal spot");
        st.set("healSelected", null);
      }
      if (e.key === "[" || e.key === "]") {
        const hs = st.healSettings;
        st.set("healSettings", { ...hs, size: clamp(hs.size * (e.key === "]" ? 1.15 : 1 / 1.15), 0.002, 0.2) });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = cssToSrc(e.clientX, e.clientY);
    if (!s || s[0] < 0 || s[1] < 0 || s[0] > 1 || s[1] > 1) return;
    const st = useDevelop.getState();
    if (st.stack.heal.length >= 48) return;
    const hs = st.healSettings;
    const [sx, sy] = suggestFor(s[0], s[1], hs.size);
    const id = uid("h_");
    st.update(stack => {
      stack.heal.push({ id, mode: hs.mode, x: s[0], y: s[1], sx, sy, radius: hs.size, feather: hs.feather, opacity: hs.opacity });
    });
    st.commit(hs.mode === "heal" ? "Heal spot" : "Clone spot");
    st.set("healSelected", id);
  };

  const startDrag = (id: string, part: "dst" | "src") => (e: React.PointerEvent) => {
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    const s = cssToSrc(e.clientX, e.clientY);
    const spot = useDevelop.getState().stack.heal.find(h => h.id === id);
    if (!s || !spot) return;
    useDevelop.getState().set("healSelected", id);
    drag.current = { id, part, s0: s, o: part === "dst" ? [spot.x, spot.y] : [spot.sx, spot.sy] };
  };

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (svgRef.current) setCursor(toLocal(svgRef.current, e.clientX, e.clientY));
    const d = drag.current;
    if (!d) return;
    const s = cssToSrc(e.clientX, e.clientY);
    if (!s) return;
    useDevelop.getState().update(stack => {
      const h = stack.heal.find(x => x.id === d.id);
      if (!h) return;
      const nx = clamp(d.o[0] + s[0] - d.s0[0], 0, 1);
      const ny = clamp(d.o[1] + s[1] - d.s0[1], 0, 1);
      if (d.part === "dst") {
        // moving the destination keeps the relative source offset
        const ox = h.sx - h.x;
        const oy = h.sy - h.y;
        h.x = nx;
        h.y = ny;
        h.sx = clamp(nx + ox, 0, 1);
        h.sy = clamp(ny + oy, 0, 1);
      } else {
        h.sx = nx;
        h.sy = ny;
      }
    });
  };

  const onUp = () => {
    if (drag.current) useDevelop.getState().commit("Move heal spot");
    drag.current = null;
  };

  const k = srcLongEdgeCss();
  return (
    <svg
      ref={svgRef}
      className="pointer-events-auto absolute inset-0 h-full w-full touch-none"
      style={{ cursor: "crosshair" }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => setCursor(null)}
      data-testid="heal-layer"
    >
      {spots.map(h => {
        const d = srcToCss(h.x, h.y);
        const s = srcToCss(h.sx, h.sy);
        if (!d || !s) return null;
        const r = h.radius * k;
        const sel = h.id === selected;
        return (
          <g key={h.id} opacity={sel ? 1 : 0.7}>
            <line x1={d[0]} y1={d[1]} x2={s[0]} y2={s[1]} stroke="white" strokeOpacity={0.6} strokeDasharray="3 3" pointerEvents="none" />
            <circle cx={s[0]} cy={s[1]} r={r} fill="transparent" stroke="white" strokeDasharray="4 3" strokeWidth={sel ? 1.5 : 1} style={{ cursor: "move" }} onPointerDown={startDrag(h.id, "src")}>
              <title>Source</title>
            </circle>
            <circle cx={d[0]} cy={d[1]} r={r} fill="transparent" stroke={sel ? "var(--luma-amber)" : "white"} strokeWidth={sel ? 2 : 1.2} style={{ cursor: "move" }} onPointerDown={startDrag(h.id, "dst")}>
              <title>{h.mode === "heal" ? "Heal" : "Clone"} destination</title>
            </circle>
          </g>
        );
      })}
      {cursor && !drag.current && <circle cx={cursor[0]} cy={cursor[1]} r={settings.size * k} fill="none" stroke="white" strokeOpacity={0.8} pointerEvents="none" />}
    </svg>
  );
}

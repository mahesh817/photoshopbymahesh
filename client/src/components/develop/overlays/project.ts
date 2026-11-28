/** Coordinate helpers shared by canvas overlays (crop, masks, heal, brush). */
import { useEffect, useState } from "react";
import { cropToSource, geoParamsFromStack, sourceToCrop, type GeoParams } from "@/core/color/colorMath";
import { displayStack, editorSession } from "@/core/engine/session";
import { useDevelop } from "@/core/store/develop";

/** re-render the calling component after every displayed frame */
export function useFrameTick(): number {
  const [n, setN] = useState(0);
  useEffect(() => editorSession.onFrame(() => setN(v => (v + 1) % 1_000_000)), []);
  return n;
}

export function currentGeo(): GeoParams | null {
  const p = editorSession.photo;
  if (!p) return null;
  return geoParamsFromStack(displayStack(useDevelop.getState()), p.width, p.height);
}

/** client px → local px relative to the overlay element (same box as the canvas) */
export function toLocal(el: Element, clientX: number, clientY: number): [number, number] {
  const r = el.getBoundingClientRect();
  return [clientX - r.left, clientY - r.top];
}

/** crop-space → overlay-local css px */
export function qToCss(qx: number, qy: number): [number, number] | null {
  return editorSession.imageToCanvas(qx, qy);
}

export function cssToQ(clientX: number, clientY: number): [number, number] | null {
  return editorSession.canvasToImage(clientX, clientY);
}

/** source-normalized → overlay-local css px */
export function srcToCss(sx: number, sy: number): [number, number] | null {
  const g = currentGeo();
  if (!g) return null;
  const [qx, qy] = sourceToCrop(g, sx, sy);
  return qToCss(qx, qy);
}

/** client px → source-normalized */
export function cssToSrc(clientX: number, clientY: number): [number, number] | null {
  const q = cssToQ(clientX, clientY);
  const g = currentGeo();
  if (!q || !g) return null;
  return cropToSource(g, q[0], q[1]);
}

/** css px per source-normalized unit of the long edge (for brush / heal radii) */
export function srcLongEdgeCss(): number {
  const p = editorSession.photo;
  const v = editorSession.lastView;
  const c = editorSession.canvas;
  const g = currentGeo();
  if (!p || !v || !c || !g) return 1;
  const dpr = c.width / Math.max(1, c.getBoundingClientRect().width);
  // v.scale = canvas device px per full-res px of the oriented image; geometry scale enlarges further
  return (Math.max(p.width, p.height) * v.scale * g.scale) / dpr;
}

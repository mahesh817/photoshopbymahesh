/**
 * CPU rasterizer for brush mask components. Strokes are stored in source
 * normalized coordinates; the result is an 8-bit alpha buffer in source
 * space uploaded as a texture by the renderer.
 */
import type { BrushStroke } from "@shared/editSchema";

export interface GuideImage {
  /** low-resolution RGBA (sRGB) copy of the source used by auto-mask */
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export function maskSizeFor(srcW: number, srcH: number, longEdge = 1024): [number, number] {
  const s = longEdge / Math.max(srcW, srcH);
  return [Math.max(1, Math.round(srcW * s)), Math.max(1, Math.round(srcH * s))];
}

export function rasterizeStrokes(
  strokes: BrushStroke[],
  w: number,
  h: number,
  guide?: GuideImage
): Uint8Array {
  const alpha = new Float32Array(w * h);
  const md = Math.max(w, h);
  for (const st of strokes) {
    const radius = Math.max(1, (st.size * md) / 2);
    const hard = 1 - st.feather / 100;
    const flow = st.flow / 100;
    const spacing = Math.max(1, radius * 0.2);
    const pts = st.points;
    const dabs: [number, number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x, y, p] = pts[i];
      const px = x * w;
      const py = y * h;
      if (i === 0) {
        dabs.push([px, py, p]);
        continue;
      }
      const [lx, ly, lp] = pts[i - 1];
      const ax = lx * w;
      const ay = ly * h;
      const d = Math.hypot(px - ax, py - ay);
      const n = Math.max(1, Math.ceil(d / spacing));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        dabs.push([ax + (px - ax) * t, ay + (py - ay) * t, lp + (p - lp) * t]);
      }
    }
    // stroke layer: max of dabs, then composited with flow
    const layer = new Float32Array(w * h);
    for (const [cx, cy, pressure] of dabs) {
      const r = radius * (0.5 + 0.5 * Math.max(0.1, Math.min(1, pressure || 1)));
      const x0 = Math.max(0, Math.floor(cx - r));
      const x1 = Math.min(w - 1, Math.ceil(cx + r));
      const y0 = Math.max(0, Math.floor(cy - r));
      const y1 = Math.min(h - 1, Math.ceil(cy + r));
      let cr = 0;
      let cg = 0;
      let cb = 0;
      if (st.autoMask && guide) {
        const gx = Math.min(guide.width - 1, Math.max(0, Math.round((cx / w) * guide.width)));
        const gy = Math.min(guide.height - 1, Math.max(0, Math.round((cy / h) * guide.height)));
        const gi = (gy * guide.width + gx) * 4;
        cr = guide.data[gi];
        cg = guide.data[gi + 1];
        cb = guide.data[gi + 2];
      }
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / r;
          if (d >= 1) continue;
          let a = d <= hard ? 1 : 1 - smooth((d - hard) / Math.max(1e-3, 1 - hard));
          if (st.autoMask && guide) {
            const gx = Math.min(guide.width - 1, Math.round(((x + 0.5) / w) * guide.width));
            const gy = Math.min(guide.height - 1, Math.round(((y + 0.5) / h) * guide.height));
            const gi = (gy * guide.width + gx) * 4;
            const dc =
              Math.abs(guide.data[gi] - cr) + Math.abs(guide.data[gi + 1] - cg) + Math.abs(guide.data[gi + 2] - cb);
            a *= Math.exp(-(dc * dc) / (2 * 38 * 38));
          }
          const idx = y * w + x;
          if (a > layer[idx]) layer[idx] = a;
        }
      }
    }
    for (let i = 0; i < layer.length; i++) {
      const a = layer[i] * flow;
      if (a <= 0) continue;
      alpha[i] = st.erase ? alpha[i] * (1 - a) : alpha[i] + (1 - alpha[i]) * a;
    }
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.min(1, Math.max(0, alpha[i])) * 255);
  return out;
}

function smooth(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/** Separable box-blur feather for AI mask alpha buffers (3 passes ≈ gaussian). */
export function featherAlpha(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius < 1) return src;
  let a = Float32Array.from(src);
  let b = new Float32Array(w * h);
  const r = Math.round(radius);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        b[row + x] = acc / (2 * r + 1);
        acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc / (2 * r + 1);
        acc += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
    }
    const t = a;
    a = t;
    b = new Float32Array(w * h);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(a[i]);
  return out;
}

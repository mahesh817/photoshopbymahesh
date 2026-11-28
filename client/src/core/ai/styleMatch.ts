import { EditStackSchema, cloneStack, protectSkin, type EditStack } from "@shared/editSchema";
import type { ImageStats } from "./stats";

export interface StyleMatchOptions { strength?: number }
export interface StyleMatchResult { stack: EditStack; reasons: { group: string; why: string }[] }
const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
const hue = (a: number, b: number): number => (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;

export function styleMatch(target: ImageStats, reference: ImageStats, base: EditStack, opts: StyleMatchOptions = {}): StyleMatchResult {
  const strength = clamp(opts.strength ?? 1, 0, 1), out = cloneStack(base), reasons: { group: string; why: string }[] = [];
  const targetL = target.skinFraction > 0.03 ? target.skinMeanLuma : target.p50, referenceL = reference.skinFraction > 0.03 ? reference.skinMeanLuma : reference.p50;
  const ev = clamp(Math.log2(Math.max(0.05, referenceL) / Math.max(0.05, targetL)) * strength, -1.5, 1.5);
  out.basic.exposure = clamp(out.basic.exposure + ev, -5, 5);
  reasons.push({ group: "basic", why: `Matched ${target.skinFraction > 0.03 ? "skin" : "median"} luma ${targetL.toFixed(2)} to ${referenceL.toFixed(2)} with ${ev >= 0 ? "+" : ""}${ev.toFixed(2)} EV.` });
  const tx = [target.p1, target.p5, target.p50, target.p95, target.p99], rx = [reference.p1, reference.p5, reference.p50, reference.p95, reference.p99];
  const pts = tx.map((x, i) => ({ x: clamp(x), y: clamp(rx[i]) }));
  for (let i = 1; i < pts.length; i++) pts[i].y = Math.max(pts[i - 1].y + 0.002, pts[i].y);
  const slopes = pts.slice(1).map((p, i) => (p.y - pts[i].y) / Math.max(0.01, p.x - pts[i].x));
  for (let i = 0; i < slopes.length; i++) { const slope = clamp(slopes[i], 0.5, 2.5); pts[i + 1].y = clamp(pts[i].y + slope * Math.max(0.01, pts[i + 1].x - pts[i].x)); }
  const p99 = pts[pts.length - 1]; if (p99.y > 0.98) p99.y = 0.98;
  out.toneCurve.rgb = pts;
  out.basic.contrast = clamp(out.basic.contrast + (reference.dynamicRange - target.dynamicRange) * 5 * strength, -100, 100);
  reasons.push({ group: "toneCurve", why: `Mapped luma percentiles ${target.p1.toFixed(2)}–${target.p99.toFixed(2)} toward ${reference.p1.toFixed(2)}–${reference.p99.toFixed(2)} with slopes limited to 0.5–2.5 and highlights capped at 0.98.` });
  const tm = target.labMeans.mids.mean, rm = reference.labMeans.mids.mean, da = rm.a - tm.a, db = rm.b - tm.b;
  const skinDamp = target.skinFraction > 0.03 ? 0.45 : 1;
  out.basic.temp = clamp(out.basic.temp + db * 1.2 * strength * skinDamp, -100, 100);
  out.basic.tint = clamp(out.basic.tint + da * 1.15 * strength * skinDamp, -100, 100);
  const wheel = (zone: "shadows" | "midtones" | "highlights", ta: number, tb: number, ra: number, rb: number): void => {
    const daZone = (ra - ta) * skinDamp * strength, dbZone = (rb - tb) * skinDamp * strength, sat = clamp(Math.hypot(daZone, dbZone) * 2.1, 0, 40);
    out.colorGrading[zone].hue = hue(daZone, dbZone); out.colorGrading[zone].sat = sat;
  };
  wheel("shadows", target.labMeans.shadows.mean.a, target.labMeans.shadows.mean.b, reference.labMeans.shadows.mean.a, reference.labMeans.shadows.mean.b);
  wheel("midtones", tm.a, tm.b, rm.a, rm.b);
  wheel("highlights", target.labMeans.highlights.mean.a, target.labMeans.highlights.mean.b, reference.labMeans.highlights.mean.a, reference.labMeans.highlights.mean.b);
  reasons.push({ group: "colorGrading", why: `Matched midtone Lab a/b by Δ${da.toFixed(1)}/Δ${db.toFixed(1)}; tonal-zone grading is capped at 40 saturation${target.skinFraction > 0.03 ? " to preserve skin" : ""}.` });
  const chromaTarget = Math.max(0.01, target.colorfulness), chromaReference = reference.colorfulness;
  out.basic.saturation = clamp(out.basic.saturation + clamp((chromaReference / chromaTarget - 1) * 32, -25, 25) * strength, -100, 100);
  out.basic.vibrance = clamp(out.basic.vibrance + clamp((chromaReference - chromaTarget) * 0.7, -20, 20) * strength, -100, 100);
  reasons.push({ group: "hsl", why: `Reference colorfulness is ${chromaReference.toFixed(1)} versus target ${chromaTarget.toFixed(1)}; saturation and vibrance adjusted conservatively.` });
  return { stack: protectSkin(EditStackSchema.parse(out), target.skinFraction > 0.03 ? 1 : 0.35), reasons };
}

export interface HorizonResult { angle: number; confidence: number }
export interface CropRect { x: number; y: number; w: number; h: number }
const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
function lum(px: Uint8ClampedArray, w: number, x: number, y: number): number { const i = (y * w + x) * 4; return (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255; }
export function detectHorizonAngle(px: Uint8ClampedArray, w: number, h: number): HorizonResult {
  const bins = new Float64Array(61), vertical = new Float64Array(61); let total = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const gx = -lum(px, w, x - 1, y - 1) + lum(px, w, x + 1, y - 1) - 2 * lum(px, w, x - 1, y) + 2 * lum(px, w, x + 1, y) - lum(px, w, x - 1, y + 1) + lum(px, w, x + 1, y + 1);
    const gy = lum(px, w, x - 1, y - 1) + 2 * lum(px, w, x, y - 1) + lum(px, w, x + 1, y - 1) - lum(px, w, x - 1, y + 1) - 2 * lum(px, w, x, y + 1) - lum(px, w, x + 1, y + 1);
    const mag = Math.hypot(gx, gy); if (mag < 0.12) continue; total += mag;
    let lineAngle = Math.atan2(gy, gx) * 180 / Math.PI + 90; while (lineAngle > 90) lineAngle -= 180; while (lineAngle < -90) lineAngle += 180;
    if (Math.abs(lineAngle) <= 15) bins[Math.round((lineAngle + 15) * 2)] += mag; else if (Math.abs(Math.abs(lineAngle) - 90) <= 15) vertical[Math.round((lineAngle + 90) / 3)] += mag;
  }
  let best = 30, second = 0; for (let i = 0; i < bins.length; i++) { if (bins[i] > bins[best]) { second = bins[best]; best = i; } else second = Math.max(second, bins[i]); }
  let ridgeAngle = -(best / 2 - 15), ridgeWeight = 0;
  let sumX = 0, sumY = 0, sumXX = 0, sumXY = 0;
  for (let x = 2; x < w - 2; x++) {
    let bestY = Math.floor(h * 0.5), bestG = 0;
    for (let y = Math.floor(h * 0.2); y < Math.ceil(h * 0.8); y++) { const g = Math.abs(lum(px, w, x, y) - lum(px, w, x, y - 1)); if (g > bestG) { bestG = g; bestY = y; } }
    if (bestG > 0.18) { const weight = bestG * bestG; sumX += x * weight; sumY += bestY * weight; sumXX += x * x * weight; sumXY += x * bestY * weight; ridgeWeight += weight; }
  }
  if (ridgeWeight > 8) { const slope = (sumXY - sumX * sumY / ridgeWeight) / Math.max(1e-9, sumXX - sumX * sumX / ridgeWeight); const fitAngle = Math.atan(slope) * 180 / Math.PI; if (Math.abs(fitAngle) <= 15) ridgeAngle = -fitAngle; }
  const angle = clamp(ridgeAngle, -15, 15), strength = bins[best] / Math.max(1e-9, total), confidence = clamp(strength * 5 + (bins[best] - second) / Math.max(1e-9, bins[best]) * 0.35 + (ridgeWeight > 8 ? 0.25 : 0));
  return { angle, confidence };
}
export function suggestCrop(width: number, height: number, subjectBox?: { x: number; y: number; w: number; h: number }, aspect?: number): CropRect {
  const imageAspect = width / Math.max(1, height), wanted = aspect && aspect > 0 ? aspect : imageAspect; let cw = 1, ch = 1;
  if (wanted > imageAspect) ch = imageAspect / wanted; else cw = wanted / imageAspect;
  const subject = subjectBox ?? { x: 0.5, y: 0.5, w: 0, h: 0 }, targetX = subject.x + subject.w / 2 < 0.5 ? 1 / 3 : 2 / 3, targetY = subject.y + subject.h / 2 < 0.5 ? 1 / 3 : 2 / 3;
  const centerX = subject.w ? clamp(subject.x + subject.w / 2 + (targetX - (subject.x + subject.w / 2)) * 0.18, cw / 2, 1 - cw / 2) : 0.5;
  const centerY = subject.h ? clamp(subject.y + subject.h / 2 + (targetY - (subject.y + subject.h / 2)) * 0.18, ch / 2, 1 - ch / 2) : 0.5;
  return { x: clamp(centerX - cw / 2), y: clamp(centerY - ch / 2), w: cw, h: ch };
}

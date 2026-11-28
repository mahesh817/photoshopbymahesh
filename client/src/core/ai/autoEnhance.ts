import { EditStackSchema, cloneStack, protectSkin, type EditStack } from "@shared/editSchema";
import type { ImageStats } from "./stats";

export interface AutoEnhanceOptions { faceBox?: { x: number; y: number; w: number; h: number }; bias?: Partial<Record<string, number>>; strength?: number }
export interface AutoChange { key: string; from: number; to: number }
export interface AutoGroup { group: "basic" | "detail" | "hsl" | "optics"; changes: AutoChange[]; why: string; confidence: number }
export interface AutoEnhanceResult { stack: EditStack; confidence: number; groups: AutoGroup[] }
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const n = (v: number | undefined): number => v !== undefined && Number.isFinite(v) ? v : 0;

export function autoEnhance(stats: ImageStats, base: EditStack, opts: AutoEnhanceOptions = {}): AutoEnhanceResult {
  const strength = clamp(opts.strength ?? 1, 0, 1), bias = opts.bias ?? {};
  const out = cloneStack(base), groups: AutoGroup[] = [];
  const addBias = (key: string, value: number): number => value + n(bias[key]);
  const changes = (before: EditStack, after: EditStack, paths: string[]): AutoChange[] => paths.map(key => {
    const parts = key.split("."); let a: unknown = before, b: unknown = after;
    for (const p of parts) { a = (a as Record<string, unknown>)[p]; b = (b as Record<string, unknown>)[p]; }
    return { key, from: typeof a === "number" ? a : 0, to: typeof b === "number" ? b : 0 };
  }).filter(c => Math.abs(c.from - c.to) > 0.005);
  const baseBefore = cloneStack(out);
  const current = stats.skinFraction > 0.03 ? stats.skinMeanLuma : stats.p50;
  const target = stats.skinFraction > 0.03 ? 0.60 : 0.45;
  const subjectLabel = stats.skinFraction > 0.03 ? "skin" : "median brightness";
  const exposure = clamp(addBias("basic.exposure", Math.log2(Math.max(0.05, target) / Math.max(0.05, current)) * strength), -1.5, 1.5);
  out.basic.exposure = clamp(out.basic.exposure + exposure, -5, 5);
  if (Math.abs(exposure) > 0.01) groups.push({ group: "basic", changes: changes(baseBefore, out, ["basic.exposure"]), why: `${subjectLabel[0].toUpperCase() + subjectLabel.slice(1)} brightness ${current.toFixed(2)} ${current < target ? "is below" : "is above"} the ${target.toFixed(2)} target; ${exposure >= 0 ? "+" : ""}${exposure.toFixed(2)} EV.`, confidence: clamp(0.9 - Math.abs(current - 0.5) * 0.45, 0.35, 0.9) });
  const beforeBasic = cloneStack(out);
  const highlight = clamp(-stats.clipHigh * 260 - Math.max(0, stats.p99 - 0.93) * 80, -55, 0) * strength;
  const shadows = clamp((0.12 - stats.p5) * 120, 0, 45) * strength;
  const endpoints = clamp((0.08 - stats.p1) * 80, -35, 22) * strength;
  out.basic.highlights = clamp(out.basic.highlights + addBias("basic.highlights", highlight), -100, 100);
  out.basic.shadows = clamp(out.basic.shadows + addBias("basic.shadows", shadows), -100, 100);
  out.basic.whites = clamp(out.basic.whites + addBias("basic.whites", stats.p99 > 0.96 ? -18 * strength : 8 * strength), -100, 100);
  out.basic.blacks = clamp(out.basic.blacks + addBias("basic.blacks", endpoints), -100, 100);
  const contrast = clamp((4.2 - stats.dynamicRange) * 7, -18, 18) * strength;
  out.basic.contrast = clamp(out.basic.contrast + addBias("basic.contrast", contrast), -100, 100);
  const whyTone = `Clipping is ${(stats.clipHigh * 100).toFixed(1)}% high and ${(stats.clipLow * 100).toFixed(1)}% low; endpoints ${stats.p1.toFixed(2)}–${stats.p99.toFixed(2)}, dynamic range ${stats.dynamicRange.toFixed(1)} stops.`;
  const toneChanges = changes(beforeBasic, out, ["basic.highlights", "basic.shadows", "basic.whites", "basic.blacks", "basic.contrast"]);
  if (toneChanges.length) groups.push({ group: "basic", changes: toneChanges, why: whyTone, confidence: clamp(0.75 - Math.abs(stats.dynamicRange - 4) * 0.08, 0.35, 0.8) });
  const beforeWb = cloneStack(out);
  const wb = stats.wbEstimate.damped;
  out.basic.temp = clamp(out.basic.temp + addBias("basic.temp", wb.temp * 0.55 * strength), -100, 100);
  out.basic.tint = clamp(out.basic.tint + addBias("basic.tint", wb.tint * 0.45 * strength), -100, 100);
  out.basic.vibrance = clamp(out.basic.vibrance + addBias("basic.vibrance", clamp((22 - stats.colorfulness) * 0.65, -8, 18) * strength), -100, 100);
  if (Math.abs(wb.temp) > 1 || Math.abs(wb.tint) > 1 || Math.abs(out.basic.vibrance - beforeWb.basic.vibrance) > 1) groups.push({ group: "hsl", changes: changes(beforeWb, out, ["basic.temp", "basic.tint", "basic.vibrance"]), why: `Linear gray-world estimate suggests temp ${wb.temp.toFixed(1)} and tint ${wb.tint.toFixed(1)}; colorfulness is ${stats.colorfulness.toFixed(1)}.`, confidence: clamp(0.76 - Math.abs(wb.temp) / 500, 0.35, 0.76) });
  const beforeDetail = cloneStack(out);
  const noisy = stats.noiseSigma > 0.035;
  out.detail.nr.luma = clamp(out.detail.nr.luma + (noisy ? 28 + stats.noiseSigma * 220 : 0) * strength, 0, 100);
  out.detail.nr.chroma = clamp(out.detail.nr.chroma + (noisy ? 18 + stats.noiseSigma * 120 : 0) * strength, 0, 100);
  out.detail.sharpen.amount = clamp(out.detail.sharpen.amount + (!noisy ? clamp(Math.sqrt(stats.sharpness) * 65, 8, 28) : 4) * strength, 0, 150);
  out.detail.sharpen.masking = clamp(out.detail.sharpen.masking + (noisy ? 45 : 20) * strength, 0, 100);
  const detailChanges = changes(beforeDetail, out, ["detail.nr.luma", "detail.nr.chroma", "detail.sharpen.amount", "detail.sharpen.masking"]);
  if (detailChanges.length) groups.push({ group: "detail", changes: detailChanges, why: noisy ? `Noise estimate is ${stats.noiseSigma.toFixed(3)}; denoise is increased and sharpening masked.` : `Noise estimate is ${stats.noiseSigma.toFixed(3)}; a restrained sharpen improves measured detail.`, confidence: noisy ? 0.7 : 0.55 });
  const beforeOptics = cloneStack(out);
  const haze = stats.edgeDensity < 0.08 && stats.topBlueFraction > 0.12 && stats.dynamicRange < 5;
  out.basic.dehaze = clamp(out.basic.dehaze + (haze ? 14 * strength : 0), -100, 100);
  const opticsChanges = changes(beforeOptics, out, ["basic.dehaze"]);
  if (opticsChanges.length) groups.push({ group: "optics", changes: opticsChanges, why: `Low edge density ${(stats.edgeDensity * 100).toFixed(1)}% and blue upper field ${(stats.topBlueFraction * 100).toFixed(1)}% suggest atmospheric haze; +14 dehaze.`, confidence: 0.48 });
  const parsed = protectSkin(EditStackSchema.parse(out), stats.skinFraction > 0.03 ? 1 : 0.35);
  const confidence = clamp(groups.reduce((s, g) => s + g.confidence * g.changes.length, 0) / Math.max(1, groups.reduce((s, g) => s + g.changes.length, 0)) * (stats.clipHigh > 0.5 || stats.clipLow > 0.5 ? 0.7 : 1), 0.15, 0.95);
  return { stack: parsed, confidence, groups };
}

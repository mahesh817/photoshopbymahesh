import type { EditStack } from "@shared/editSchema";
import type { Preset } from "../presets/types";
import type { ImageStats } from "./stats";
import type { SceneResult } from "./labels";

export interface TasteAffinity { presetAffinity: Record<string, number>; categoryAffinity: Record<string, number> }
export interface RankedBreakdown { scene: number; lighting: number; rules: number; embedding: number; taste: number }
export interface RankedPreset { preset: Preset; score: number; breakdown: RankedBreakdown; reason: string }
export interface AutoTuneOptions { maxClipHighIncrease?: number; maxClipLowIncrease?: number; maxSkinHueShift?: number; minAmount?: number; iterations?: number }
const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
const cosine = (a: number[], b: number[]): number => { if (!a.length || a.length !== b.length) return 0; let dot = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; } return aa && bb ? dot / Math.sqrt(aa * bb) : 0; };
const tanh = (v: number): number => Math.tanh(v);

export function rankPresets(presets: Preset[], scene: SceneResult, stats: ImageStats, taste?: TasteAffinity, opts: { presetEmbeddings?: Record<string, number[]> } = {}): RankedPreset[] {
  const ranked = presets.map(preset => {
    const sceneScore = scene.scene[preset.sceneAffinity && Object.keys(preset.sceneAffinity)[0] as keyof typeof scene.scene] ?? 0;
    const sceneFit = Object.entries(preset.sceneAffinity).reduce((s, [key, v]) => s + (scene.scene[key as keyof typeof scene.scene] ?? 0) * (v ?? 0), 0);
    const lightFit = Object.entries(preset.lightingAffinity).reduce((s, [key, v]) => s + (scene.lighting[key as keyof typeof scene.lighting] ?? 0) * (v ?? 0), 0);
    const sceneTerm = clamp(sceneFit * 1.35 + sceneScore * 0.1), lightingTerm = clamp(lightFit * 1.15);
    let rules = 0.5;
    const text = `${preset.name} ${preset.category} ${preset.tags.join(" ")} ${preset.description}`.toLowerCase();
    if ((text.includes("contrast") || text.includes("cinematic") || text.includes("dramatic")) && stats.dynamicRange > 5.8) rules -= 0.28;
    if ((preset.category === "B&W" || text.includes("black and white") || text.includes("monochrome")) && stats.colorfulness < 14) rules += 0.34;
    if (preset.category === "Night" && stats.meanLuma < 0.38) rules += 0.32;
    if (preset.category === "Bright & Airy" && stats.meanLuma > 0.68) rules -= 0.34;
    if (preset.category === "Landscape" && stats.topBlueFraction > 0.18) rules += 0.18;
    if (preset.category === "Portrait" && stats.skinFraction > 0.025) rules += 0.2;
    rules = clamp(rules);
    const emb = scene.embedding && opts.presetEmbeddings?.[preset.id] ? clamp((cosine(scene.embedding, opts.presetEmbeddings[preset.id]) + 1) / 2) : 0;
    const pAffinity = taste?.presetAffinity[preset.id] ?? 0, cAffinity = taste?.categoryAffinity[preset.category] ?? 0;
    const tasteTerm = clamp(0.5 + 0.24 * tanh(pAffinity / 3) + 0.16 * tanh(cAffinity / 3));
    const score = sceneTerm * 0.29 + lightingTerm * 0.2 + rules * 0.25 + emb * 0.11 + tasteTerm * 0.15;
    const reason = `${preset.name} fits ${scene.topScene} (${Math.round(sceneTerm * 100)}%) and ${scene.topLighting} lighting (${Math.round(lightingTerm * 100)}%); rule fit ${Math.round(rules * 100)}%.`;
    return { preset, score, breakdown: { scene: sceneTerm, lighting: lightingTerm, rules, embedding: emb, taste: tasteTerm }, reason };
  }).sort((a, b) => b.score - a.score);
  return diversify(ranked, 6);
}

export function diversify(ranked: RankedPreset[], topN: number): RankedPreset[] {
  const result: RankedPreset[] = [], deferred: RankedPreset[] = [], counts: Record<string, number> = {};
  for (const item of ranked) {
    const count = counts[item.preset.category] ?? 0;
    if (result.length < topN && count < 2) { result.push(item); counts[item.preset.category] = count + 1; } else deferred.push(item);
  }
  const rest = [...result, ...deferred.filter(x => !result.includes(x))];
  return rest.slice(0, Math.min(topN, ranked.length));
}

export async function autoTuneAmount(evaluate: (amount: number) => Promise<{ clipHigh: number; clipLow: number; skinHueShift: number }>, opts: AutoTuneOptions = {}): Promise<{ amount: number; reason: string }> {
  const maxHigh = opts.maxClipHighIncrease ?? 0.02, maxLow = opts.maxClipLowIncrease ?? 0.02, maxHue = opts.maxSkinHueShift ?? 12, min = opts.minAmount ?? 0.3, iterations = opts.iterations ?? 8;
  const full = await evaluate(1); let best = 1; let bestResult = full;
  if (full.clipHigh <= maxHigh && full.clipLow <= maxLow && Math.abs(full.skinHueShift) < maxHue) return { amount: 1, reason: "Full preset amount stays within clipping and skin-hue safety limits." };
  let lo = min, hi = 1;
  for (let i = 0; i < iterations; i++) { const mid = (lo + hi) / 2, result = await evaluate(mid); const safe = result.clipHigh <= maxHigh && result.clipLow <= maxLow && Math.abs(result.skinHueShift) < maxHue; if (safe) { best = mid; bestResult = result; lo = mid; } else hi = mid; }
  const reason = `Reduced to ${(best * 100).toFixed(0)}%: clip high ${(bestResult.clipHigh * 100).toFixed(1)}%, clip low ${(bestResult.clipLow * 100).toFixed(1)}%, skin hue shift ${bestResult.skinHueShift.toFixed(1)}°.`;
  return { amount: best, reason };
}

export type EditStackReference = EditStack;

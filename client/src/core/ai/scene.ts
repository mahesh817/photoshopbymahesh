import type { ImageStats } from "./stats";
import { LIGHTING_LABELS, SCENE_LABELS, type LightingLabel, type SceneLabel, type SceneResult, type LightingScores, type SceneScores } from "./labels";

const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
const softmax = <T extends string>(labels: readonly T[], values: Record<T, number>): Record<T, number> => {
  const max = Math.max(...labels.map(k => values[k])); const ex = labels.map(k => Math.exp(values[k] - max)); const sum = ex.reduce((a, b) => a + b, 0);
  return Object.fromEntries(labels.map((k, i) => [k, ex[i] / Math.max(1e-9, sum)])) as Record<T, number>;
};
const top = <T extends string>(scores: Record<T, number>, labels: readonly T[]): T => labels.reduce((a, b) => scores[b] > scores[a] ? b : a, labels[0]);
const greenScore = (stats: ImageStats): number => stats.palette.reduce((s, p) => { const [r, g, b] = p.rgb.map(v => v / 255); return s + p.weight * clamp((g - r * 0.8) * 1.8 + (g - b * 0.7)); }, 0);
const neutral = (stats: ImageStats): number => clamp(1 - stats.meanSaturation * 1.7);

export function classifySceneRules(stats: ImageStats, exif: { iso?: number; exposureTime?: number; focalLength?: number; flash?: boolean; hour?: number } = {}): SceneResult {
  const s: Record<SceneLabel, number> = Object.fromEntries(SCENE_LABELS.map(k => [k, 0])) as SceneScores;
  const l: Record<LightingLabel, number> = Object.fromEntries(LIGHTING_LABELS.map(k => [k, 0])) as LightingScores;
  const green = greenScore(stats), face = stats.skinFraction, bright = stats.meanLuma;
  // Skin-toned pixels alone are ambiguous (sunlit rock, sand, wood). A face or
  // person forms a compact blob: weight the skin cue by how densely the skin
  // pixels fill their bounding box, and how much of the frame that box spans.
  const box = stats.skinBox;
  const boxArea = box ? Math.max(1e-4, box.w * box.h) : 1;
  const density = box ? clamp(face / boxArea) : 0;
  // faces / figures are roughly 0.35..2.5 wide-to-tall in pixels; thin bands (sunset clouds, sand) are not
  const pixAspect = box ? (box.w * stats.width) / Math.max(1e-6, box.h * stats.height) : 1;
  const aspectOk = clamp(1 - Math.max(0, Math.log(pixAspect / 2.5), Math.log(0.35 / pixAspect)) / Math.log(2));
  const compact = box ? clamp((density - 0.15) / 0.35) * clamp((0.7 - boxArea) / 0.4) * aspectOk : 0;
  s.portrait = 2.7 * clamp(face * 4) * (0.25 + 0.75 * compact) + 0.8 * compact;
  s.landscape = 1.5 * stats.topBlueFraction + 1.5 * clamp(green) + 0.7 * (1 - stats.edgeDensity) + 0.9 * (1 - compact) * clamp(stats.dynamicRange / 9);
  s.night = 2.8 * clamp((0.34 - bright) * 3) + 1.2 * clamp(stats.clipHigh * 8) + (exif.iso && exif.iso > 1600 ? 0.6 : 0);
  s.food = 1.4 * stats.meanSaturation + 0.8 * clamp((stats.labMeans.mids.mean.b - stats.labMeans.mids.mean.a) / 45) + (exif.focalLength && exif.focalLength >= 35 ? 0.5 : 0);
  s.architecture = 1.5 * stats.edgeDensity + 1.1 * neutral(stats) + 0.4 * (stats.palette.length > 0 ? stats.palette[0].weight : 0);
  s.street = 0.4 + 0.7 * stats.edgeDensity + 0.5 * clamp(face * 3);
  s.product = neutral(stats) * 0.8 + (stats.skinFraction < 0.01 ? 0.3 : 0) + (1 - stats.edgeDensity) * 0.4;
  s.pet = face * 0.8 + stats.meanSaturation * 0.5;
  s.sports = stats.edgeDensity * 1.2 + clamp(stats.dynamicRange / 8) * 0.4;
  s.macro = stats.meanSaturation * 0.7 + (1 - stats.edgeDensity) * 0.4;
  s.event = face * 0.7 + stats.clipHigh * 0.4;
  s.travel = stats.topBlueFraction * 0.7 + clamp(green) * 0.8;
  l["golden-hour"] = clamp(stats.wbEstimate.damped.temp / 65) + stats.meanSaturation * 0.6 + (exif.hour !== undefined && (exif.hour < 9 || exif.hour > 17) ? 0.4 : 0);
  l.overcast = (1 - stats.dynamicRange / 8) * neutral(stats) + (1 - stats.edgeDensity) * 0.4;
  l["harsh-midday"] = clamp((stats.dynamicRange - 4) / 5) + clamp((bright - 0.58) * 2) + stats.clipHigh * 0.5;
  l["indoor-tungsten"] = clamp(stats.wbEstimate.damped.temp / 90) + clamp((0.62 - bright) * 1.2) + (exif.flash ? -0.2 : 0);
  l["low-light"] = clamp((0.42 - bright) * 4) + clamp(stats.noiseSigma * 8) + (bright < 0.25 ? 1.2 : 0);
  l["blue-hour"] = clamp(-stats.wbEstimate.damped.temp / 75) + clamp((0.52 - bright) * 1.2) + stats.topBlueFraction * 0.45;
  l.studio = neutral(stats) * 0.7 + (1 - stats.edgeDensity) * 0.8 + (face > 0.02 ? 0.3 : 0) - (bright < 0.3 ? 0.8 : 0);
  const scene = softmax(SCENE_LABELS, s), lighting = softmax(LIGHTING_LABELS, l);
  return { scene, lighting, topScene: top(scene, SCENE_LABELS), topLighting: top(lighting, LIGHTING_LABELS), method: "rules" };
}

export function combineSceneResults(rules: SceneResult, ml?: SceneResult): SceneResult {
  if (!ml) return rules;
  const scene = Object.fromEntries(SCENE_LABELS.map(k => [k, clamp((rules.scene[k] * 0.35 + ml.scene[k] * 0.65))])) as SceneScores;
  const lighting = Object.fromEntries(LIGHTING_LABELS.map(k => [k, clamp((rules.lighting[k] * 0.35 + ml.lighting[k] * 0.65))])) as LightingScores;
  const normalize = <T extends string>(obj: Record<T, number>, keys: readonly T[]): Record<T, number> => { const sum = keys.reduce((s, k) => s + obj[k], 0); return Object.fromEntries(keys.map(k => [k, obj[k] / Math.max(1e-9, sum)])) as Record<T, number>; };
  const ns = normalize(scene, SCENE_LABELS), nl = normalize(lighting, LIGHTING_LABELS);
  return { scene: ns, lighting: nl, topScene: top(ns, SCENE_LABELS), topLighting: top(nl, LIGHTING_LABELS), method: ml.method === "ml" ? "ml" : "rules", embedding: ml.embedding };
}

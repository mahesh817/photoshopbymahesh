/**
 * Glue between the pure AI modules and the live editor: computes stats from
 * the current render, builds ghost edits (auto enhance, recommendations,
 * style match, natural-language edits) and maintains the taste model.
 */
import { create } from "zustand";
import { BASIC_KEYS, cloneStack, EDIT_GROUPS, type EditGroup, type EditStack } from "@shared/editSchema";
import { applySuggestion, type AiStats, type AiSuggestion, compactStack, type AiRequest } from "@shared/aiContract";
import { autoEnhance } from "./autoEnhance";
import { classifySceneRules, combineSceneResults } from "./scene";
import { classifySceneMl } from "./ml";
import { autoTuneAmount, diversify, rankPresets, type RankedPreset } from "./recommend";
import { computeImageStats, rgbToHsl, type ImageStats } from "./stats";
import { styleMatch } from "./styleMatch";
import { deserializeTaste, emptyTasteModel, getSliderBias, serializeTaste, updateTaste, type TasteEvent, type TasteModel } from "./taste";
import type { SceneResult } from "./labels";
import { BUILTIN_PRESETS } from "../presets/builtins";
import { applyPreset } from "../presets/applyPreset";
import type { Preset } from "../presets/types";
import { db, getSetting, setSetting, type PhotoRecord } from "../db/db";
import { batchEngine, editorSession } from "../engine/session";
import { loadEdit, onGhostResolved, useDevelop, type GhostEdit } from "../store/develop";

/* ------------------------------------------------------------------ taste */

interface TasteState {
  model: TasteModel;
  enabled: boolean;
  events: TasteEvent[];
  loaded: boolean;
  load(): Promise<void>;
  record(e: TasteEvent): void;
  reset(): Promise<void>;
  setEnabled(on: boolean): Promise<void>;
}

export const useTaste = create<TasteState>((set, get) => ({
  model: emptyTasteModel(),
  enabled: true,
  events: [],
  loaded: false,
  async load() {
    if (get().loaded) return;
    const raw = await getSetting<string | null>("taste.model", null);
    const events = await getSetting<TasteEvent[]>("taste.events", []);
    const enabled = await getSetting<boolean>("taste.enabled", true);
    set({ model: raw ? deserializeTaste(raw) : emptyTasteModel(), events, enabled, loaded: true });
  },
  record(e) {
    if (!get().enabled) return;
    const model = updateTaste(get().model, e);
    const events = [...get().events, e].slice(-500);
    set({ model, events });
    void setSetting("taste.model", serializeTaste(model));
    void setSetting("taste.events", events);
  },
  async reset() {
    const model = emptyTasteModel();
    set({ model, events: [] });
    await setSetting("taste.model", serializeTaste(model));
    await setSetting("taste.events", []);
  },
  async setEnabled(on) {
    set({ enabled: on });
    await setSetting("taste.enabled", on);
  },
}));

const SOURCE: Record<GhostEdit["kind"], TasteEvent["source"]> = {
  auto: "auto-enhance",
  preset: "preset",
  recommend: "recommendation",
  nl: "nl-edit",
  style: "style-match",
};

function basicDelta(a: EditStack, b: EditStack): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of BASIC_KEYS) {
    const d = b.basic[k] - a.basic[k];
    if (Math.abs(d) > 1e-3) out[`basic.${k}`] = d;
  }
  return out;
}

let tasteHooked = false;
export function hookTaste(): void {
  if (tasteHooked) return;
  tasteHooked = true;
  void useTaste.getState().load();
  onGhostResolved((g, outcome, final) => {
    useTaste.getState().record({
      t: Date.now(),
      kind: outcome === "reject" ? "reject" : Math.abs(g.amount - 1) > 0.05 ? "modify" : "accept",
      source: SOURCE[g.kind],
      presetId: g.presetId,
      category: g.presetCategory,
      deltas: outcome === "accept" ? basicDelta(g.base, final) : undefined,
      suggested: basicDelta(g.base, g.target),
      amount: g.amount,
    });
  });
}

/* ------------------------------------------------------------------ stats */

export function currentPixels(max = 512, stack?: EditStack) {
  return editorSession.pixels(stack ?? useDevelop.getState().stack, max);
}

export function currentStats(stack?: EditStack): ImageStats | null {
  const px = currentPixels(384, stack);
  return px ? computeImageStats(px.data, px.width, px.height) : null;
}

function exifHints(p: PhotoRecord | null) {
  const e = p?.exif;
  const d = p ? new Date(p.captureTime) : null;
  return {
    iso: e?.iso,
    exposureTime: e?.exposureTime,
    focalLength: e?.focalLength,
    flash: e?.flash,
    hour: d ? d.getHours() : undefined,
  };
}

const ML_SCENE_TIMEOUT_MS = 2500;

export async function sceneFor(stats: ImageStats): Promise<SceneResult> {
  const rules = classifySceneRules(stats, exifHints(editorSession.photo));
  const useMl = await getSetting<boolean>("ml.enabled", true);
  if (!useMl || !editorSession.proxy) return rules;
  try {
    // CLIP refines the rule-based scene, but never blocks suggestions for long:
    // on first use the model is still downloading, so fall back to rules after
    // a short wait (the download continues and later calls use the cache).
    const ml = await Promise.race([
      classifySceneMl(editorSession.proxy),
      new Promise<null>(r => setTimeout(() => r(null), ML_SCENE_TIMEOUT_MS)),
    ]);
    return ml ? combineSceneResults(rules, ml) : rules;
  } catch {
    return rules;
  }
}

/* ----------------------------------------------------------- auto enhance */

export function runAutoEnhance(): GhostEdit | null {
  const st = useDevelop.getState();
  const stats = currentStats();
  if (!stats) return null;
  const taste = useTaste.getState();
  const res = autoEnhance(stats, st.stack, {
    bias: taste.enabled ? getSliderBias(taste.model) : undefined,
    faceBox: stats.skinBox ?? undefined,
  });
  const groups = [...new Set(res.groups.map(g => g.group))] as EditGroup[];
  return {
    kind: "auto",
    label: "Auto enhance",
    base: cloneStack(st.stack),
    target: res.stack,
    amount: 1,
    groups: groups.length ? groups : ["basic"],
    why: res.groups.map(g => ({ group: g.group, why: g.why, confidence: g.confidence })),
    confidence: res.confidence,
    summary: res.groups.length ? `${res.groups.length} adjustment groups based on the histogram, white balance and noise estimate.` : "This photo already looks balanced; only minimal changes suggested.",
  };
}

/* --------------------------------------------------------- recommender */

export interface Recommendation {
  preset: Preset;
  amount: number;
  score: number;
  reason: string;
  tuneReason: string;
}

function skinHue(stats: ImageStats): number {
  if (stats.skinFraction < 0.01) return 0;
  const m = stats.labMeans.mids.mean;
  return (Math.atan2(m.b, m.a) * 180) / Math.PI;
}

export async function recommendPresets(userPresets: Preset[] = []): Promise<{ scene: SceneResult; items: Recommendation[] } | null> {
  const st = useDevelop.getState();
  const base = cloneStack(st.stack);
  const stats = currentStats(base);
  if (!stats) return null;
  const scene = await sceneFor(stats);
  const taste = useTaste.getState();
  const ranked: RankedPreset[] = rankPresets([...BUILTIN_PRESETS, ...userPresets], scene, stats, taste.enabled ? taste.model : undefined);
  const top = diversify(ranked, 6);
  const baseHue = skinHue(stats);
  const items: Recommendation[] = [];
  for (const r of top) {
    const tuned = await autoTuneAmount(async amount => {
      const px = currentPixels(160, applyPreset(base, r.preset, amount));
      if (!px) return { clipHigh: 0, clipLow: 0, skinHueShift: 0 };
      const s = computeImageStats(px.data, px.width, px.height);
      return { clipHigh: Math.max(0, s.clipHigh - stats.clipHigh), clipLow: Math.max(0, s.clipLow - stats.clipLow), skinHueShift: stats.skinFraction > 0.01 ? skinHue(s) - baseHue : 0 };
    });
    items.push({ preset: r.preset, amount: tuned.amount, score: r.score, reason: r.reason, tuneReason: tuned.reason });
  }
  return { scene, items };
}

export function ghostForPreset(p: Preset, amount: number, kind: "preset" | "recommend", why: { group: string; why: string }[] = []): GhostEdit {
  const st = useDevelop.getState();
  const base = cloneStack(st.stack);
  return {
    kind,
    label: `Preset: ${p.name}`,
    base,
    target: applyPreset(base, p, 1),
    amount,
    groups: p.groups.length ? p.groups : EDIT_GROUPS,
    why,
    confidence: 0.7,
    presetId: p.id,
    presetCategory: p.category,
  };
}

/* -------------------------------------------------------------- style match */

export async function styleMatchFrom(ref: PhotoRecord): Promise<GhostEdit | null> {
  const st = useDevelop.getState();
  const target = currentStats();
  if (!target) return null;
  const { stack: refStack } = await loadEdit(ref.id);
  const px = await batchEngine.renderPreview(ref, refStack, 384);
  const refStats = computeImageStats(px.data, px.width, px.height);
  const res = styleMatch(target, refStats, st.stack);
  return {
    kind: "style",
    label: `Style match: ${ref.fileName}`,
    base: cloneStack(st.stack),
    target: res.stack,
    amount: 1,
    groups: ["basic", "toneCurve", "colorGrading", "hsl"],
    why: res.reasons,
    confidence: 0.65,
    summary: "Matched tonal range, white balance and colour palette of the reference photo.",
  };
}

/* ------------------------------------------------------------ NL editing */

export async function buildAiRequest(prompt: string, scene?: SceneResult): Promise<AiRequest | null> {
  const st = useDevelop.getState();
  const px = currentPixels(640);
  if (!px) return null;
  const canvas = document.createElement("canvas");
  canvas.width = px.width;
  canvas.height = px.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
  let q = 0.82;
  let preview = canvas.toDataURL("image/jpeg", q);
  while (preview.length > 690_000 && q > 0.3) {
    q -= 0.15;
    preview = canvas.toDataURL("image/jpeg", q);
  }
  const stats = computeImageStats(px.data, px.width, px.height);
  const sc = scene ?? classifySceneRules(stats, exifHints(editorSession.photo));
  const aiStats: AiStats = {
    meanLuma: stats.meanLuma,
    p5: stats.p5,
    p50: stats.p50,
    p95: stats.p95,
    clipHigh: stats.clipHigh,
    clipLow: stats.clipLow,
    colorfulness: stats.colorfulness,
    skinFraction: stats.skinFraction,
    noiseSigma: stats.noiseSigma,
    wbTemp: stats.wbEstimate.temp,
    wbTint: stats.wbEstimate.tint,
    scene: sc.topScene,
    lighting: sc.topLighting,
  };
  return { prompt, preview, stats: aiStats, current: compactStack(st.stack) };
}

const GROUP_OF: Record<string, EditGroup> = {
  basic: "basic",
  parametric: "toneCurve",
  hsl: "hsl",
  colorGrading: "colorGrading",
  detail: "detail",
  effects: "optics",
};

export function ghostForSuggestion(prompt: string, sug: AiSuggestion, model: string): GhostEdit {
  const st = useDevelop.getState();
  const base = cloneStack(st.stack);
  const target = applySuggestion(base, sug);
  const groups = new Set<EditGroup>();
  for (const k of Object.keys(sug)) if (GROUP_OF[k]) groups.add(GROUP_OF[k]);
  return {
    kind: "nl",
    label: `“${prompt.length > 40 ? prompt.slice(0, 38) + "…" : prompt}”`,
    base,
    target,
    amount: 1,
    groups: groups.size ? [...groups] : EDIT_GROUPS,
    why: sug.reasons.map(r => ({ group: r.group, why: r.why })),
    confidence: sug.confidence,
    summary: sug.summary,
    model,
  };
}

/* --------------------------------------------------------- local fallback */

/**
 * Offline / rate-limited fallback for natural-language edits: maps common
 * phrases to deterministic adjustments so the feature degrades gracefully.
 */
export function localPromptSuggestion(prompt: string): AiSuggestion | null {
  const p = prompt.toLowerCase();
  const basic: Record<string, number> = {};
  const reasons: { group: string; why: string }[] = [];
  const st = useDevelop.getState().stack;
  const add = (k: keyof EditStack["basic"], d: number, why: string) => {
    basic[k] = (basic[k] ?? st.basic[k]) + d;
    reasons.push({ group: "basic", why });
  };
  if (/bright|lighter|lift/.test(p)) add("exposure", 0.4, "Raised exposure for a brighter image.");
  if (/dark|moody|dramatic/.test(p)) {
    add("exposure", -0.3, "Lowered exposure for a darker mood.");
    add("contrast", 15, "Added contrast for drama.");
  }
  if (/warm|golden|sunset/.test(p)) add("temp", 18, "Warmed the white balance.");
  if (/cool|cold|blue/.test(p)) add("temp", -18, "Cooled the white balance.");
  if (/vivid|vibrant|pop|punch/.test(p)) add("vibrance", 25, "Boosted vibrance.");
  if (/muted|faded|desaturat|film/.test(p)) add("saturation", -20, "Reduced saturation for a muted look.");
  if (/contrast/.test(p) && !/less contrast|low contrast/.test(p)) add("contrast", 20, "Increased contrast.");
  if (/soft|dreamy|less contrast|low contrast/.test(p)) add("contrast", -20, "Softened contrast.");
  if (/sharp|crisp|detail/.test(p)) add("texture", 20, "Enhanced fine texture.");
  if (/haz|fog|clear/.test(p)) add("dehaze", 20, "Removed haze.");
  if (/shadow/.test(p)) add("shadows", 30, "Opened up the shadows.");
  if (/highlight|sky/.test(p)) add("highlights", -30, "Recovered highlights.");
  if (!reasons.length) return null;
  return {
    basic,
    reasons,
    summary: "Offline interpretation of your request (cloud AI unavailable).",
    confidence: 0.45,
  } as AiSuggestion;
}

export async function userPresets(): Promise<Preset[]> {
  return db.presets.toArray();
}

export { rgbToHsl };

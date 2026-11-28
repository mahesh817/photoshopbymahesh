/**
 * AI prompt contract for natural-language editing (shared by server + client).
 * The LLM returns ABSOLUTE target values for a subset of controls. Output is
 * validated with zod, clamped to schema ranges, skin-protected and merged
 * onto the current stack as a ghost edit.
 */
import { z } from "zod";
import {
  BASIC_KEYS,
  BASIC_RANGES,
  clamp,
  cloneStack,
  EditStackSchema,
  HSL_CHANNELS,
  protectSkin,
  type EditStack,
} from "./editSchema";

export const AI_SYSTEM_PROMPT = `You are LumaAI's photo-editing assistant inside a non-destructive RAW/JPEG editor.
You receive: a downscaled preview of the photo AS CURRENTLY EDITED, measured image statistics, the current edit values, and the user's request.
Your job: choose ABSOLUTE target values for editor controls that fulfil the request while keeping the photo natural and printable.

Control semantics (Lightroom-like):
- basic.temp/tint: -100..100 relative white balance (+temp warmer, +tint magenta). basic.exposure: -5..5 EV.
- basic.contrast/highlights/shadows/whites/blacks/texture/clarity/dehaze/vibrance/saturation: -100..100.
- parametric.{highlights,lights,darks,shadows}: -100..100 regional tone curve.
- hsl.{hue,sat,lum}.{red,orange,yellow,green,aqua,blue,purple,magenta}: -100..100.
- colorGrading.{shadows,midtones,highlights,global}: {hue 0..360, sat 0..100, lum -100..100}; blending 0..100; balance -100..100.
- detail.sharpenAmount 0..150, detail.noiseReduction 0..100. effects.vignette -100..100 (negative darkens corners), effects.grain 0..100.

Rules:
1. Change only what the request needs; omit controls you keep as they are. Values are absolute targets, not deltas.
2. Keep skin natural: never move red/orange hue by more than ±15, orange saturation within ±30, midtone grading saturation ≤ 25 when people are present.
3. Protect highlights: if clipHigh is above 0.5%, do not raise exposure/whites without lowering highlights.
4. Prefer moderate values; extreme values (|v| > 70) need a clear reason.
5. Respond with ONLY one JSON object, no markdown fences, matching this shape:
{"summary": string, "confidence": number 0..1, "basic": {...}, "parametric": {...}, "hsl": {"hue": {...}, "sat": {...}, "lum": {...}}, "colorGrading": {...}, "detail": {...}, "effects": {...}, "reasons": [{"group": "basic"|"toneCurve"|"hsl"|"colorGrading"|"detail"|"optics", "why": string}]}`;

const n = z.number().finite();
const channelObj = z.object(Object.fromEntries(HSL_CHANNELS.map(c => [c, n.optional()])) as Record<(typeof HSL_CHANNELS)[number], z.ZodOptional<typeof n>>).partial();
const wheel = z.object({ hue: n.optional(), sat: n.optional(), lum: n.optional() });

export const AiSuggestionSchema = z.object({
  summary: z.string().max(400).default(""),
  confidence: n.min(0).max(1).default(0.6),
  basic: z
    .object(Object.fromEntries(BASIC_KEYS.map(k => [k, n.optional()])) as Record<(typeof BASIC_KEYS)[number], z.ZodOptional<typeof n>>)
    .partial()
    .optional(),
  parametric: z
    .object({ highlights: n.optional(), lights: n.optional(), darks: n.optional(), shadows: n.optional() })
    .optional(),
  hsl: z.object({ hue: channelObj.optional(), sat: channelObj.optional(), lum: channelObj.optional() }).optional(),
  colorGrading: z
    .object({
      shadows: wheel.optional(),
      midtones: wheel.optional(),
      highlights: wheel.optional(),
      global: wheel.optional(),
      blending: n.optional(),
      balance: n.optional(),
    })
    .optional(),
  detail: z.object({ sharpenAmount: n.optional(), noiseReduction: n.optional() }).optional(),
  effects: z.object({ vignette: n.optional(), grain: n.optional() }).optional(),
  reasons: z
    .array(z.object({ group: z.string().max(40), why: z.string().max(400) }))
    .max(12)
    .default([]),
});
export type AiSuggestion = z.infer<typeof AiSuggestionSchema>;

/** Statistics sent alongside the preview (never the original). */
export const AiStatsSchema = z.object({
  meanLuma: n,
  p5: n,
  p50: n,
  p95: n,
  clipHigh: n,
  clipLow: n,
  colorfulness: n,
  skinFraction: n,
  noiseSigma: n,
  wbTemp: n,
  wbTint: n,
  scene: z.string().max(40),
  lighting: z.string().max(40),
});
export type AiStats = z.infer<typeof AiStatsSchema>;

export const AiRequestSchema = z.object({
  prompt: z.string().min(2).max(600),
  /** JPEG data URL of a ≤768px preview */
  preview: z
    .string()
    .max(700_000)
    .regex(/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/),
  stats: AiStatsSchema,
  current: z.record(z.string(), z.unknown()),
});
export type AiRequest = z.infer<typeof AiRequestSchema>;

/** Compact representation of the current stack for the prompt. */
export function compactStack(s: EditStack): Record<string, unknown> {
  const nz = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).filter(([, v]) => Math.abs(v) > 0.001));
  const ch = (a: number[]) => nz(Object.fromEntries(HSL_CHANNELS.map((c, i) => [c, a[i]])));
  return {
    basic: nz(s.basic as unknown as Record<string, number>),
    parametric: nz({
      highlights: s.toneCurve.parametric.highlights,
      lights: s.toneCurve.parametric.lights,
      darks: s.toneCurve.parametric.darks,
      shadows: s.toneCurve.parametric.shadows,
    }),
    hsl: { hue: ch(s.hsl.hue), sat: ch(s.hsl.sat), lum: ch(s.hsl.lum) },
    colorGrading: s.colorGrading,
    detail: { sharpenAmount: s.detail.sharpen.amount, noiseReduction: s.detail.nr.luma },
    effects: { vignette: s.optics.vignette.amount, grain: s.optics.grain.amount },
  };
}

/** Extract the outermost JSON object from model text (handles fences/prose). */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf("{");
    const b = t.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error("No JSON object in model output");
  }
}

export function validateSuggestion(raw: unknown): { ok: true; value: AiSuggestion } | { ok: false; error: string } {
  const r = AiSuggestionSchema.safeParse(raw);
  if (r.success) return { ok: true, value: r.data };
  return { ok: false, error: r.error.issues.slice(0, 6).map(i => `${i.path.join(".")}: ${i.message}`).join("; ") };
}

/** Merge a validated suggestion onto a stack with clamping + skin protection. */
export function applySuggestion(base: EditStack, sug: AiSuggestion, opts: { skinProtect?: number } = {}): EditStack {
  const s = cloneStack(base);
  if (sug.basic) {
    for (const k of BASIC_KEYS) {
      const v = sug.basic[k];
      if (typeof v === "number") s.basic[k] = clamp(v, BASIC_RANGES[k].min, BASIC_RANGES[k].max);
    }
  }
  if (sug.parametric) {
    for (const k of ["highlights", "lights", "darks", "shadows"] as const) {
      const v = sug.parametric[k];
      if (typeof v === "number") s.toneCurve.parametric[k] = clamp(v, -100, 100);
    }
  }
  if (sug.hsl) {
    for (const g of ["hue", "sat", "lum"] as const) {
      const o = sug.hsl[g];
      if (!o) continue;
      HSL_CHANNELS.forEach((c, i) => {
        const v = o[c];
        if (typeof v === "number") s.hsl[g][i] = clamp(v, -100, 100);
      });
    }
  }
  if (sug.colorGrading) {
    for (const w of ["shadows", "midtones", "highlights", "global"] as const) {
      const o = sug.colorGrading[w];
      if (!o) continue;
      if (typeof o.hue === "number") s.colorGrading[w].hue = ((o.hue % 360) + 360) % 360;
      if (typeof o.sat === "number") s.colorGrading[w].sat = clamp(o.sat, 0, 100);
      if (typeof o.lum === "number") s.colorGrading[w].lum = clamp(o.lum, -100, 100);
    }
    if (typeof sug.colorGrading.blending === "number") s.colorGrading.blending = clamp(sug.colorGrading.blending, 0, 100);
    if (typeof sug.colorGrading.balance === "number") s.colorGrading.balance = clamp(sug.colorGrading.balance, -100, 100);
  }
  if (sug.detail) {
    if (typeof sug.detail.sharpenAmount === "number") s.detail.sharpen.amount = clamp(sug.detail.sharpenAmount, 0, 150);
    if (typeof sug.detail.noiseReduction === "number") s.detail.nr.luma = clamp(sug.detail.noiseReduction, 0, 100);
  }
  if (sug.effects) {
    if (typeof sug.effects.vignette === "number") s.optics.vignette.amount = clamp(sug.effects.vignette, -100, 100);
    if (typeof sug.effects.grain === "number") s.optics.grain.amount = clamp(sug.effects.grain, 0, 100);
  }
  s.meta = { source: "ai-suggestion", createdAt: Date.now(), aiEdited: true };
  return protectSkin(EditStackSchema.parse(s), opts.skinProtect ?? 1);
}

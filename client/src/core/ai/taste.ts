import { z } from "zod";
import { EditStackSchema, cloneStack, type EditStack } from "@shared/editSchema";

export interface TasteEvent { t: number; kind: "accept" | "reject" | "modify"; source: "auto-enhance" | "preset" | "nl-edit" | "style-match" | "recommendation"; presetId?: string; category?: string; deltas?: Record<string, number>; suggested?: Record<string, number>; amount?: number }
export interface TasteModel { version: 1; sliderBias: Record<string, { mean: number; n: number }>; presetAffinity: Record<string, number>; categoryAffinity: Record<string, number>; acceptRate: { accepted: number; rejected: number; modified: number }; amountPreference: { mean: number; n: number }; updatedAt: number }
const EventSchema = z.object({ t: z.number().finite(), kind: z.enum(["accept", "reject", "modify"]), source: z.enum(["auto-enhance", "preset", "nl-edit", "style-match", "recommendation"]), presetId: z.string().optional(), category: z.string().optional(), deltas: z.record(z.string(), z.number()).optional(), suggested: z.record(z.string(), z.number()).optional(), amount: z.number().optional() });
const ModelSchema = z.object({ version: z.literal(1), sliderBias: z.record(z.string(), z.object({ mean: z.number(), n: z.number().int().nonnegative() })), presetAffinity: z.record(z.string(), z.number()), categoryAffinity: z.record(z.string(), z.number()), acceptRate: z.object({ accepted: z.number().nonnegative(), rejected: z.number().nonnegative(), modified: z.number().nonnegative() }), amountPreference: z.object({ mean: z.number(), n: z.number().int().nonnegative() }), updatedAt: z.number() });
const copy = (model: TasteModel): TasteModel => JSON.parse(JSON.stringify(model)) as TasteModel;
export function emptyTasteModel(): TasteModel { return { version: 1, sliderBias: {}, presetAffinity: {}, categoryAffinity: {}, acceptRate: { accepted: 0, rejected: 0, modified: 0 }, amountPreference: { mean: 0.75, n: 0 }, updatedAt: Date.now() }; }
export function updateTaste(model: TasteModel, event: TasteEvent): TasteModel {
  const e = EventSchema.parse(event), out = copy(model); out.updatedAt = e.t;
  if (e.kind === "accept") out.acceptRate.accepted++; else if (e.kind === "reject") out.acceptRate.rejected++; else out.acceptRate.modified++;
  const signal = e.kind === "accept" ? 1 : e.kind === "reject" ? -1 : 0.5;
  if (e.presetId) out.presetAffinity[e.presetId] = (out.presetAffinity[e.presetId] ?? 0) * 0.98 + signal;
  if (e.category) out.categoryAffinity[e.category] = (out.categoryAffinity[e.category] ?? 0) * 0.98 + signal;
  for (const [key, value] of Object.entries(e.deltas ?? {})) { const prior = out.sliderBias[key] ?? { mean: 0, n: 0 }; const rate = Math.max(0.05, 1 / (prior.n + 1)); out.sliderBias[key] = { mean: prior.mean + rate * (value - prior.mean), n: prior.n + 1 }; }
  if (e.amount !== undefined && Number.isFinite(e.amount)) { const amount = Math.min(1, Math.max(0, e.amount)); const p = out.amountPreference; out.amountPreference = { mean: p.mean + Math.max(0.05, 1 / (p.n + 1)) * (amount - p.mean), n: p.n + 1 }; }
  return out;
}
export function getSliderBias(model: TasteModel): Record<string, number> { return Object.fromEntries(Object.entries(model.sliderBias).filter(([, v]) => v.n >= 2).map(([k, v]) => [k, v.mean * v.n / (v.n + 3)])); }
export function applyTasteToStack(stack: EditStack, model: TasteModel, weight = 1): EditStack {
  const out = cloneStack(stack), w = Math.max(0, Math.min(1, weight)), biases = getSliderBias(model);
  for (const [key, value] of Object.entries(biases)) { const parts = key.split("."); if (parts.length !== 2) continue; const group = out[parts[0] as keyof EditStack]; if (!group || typeof group !== "object") continue; const current = (group as Record<string, unknown>)[parts[1]]; if (typeof current === "number") (group as Record<string, unknown>)[parts[1]] = current + value * w; }
  return EditStackSchema.parse(out);
}
export function tasteSummary(model: TasteModel): string[] { const lines = [`Accepted ${model.acceptRate.accepted}, rejected ${model.acceptRate.rejected}, modified ${model.acceptRate.modified}.`]; const biases = getSliderBias(model); for (const [key, value] of Object.entries(biases).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 5)) lines.push(`${key}: ${value >= 0 ? "+" : ""}${value.toFixed(2)} preferred.`); if (model.amountPreference.n) lines.push(`Preferred preset amount: ${(model.amountPreference.mean * 100).toFixed(0)}%.`); return lines; }
export function serializeTaste(model: TasteModel): string { return JSON.stringify(ModelSchema.parse(model)); }
export function deserializeTaste(value: unknown): TasteModel { const parsed = typeof value === "string" ? (() => { try { return JSON.parse(value) as unknown; } catch { return null; } })() : value; const result = ModelSchema.safeParse(parsed); return result.success ? result.data : emptyTasteModel(); }

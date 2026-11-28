import { z } from "zod";
import { EDIT_GROUPS } from "@shared/editSchema";
import { PRESET_CATEGORIES, type Preset } from "./types";

const categorySchema = z.enum(PRESET_CATEGORIES);
const groupSchema = z.enum(EDIT_GROUPS);

export const PresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: categorySchema,
  tags: z.array(z.string()).default([]),
  description: z.string().default(""),
  groups: z.array(groupSchema).default([]),
  mode: z.enum(["relative", "absolute"]).default("relative"),
  values: z.record(z.string(), z.unknown()).default({}),
  sceneAffinity: z.record(z.string(), z.number()).default({}),
  lightingAffinity: z.record(z.string(), z.number()).default({}),
  builtIn: z.boolean().default(false),
  createdAt: z.number().default(0),
  thumbnail: z.string().optional(),
});

export const PresetFileSchema = z.object({
  format: z.literal("lumaai-presets"),
  version: z.literal(1),
  presets: z.array(PresetSchema),
});

const ImportPresetSchema = PresetSchema.extend({ category: categorySchema.optional() });
type PresetFile = z.infer<typeof PresetFileSchema>;

const createUserId = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return `user:${crypto.randomUUID()}`;
  return `user:${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

export function exportPresetsJson(presets: Preset[]): string {
  const parsed = PresetFileSchema.parse({ format: "lumaai-presets", version: 1, presets });
  return JSON.stringify(parsed, null, 2);
}

export function importPresetsJson(text: string): { presets: Preset[]; errors: string[] } {
  const errors: string[] = [];
  let input: unknown;
  try {
    input = JSON.parse(text) as unknown;
  } catch (error) {
    return { presets: [], errors: [`Invalid JSON: ${error instanceof Error ? error.message : "parse failed"}`] };
  }
  if (!input || typeof input !== "object") return { presets: [], errors: ["Preset file must be a JSON object."] };
  const doc = input as Record<string, unknown>;
  if (doc.format !== "lumaai-presets") errors.push("Expected format \"lumaai-presets\".");
  if (doc.version !== 1) errors.push("Expected preset file version 1.");
  if (!Array.isArray(doc.presets)) return { presets: [], errors: [...errors, "Preset file must contain a presets array."] };

  const presets: Preset[] = [];
  for (const [index, value] of doc.presets.entries()) {
    const result = ImportPresetSchema.safeParse(value);
    if (!result.success) {
      errors.push(`Preset ${index + 1}: ${result.error.message}`);
      continue;
    }
    const parsed = result.data;
    const preset: Preset = {
      id: createUserId(),
      name: parsed.name,
      category: parsed.category ?? "User",
      tags: parsed.tags,
      description: parsed.description,
      groups: parsed.groups,
      mode: parsed.mode,
      values: parsed.values as Preset["values"],
      sceneAffinity: parsed.sceneAffinity,
      lightingAffinity: parsed.lightingAffinity,
      builtIn: false,
      createdAt: parsed.createdAt,
      ...(parsed.thumbnail === undefined ? {} : { thumbnail: parsed.thumbnail }),
    };
    presets.push(preset);
  }
  return { presets, errors };
}

export type { PresetFile };

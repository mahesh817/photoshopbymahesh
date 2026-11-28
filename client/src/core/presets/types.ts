import type { EditGroup, EditStack } from "@shared/editSchema";
import type { LightingLabel, SceneLabel } from "../ai/labels";

export const PRESET_CATEGORIES = [
  "Portrait",
  "Landscape",
  "Street",
  "Film",
  "B&W",
  "Moody",
  "Bright & Airy",
  "Cinematic",
  "Food",
  "Night",
  "Travel",
  "Product",
  "User",
] as const;
export type PresetCategory = (typeof PRESET_CATEGORIES)[number];

/** Recursive partial used for preset values. Arrays are replaced wholesale. */
export type DeepPartial<T> = T extends (infer U)[]
  ? U[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

export interface Preset {
  id: string;
  name: string;
  category: PresetCategory;
  tags: string[];
  description: string;
  /** Groups this preset touches (only these are changed when applied). */
  groups: EditGroup[];
  /**
   * relative: numeric values are ADDED to the photo's current values
   *           (curves are composed on top of the current curve);
   * absolute: numeric values REPLACE the current values (Lightroom-style).
   */
  mode: "relative" | "absolute";
  values: DeepPartial<EditStack>;
  /** 0..1 affinity per scene/lighting used by the recommender. */
  sceneAffinity: Partial<Record<SceneLabel, number>>;
  lightingAffinity: Partial<Record<LightingLabel, number>>;
  builtIn: boolean;
  createdAt: number;
  /** optional user thumbnail (data URL) */
  thumbnail?: string;
}

/** Shared scene and lighting vocabularies used by classifiers, presets and the recommender. */
export const SCENE_LABELS = [
  "portrait",
  "landscape",
  "night",
  "food",
  "architecture",
  "street",
  "product",
  "pet",
  "sports",
  "macro",
  "event",
  "travel",
] as const;
export type SceneLabel = (typeof SCENE_LABELS)[number];

export const LIGHTING_LABELS = [
  "golden-hour",
  "overcast",
  "harsh-midday",
  "indoor-tungsten",
  "low-light",
  "blue-hour",
  "studio",
] as const;
export type LightingLabel = (typeof LIGHTING_LABELS)[number];

/** Natural-language prompts used for CLIP zero-shot classification. */
export const SCENE_PROMPTS: Record<SceneLabel, string> = {
  portrait: "a portrait photo of a person",
  landscape: "a landscape photo of nature, mountains, sea or fields",
  night: "a photo taken at night with city lights",
  food: "a close-up photo of food on a plate",
  architecture: "a photo of a building or architecture",
  street: "a street photography photo of people in a city",
  product: "a product photo on a clean background",
  pet: "a photo of a pet dog or cat",
  sports: "a sports action photo",
  macro: "a macro photo of a flower or insect",
  event: "a photo of a wedding, party or concert",
  travel: "a travel photo of a famous place",
};

export const LIGHTING_PROMPTS: Record<LightingLabel, string> = {
  "golden-hour": "a photo in warm golden hour sunlight",
  overcast: "a photo on a cloudy overcast day with soft light",
  "harsh-midday": "a photo in harsh midday sun with strong shadows",
  "indoor-tungsten": "an indoor photo under warm tungsten lamps",
  "low-light": "a dark low light photo",
  "blue-hour": "a photo at blue hour twilight",
  studio: "a studio photo with controlled lighting",
};

export type SceneScores = Record<SceneLabel, number>;
export type LightingScores = Record<LightingLabel, number>;

export interface SceneResult {
  scene: SceneScores;
  lighting: LightingScores;
  topScene: SceneLabel;
  topLighting: LightingLabel;
  /** "ml" when produced by the on-device model, "rules" for the heuristic fallback */
  method: "ml" | "rules";
  /** optional image embedding (L2-normalized) from the ML model */
  embedding?: number[];
}

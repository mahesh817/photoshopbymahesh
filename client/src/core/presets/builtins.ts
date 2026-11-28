import type { EditGroup, EditStack, Point } from "@shared/editSchema";
import type { LightingLabel, SceneLabel } from "../ai/labels";
import type { DeepPartial, Preset, PresetCategory } from "./types";

const curve = (points: Point[]): Point[] => points;
const identityLift: Point[] = curve([
  { x: 0, y: 0.035 },
  { x: 0.2, y: 0.19 },
  { x: 0.5, y: 0.51 },
  { x: 0.78, y: 0.8 },
  { x: 1, y: 0.98 },
]);
const softCurve: Point[] = curve([
  { x: 0, y: 0.025 },
  { x: 0.22, y: 0.22 },
  { x: 0.5, y: 0.53 },
  { x: 0.8, y: 0.83 },
  { x: 1, y: 0.975 },
]);
const punchCurve: Point[] = curve([
  { x: 0, y: 0 },
  { x: 0.18, y: 0.12 },
  { x: 0.5, y: 0.54 },
  { x: 0.82, y: 0.9 },
  { x: 1, y: 1 },
]);

const sceneFor = (category: PresetCategory): Partial<Record<SceneLabel, number>> => {
  const scene: Partial<Record<SceneLabel, number>> = {};
  const map: Record<PresetCategory, SceneLabel> = {
    Portrait: "portrait", Landscape: "landscape", Street: "street", Film: "event", "B&W": "street",
    Moody: "portrait", "Bright & Airy": "portrait", Cinematic: "event", Food: "food", Night: "night",
    Travel: "travel", Product: "product", User: "portrait",
  };
  scene[map[category]] = 0.94;
  return scene;
};

const lightFor = (category: PresetCategory): Partial<Record<LightingLabel, number>> => {
  const lighting: Partial<Record<LightingLabel, number>> = {};
  const map: Record<PresetCategory, LightingLabel> = {
    Portrait: "golden-hour", Landscape: "overcast", Street: "harsh-midday", Film: "overcast", "B&W": "overcast",
    Moody: "low-light", "Bright & Airy": "overcast", Cinematic: "blue-hour", Food: "indoor-tungsten",
    Night: "low-light", Travel: "golden-hour", Product: "studio", User: "studio",
  };
  lighting[map[category]] = 0.9;
  return lighting;
};

const groups = (...items: EditGroup[]): EditGroup[] => items;

function recipe(category: PresetCategory, variant: number): { groups: EditGroup[]; values: DeepPartial<EditStack> } {
  const n = variant - 2;
  const commonBasic = { exposure: n * 0.04, contrast: n * 2, saturation: n * 2 };
  switch (category) {
    case "Portrait":
      return {
        groups: groups("basic", "hsl", "colorGrading", "optics", "toneCurve"),
        values: {
          basic: { exposure: 0.12 + commonBasic.exposure, contrast: 4 + commonBasic.contrast, highlights: -12, shadows: 14, temp: 4, tint: 2, texture: -5, clarity: -4, saturation: 5 + commonBasic.saturation },
          hsl: { hue: [0, 0, 0, 0, 0, 0, 0, 0], sat: [2, 4, 1, -3, -2, -2, 0, 1], lum: [3, 7, 3, 0, 0, 0, 1, 2] },
          colorGrading: { midtones: { hue: 28, sat: 7, lum: 2 }, highlights: { hue: 38, sat: 4, lum: 2 }, balance: 8 },
          optics: { vignette: { amount: -12, midpoint: 48, feather: 70 }, grain: { amount: 4, size: 22, roughness: 38 } },
          toneCurve: { rgb: softCurve },
        },
      };
    case "Landscape":
      return {
        groups: groups("basic", "hsl", "colorGrading", "detail", "toneCurve"),
        values: {
          basic: { exposure: 0.08 + commonBasic.exposure, contrast: 12 + commonBasic.contrast, highlights: -14, shadows: 10, whites: 8, blacks: -3, temp: 2, vibrance: 18, saturation: 3 + commonBasic.saturation, clarity: 10, dehaze: 8 },
          hsl: { hue: [0, 0, -2, 2, 3, -3, 0, 0], sat: [3, 8, 10, 5, 8, 12, 4, 5], lum: [0, 2, 3, 2, 3, -2, 1, 1] },
          colorGrading: { shadows: { hue: 205, sat: 4, lum: -1 }, highlights: { hue: 46, sat: 6, lum: 3 }, balance: 10 },
          detail: { sharpen: { amount: 24, radius: 1.1, detail: 28, masking: 20 } },
          toneCurve: { rgb: punchCurve },
        },
      };
    case "Street":
      return {
        groups: groups("basic", "detail", "optics", "toneCurve", "hsl"),
        values: {
          basic: { exposure: 0.02 + commonBasic.exposure, contrast: 15 + commonBasic.contrast, highlights: -18, shadows: 7, blacks: -5, texture: 12, clarity: 8, dehaze: 3, saturation: -5 + commonBasic.saturation },
          hsl: { hue: [0, 0, -3, 2, 0, -2, 0, 1], sat: [-2, 2, -2, -4, -5, -4, 0, -2], lum: [0, 2, -1, 0, 0, -2, 1, 0] },
          detail: { sharpen: { amount: 30, radius: 1.2, detail: 32, masking: 10 } },
          optics: { vignette: { amount: -16, midpoint: 42, feather: 62 }, grain: { amount: 11, size: 28, roughness: 58 } },
          toneCurve: { rgb: punchCurve },
        },
      };
    case "Film":
      return {
        groups: groups("basic", "toneCurve", "colorGrading", "optics", "hsl"),
        values: {
          basic: { exposure: 0.04 + commonBasic.exposure, contrast: -6 + commonBasic.contrast, highlights: -10, shadows: 11, blacks: 7, temp: 3, saturation: -8 + commonBasic.saturation },
          toneCurve: { rgb: identityLift, r: softCurve, g: softCurve, b: softCurve },
          colorGrading: { shadows: { hue: 205, sat: 7, lum: -2 }, midtones: { hue: 34, sat: 4, lum: 1 }, highlights: { hue: 42, sat: 8, lum: 2 }, blending: 55, balance: 5 },
          optics: { grain: { amount: 18, size: 30, roughness: 62 }, vignette: { amount: -10, midpoint: 50, feather: 65 } },
          hsl: { sat: [-3, -4, -5, -4, -5, -5, -2, -3] },
        },
      };
    case "B&W":
      return {
        groups: groups("basic", "hsl", "toneCurve", "detail", "optics", "colorGrading"),
        values: {
          basic: { exposure: 0.05 + commonBasic.exposure, contrast: 18 + commonBasic.contrast, highlights: -16, shadows: 12, whites: 5, blacks: -8, clarity: 8, saturation: -100 },
          hsl: { sat: [-100, -100, -100, -100, -100, -100, -100, -100], lum: [5, 3, 2, 0, -2, -5, 1, 2] },
          toneCurve: { rgb: punchCurve },
          detail: { sharpen: { amount: 22, radius: 1.15, detail: 30, masking: 18 } },
          optics: { grain: { amount: 20, size: 32, roughness: 64 }, vignette: { amount: -14, midpoint: 48, feather: 65 } },
          colorGrading: { shadows: { hue: 210, sat: 2, lum: -2 }, highlights: { hue: 42, sat: 2, lum: 2 }, blending: 50, balance: 0 },
        },
      };
    case "Moody":
      return {
        groups: groups("basic", "hsl", "colorGrading", "optics", "toneCurve"),
        values: {
          basic: { exposure: -0.16 + commonBasic.exposure, contrast: 10 + commonBasic.contrast, highlights: -22, shadows: -8, blacks: -12, temp: -3, tint: -2, saturation: -12 + commonBasic.saturation, dehaze: 4, clarity: 3 },
          hsl: { hue: [0, -2, -5, -8, -4, 4, 2, 0], sat: [-3, -5, -8, -12, -15, -8, -4, -6], lum: [-2, 0, -3, -6, -4, -3, -1, -2] },
          colorGrading: { shadows: { hue: 188, sat: 10, lum: -5 }, midtones: { hue: 28, sat: 4, lum: -2 }, highlights: { hue: 48, sat: 5, lum: 0 }, balance: -12 },
          optics: { vignette: { amount: -22, midpoint: 42, feather: 58, highlights: 12 }, grain: { amount: 8, size: 25, roughness: 55 } },
          toneCurve: { rgb: identityLift },
        },
      };
    case "Bright & Airy":
      return {
        groups: groups("basic", "toneCurve", "hsl", "colorGrading"),
        values: {
          basic: { exposure: 0.28 + commonBasic.exposure, contrast: -8 + commonBasic.contrast, highlights: -8, shadows: 21, whites: 8, blacks: 7, temp: 5, tint: 2, saturation: 4 + commonBasic.saturation, clarity: -5 },
          toneCurve: { rgb: identityLift },
          hsl: { hue: [0, 1, 2, 0, 0, -1, 0, 1], sat: [0, 2, 3, 1, 3, 2, 1, 2], lum: [5, 8, 7, 5, 4, 3, 5, 5] },
          colorGrading: { highlights: { hue: 42, sat: 4, lum: 6 }, midtones: { hue: 35, sat: 3, lum: 3 }, blending: 60, balance: 12 },
        },
      };
    case "Cinematic":
      return {
        groups: groups("basic", "colorGrading", "toneCurve", "hsl", "optics"),
        values: {
          basic: { exposure: -0.04 + commonBasic.exposure, contrast: 12 + commonBasic.contrast, highlights: -18, shadows: -5, blacks: -10, temp: 2, saturation: -6 + commonBasic.saturation, clarity: 5, dehaze: 3 },
          colorGrading: { shadows: { hue: 198, sat: 13, lum: -4 }, midtones: { hue: 28, sat: 5, lum: 0 }, highlights: { hue: 34, sat: 15, lum: 3 }, blending: 48, balance: -8 },
          toneCurve: { rgb: punchCurve },
          hsl: { sat: [-2, 0, -4, -7, -6, -5, -2, -3], lum: [0, 1, -1, -2, -1, -3, 0, 0] },
          optics: { vignette: { amount: -15, midpoint: 46, feather: 68 }, grain: { amount: 9, size: 24, roughness: 52 } },
        },
      };
    case "Food":
      return {
        groups: groups("basic", "hsl", "detail", "colorGrading", "toneCurve"),
        values: {
          basic: { exposure: 0.2 + commonBasic.exposure, contrast: 8 + commonBasic.contrast, highlights: -12, shadows: 8, whites: 5, temp: 8, tint: 2, texture: 10, clarity: 5, vibrance: 14, saturation: 4 + commonBasic.saturation },
          hsl: { hue: [0, 1, 3, -2, 0, -2, 0, 1], sat: [5, 8, 12, 5, 2, -2, 0, 2], lum: [3, 5, 4, 2, 1, 0, 1, 2] },
          detail: { sharpen: { amount: 28, radius: 1.1, detail: 26, masking: 12 } },
          colorGrading: { highlights: { hue: 42, sat: 8, lum: 3 }, midtones: { hue: 32, sat: 6, lum: 2 }, balance: 10 },
          toneCurve: { rgb: softCurve },
        },
      };
    case "Night":
      return {
        groups: groups("basic", "colorGrading", "detail", "optics", "toneCurve"),
        values: {
          basic: { exposure: 0.1 + commonBasic.exposure, contrast: 16 + commonBasic.contrast, highlights: -22, shadows: 12, blacks: -8, temp: -8, tint: 3, saturation: -4 + commonBasic.saturation, dehaze: 8, clarity: 3 },
          colorGrading: { shadows: { hue: 220, sat: 14, lum: -3 }, midtones: { hue: 205, sat: 5, lum: 0 }, highlights: { hue: 42, sat: 11, lum: 2 }, blending: 42, balance: -10 },
          detail: { sharpen: { amount: 12, radius: 1, detail: 18, masking: 35 }, nr: { luma: 22, chroma: 18, detail: 58 } },
          optics: { grain: { amount: 5, size: 20, roughness: 45 }, vignette: { amount: -18, midpoint: 45, feather: 72 } },
          toneCurve: { rgb: punchCurve },
        },
      };
    case "Travel":
      return {
        groups: groups("basic", "hsl", "detail", "colorGrading", "toneCurve"),
        values: {
          basic: { exposure: 0.15 + commonBasic.exposure, contrast: 8 + commonBasic.contrast, highlights: -10, shadows: 10, whites: 6, blacks: -2, temp: 3, vibrance: 15, saturation: 3 + commonBasic.saturation, clarity: 8, dehaze: 5 },
          hsl: { hue: [0, 1, -1, 2, 2, -2, 0, 1], sat: [2, 6, 7, 5, 7, 8, 3, 4], lum: [1, 3, 3, 2, 2, -1, 1, 1] },
          detail: { sharpen: { amount: 24, radius: 1.1, detail: 25, masking: 20 } },
          colorGrading: { shadows: { hue: 205, sat: 4, lum: 0 }, highlights: { hue: 43, sat: 7, lum: 3 }, balance: 8 },
          toneCurve: { rgb: softCurve },
        },
      };
    case "Product":
      return {
        groups: groups("basic", "detail", "hsl", "toneCurve"),
        values: {
          basic: { exposure: 0.1 + commonBasic.exposure, contrast: 10 + commonBasic.contrast, highlights: -15, shadows: 5, whites: 5, blacks: -2, texture: 12, clarity: 12, saturation: -2 + commonBasic.saturation },
          detail: { sharpen: { amount: 34, radius: 1.15, detail: 35, masking: 28 }, nr: { luma: 4, chroma: 5, detail: 55 } },
          hsl: { sat: [1, 1, 1, 1, 1, 1, 1, 1], lum: [1, 2, 1, 1, 1, 1, 1, 1] },
          toneCurve: { rgb: punchCurve },
        },
      };
    default:
      return { groups: groups("basic"), values: { basic: commonBasic } };
  }
}

const names: Record<Exclude<PresetCategory, "User">, string[]> = {
  Portrait: ["Sunlit Skin", "Velvet Portrait", "Window Softness", "Copper Glow", "Quiet Portrait"],
  Landscape: ["Open Horizon", "Verdant Detail", "Mountain Air", "Coastal Clarity", "Field After Rain"],
  Street: ["Sidewalk Pulse", "Concrete Stories", "Passing Light", "Urban Grain", "Crosswalk Contrast"],
  Film: ["Amber Negative", "Dusty Contact", "Rainy Projection", "Soft Halation", "Late Reel"],
  "B&W": ["Silver Morning", "Graphite Street", "Linen Monochrome", "Deep Charcoal", "Quiet Silver"],
  Moody: ["Moss and Shadow", "Velvet Dusk", "Rain Glass", "Blue Room", "Low Tide"],
  "Bright & Airy": ["Milk Glass", "Cloud Paper", "Apricot Haze", "Morning Linen", "Pastel Drift"],
  Cinematic: ["Neon Tension", "Copper Teal", "Wide Screen", "Afterglow Scene", "Night Passage"],
  Food: ["Warm Table", "Market Harvest", "Citrus Plate", "Baker's Window", "Spice and Steam"],
  Night: ["Blue Hour City", "After Midnight", "Electric Rain", "Moonlit Road", "Quiet Neon"],
  Travel: ["Postcard Sun", "Roaming Colors", "Atlas Light", "Wanderlust", "Far Shore"],
  Product: ["Clean Shelf", "Softbox Neutral", "Studio Crisp", "Catalog White", "Object Focus"],
};

const descriptions: Record<Exclude<PresetCategory, "User">, string> = {
  Portrait: "A gentle portrait treatment with luminous skin, controlled highlights, and a soft polished finish.",
  Landscape: "A clear, dimensional outdoor look that opens shadows, enriches natural color, and holds sky detail.",
  Street: "A tactile urban treatment with crisp texture, restrained color, and expressive contrast.",
  Film: "A softly faded analog-inspired look with lifted blacks, warm highlights, and visible fine grain.",
  "B&W": "A rich monochrome conversion with sculpted contrast, nuanced luminance, and tasteful grain.",
  Moody: "A dusky, desaturated look with cool shadows, deep blacks, and a quietly atmospheric palette.",
  "Bright & Airy": "A light pastel finish with open shadows, lifted tones, gentle warmth, and an airy curve.",
  Cinematic: "A wide-screen color grade with teal-leaning shadows, warm highlights, and controlled drama.",
  Food: "A warm appetizing treatment that gives ingredients texture, color separation, and inviting highlights.",
  Night: "A clean low-light treatment with cool shadows, glowing highlights, reduced noise, and subtle vignette.",
  Travel: "A versatile journey-ready look with lively natural color, readable shadows, and crisp atmosphere.",
  Product: "A clean studio finish with neutral color, precise detail, restrained saturation, and polished contrast.",
};

const categories = (Object.keys(names) as Exclude<PresetCategory, "User">[]);

function makeBuiltin(category: Exclude<PresetCategory, "User">, variant: number): Preset {
  const title = names[category][variant];
  const recipeResult = recipe(category, variant);
  const slug = `${category.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return {
    id: `builtin:${slug}`,
    name: title,
    category,
    description: descriptions[category],
    tags: [category.toLowerCase().replace(/&/g, "and"), title.toLowerCase(), "original", "photo look"],
    groups: recipeResult.groups,
    mode: "relative",
    values: recipeResult.values,
    sceneAffinity: sceneFor(category),
    lightingAffinity: lightFor(category),
    builtIn: true,
    createdAt: 0,
  };
}

export const BUILTIN_PRESETS: Preset[] = categories.flatMap(category =>
  [0, 1, 2, 3, 4].map(variant => makeBuiltin(category, variant)),
);

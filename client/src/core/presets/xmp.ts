import type { DeepPartial, Preset } from "./types";
import { EDIT_GROUPS, type EditGroup, type EditStack, type Point } from "@shared/editSchema";

const ignoredKeys = new Set([
  "Version", "ProcessVersion", "PresetType", "UUID", "SupportsAmount", "HasSettings", "CameraProfile",
  "RawFileName", "InternalName", "Group", "SortName", "CreatedBy", "CompatibleSchema", "Cluster", "SupportsVignette",
]);
const channels = ["Red", "Orange", "Yellow", "Green", "Aqua", "Blue", "Purple", "Magenta"] as const;
const channelIndex = Object.fromEntries(channels.map((name, index) => [name, index]));
const xmlDecode = (value: string): string => value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

function collectValues(xml: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  const add = (key: string, value: string): void => {
    const list = result.get(key) ?? [];
    list.push(xmlDecode(value.trim()));
    result.set(key, list);
  };
  const attr = /(?:^|\s)(crs:[A-Za-z0-9]+)\s*=\s*("[\s\S]*?"|'[\s\S]*?')/g;
  for (const match of xml.matchAll(attr)) add(match[1].slice(4), match[2].slice(1, -1));
  const element = /<crs:([A-Za-z0-9]+)(?:\s[^>]*)?>([\s\S]*?)<\/crs:\1\s*>/g;
  for (const match of xml.matchAll(element)) {
    const value = match[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (value) add(match[1], value);
  }
  return result;
}

function numberValue(values: Map<string, string[]>, key: string): number | undefined {
  const raw = values.get(key)?.[0];
  if (raw === undefined) return undefined;
  const n = Number(raw.replace(/,/g, "."));
  return Number.isFinite(n) ? n : undefined;
}
function boolValue(values: Map<string, string[]>, key: string): boolean | undefined {
  const raw = values.get(key)?.[0]?.trim().toLowerCase();
  if (raw === undefined) return undefined;
  if (["true", "1", "yes"].includes(raw)) return true;
  if (["false", "0", "no"].includes(raw)) return false;
  return undefined;
}
function addUnique(set: Set<string>, value: string): void { set.add(value); }
function isDefaultValue(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (normalized === "" || normalized === "false" || normalized === "0") return true;
  const n = Number(normalized.replace(/,/g, "."));
  return Number.isFinite(n) && n === 0;
}

function parseCurve(xml: string, key: string, values: Map<string, string[]>): Point[] | undefined {
  const sequence = new RegExp(`<crs:${key}\\b[\\s\\S]*?<rdf:Seq\\b[^>]*>([\\s\\S]*?)<\\/rdf:Seq>[\\s\\S]*?<\\/crs:${key}\\s*>`, "i").exec(xml)?.[1];
  const source = sequence ?? values.get(key)?.[0];
  if (!source) return undefined;
  const rawPoints = sequence ? [...source.matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/gi)].map(match => match[1]) : source.split(/[;|]/);
  const points = rawPoints.map(raw => {
    const nums = raw.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    return nums.length >= 2 ? { x: nums[0] / 255, y: nums[1] / 255 } : undefined;
  }).filter((point): point is Point => point !== undefined);
  return points.length >= 2 ? points : undefined;
}

function setPath(root: DeepPartial<EditStack>, path: string[], value: unknown): void {
  let current = root as unknown as Record<string, unknown>;
  for (const key of path.slice(0, -1)) {
    const next = current[key];
    if (!next || typeof next !== "object" || Array.isArray(next)) current[key] = {};
    current = current[key] as Record<string, unknown>;
  }
  current[path[path.length - 1]] = value;
}

export function importLightroomXmp(xmlText: string, fileName?: string): { preset: Preset; unmapped: string[]; mapped: string[] } {
  const xmpValues = collectValues(xmlText);
  const output: DeepPartial<EditStack> = {};
  const touched = new Set<keyof EditStack>();
  const mapped = new Set<string>();
  const recognized = new Set<string>();
  const set = (key: string, path: string[], value: unknown, approximate = false): void => {
    setPath(output, path, value);
    touched.add(path[0] as keyof EditStack);
    recognized.add(key);
    addUnique(mapped, approximate ? `${key} (mapped approximately)` : key);
  };
  const mapNumber = (key: string, path: string[], scale = 1): void => {
    const value = numberValue(xmpValues, key);
    if (value !== undefined) set(key, path, value * scale);
  };

  const tempIncrement = numberValue(xmpValues, "IncrementalTemperature");
  if (tempIncrement !== undefined) set("IncrementalTemperature", ["basic", "temp"], tempIncrement);
  else {
    const kelvin = numberValue(xmpValues, "Temperature");
    if (kelvin !== undefined) set("Temperature", ["basic", "temp"], Math.max(-100, Math.min(100, (kelvin - 5500) / 45)), true);
  }
  mapNumber("IncrementalTint", ["basic", "tint"]);
  if (numberValue(xmpValues, "IncrementalTint") === undefined) mapNumber("Tint", ["basic", "tint"]);
  const basicKeys = ["Exposure2012", "Contrast2012", "Highlights2012", "Shadows2012", "Whites2012", "Blacks2012", "Texture", "Clarity2012", "Dehaze", "Vibrance", "Saturation"] as const;
  const basicPaths: Record<(typeof basicKeys)[number], keyof EditStack["basic"]> = {
    Exposure2012: "exposure", Contrast2012: "contrast", Highlights2012: "highlights", Shadows2012: "shadows", Whites2012: "whites", Blacks2012: "blacks", Texture: "texture", Clarity2012: "clarity", Dehaze: "dehaze", Vibrance: "vibrance", Saturation: "saturation",
  };
  for (const key of basicKeys) mapNumber(key, ["basic", basicPaths[key]]);

  for (const key of ["highlights", "lights", "darks", "shadows"] as const) {
    const source = `Parametric${key[0].toUpperCase()}${key.slice(1)}`;
    mapNumber(source, ["toneCurve", "parametric", key]);
  }
  for (const [sources, target] of [
    [["ParametricShadowsSplit", "ParametricShadowSplit"], "split1"],
    [["ParametricDarksSplit", "ParametricDarkSplit", "ParametricMidtoneSplit"], "split2"],
    [["ParametricLightsSplit", "ParametricLightSplit", "ParametricHighlightsSplit", "ParametricHighlightSplit"], "split3"],
  ] as const) {
    for (const source of sources) {
      if (numberValue(xmpValues, source) !== undefined) {
        mapNumber(source, ["toneCurve", "parametric", target]);
        break;
      }
    }
  }

  for (const curveName of ["ToneCurvePV2012", "ToneCurvePV2012Red", "ToneCurvePV2012Green", "ToneCurvePV2012Blue"] as const) {
    const points = parseCurve(xmlText, curveName, xmpValues);
    if (points) {
      const target = curveName === "ToneCurvePV2012" ? "rgb" : curveName.endsWith("Red") ? "r" : curveName.endsWith("Green") ? "g" : "b";
      set(curveName, ["toneCurve", target], points);
    }
  }

  for (const [name, index] of Object.entries(channelIndex)) {
    const sourceBase = `${name}`;
    mapNumber(`HueAdjustment${sourceBase}`, ["hsl", "hue", String(index)]);
    mapNumber(`SaturationAdjustment${sourceBase}`, ["hsl", "sat", String(index)]);
    mapNumber(`LuminanceAdjustment${sourceBase}`, ["hsl", "lum", String(index)]);
  }

  const legacyWheels: Array<[string, string]> = [["SplitToningShadow", "shadows"], ["SplitToningHighlight", "highlights"]];
  for (const [source, target] of legacyWheels) {
    mapNumber(`${source}Hue`, ["colorGrading", target, "hue"]);
    mapNumber(`${source}Saturation`, ["colorGrading", target, "sat"]);
  }
  mapNumber("SplitToningBalance", ["colorGrading", "balance"]);
  const wheelNames: Array<[string, string]> = [["Shadow", "shadows"], ["Midtone", "midtones"], ["Highlight", "highlights"], ["Global", "global"]];
  for (const [source, target] of wheelNames) {
    mapNumber(`ColorGrade${source}Hue`, ["colorGrading", target, "hue"]);
    mapNumber(`ColorGrade${source}Sat`, ["colorGrading", target, "sat"]);
    mapNumber(`ColorGrade${source}Lum`, ["colorGrading", target, "lum"]);
  }
  mapNumber("ColorGradeBlending", ["colorGrading", "blending"]);

  mapNumber("Sharpness", ["detail", "sharpen", "amount"]);
  mapNumber("SharpenRadius", ["detail", "sharpen", "radius"]);
  mapNumber("SharpenDetail", ["detail", "sharpen", "detail"]);
  mapNumber("SharpenEdgeMasking", ["detail", "sharpen", "masking"]);
  mapNumber("LuminanceSmoothing", ["detail", "nr", "luma"]);
  mapNumber("ColorNoiseReduction", ["detail", "nr", "chroma"]);
  mapNumber("LuminanceNoiseReductionDetail", ["detail", "nr", "detail"]);

  const vignetteMap: Array<[string, string]> = [["PostCropVignetteAmount", "amount"], ["PostCropVignetteMidpoint", "midpoint"], ["PostCropVignetteRoundness", "roundness"], ["PostCropVignetteFeather", "feather"], ["PostCropVignetteHighlightContrast", "highlights"]];
  for (const [source, target] of vignetteMap) mapNumber(source, ["optics", "vignette", target]);
  mapNumber("GrainAmount", ["optics", "grain", "amount"]);
  mapNumber("GrainSize", ["optics", "grain", "size"]);
  mapNumber("GrainFrequency", ["optics", "grain", "roughness"]);
  mapNumber("LensManualDistortionAmount", ["optics", "distortion"]);
  const grayscale = boolValue(xmpValues, "ConvertToGrayscale");
  if (grayscale === true) set("ConvertToGrayscale", ["hsl", "sat"], [-100, -100, -100, -100, -100, -100, -100, -100]);

  mapNumber("PerspectiveVertical", ["geometry", "perspective", "vertical"]);
  mapNumber("PerspectiveHorizontal", ["geometry", "perspective", "horizontal"]);
  mapNumber("PerspectiveRotate", ["geometry", "perspective", "rotate"]);
  mapNumber("PerspectiveScale", ["geometry", "perspective", "scale"]);

  const unmapped: string[] = [];
  for (const [key, rawValues] of xmpValues) {
    if (recognized.has(key) || ignoredKeys.has(key) || key === "Name") continue;
    if (rawValues.some(value => !isDefaultValue(value))) unmapped.push(key);
  }

  let name = xmpValues.get("Name")?.[0]?.trim();
  if (name) name = name.replace(/<[^>]+>/g, "").trim();
  if (!name) name = fileName?.replace(/\.[^.]+$/, "") || "Imported XMP Look";
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const selectedGroups: EditGroup[] = Array.from(touched).filter((group): group is EditGroup => EDIT_GROUPS.includes(group as EditGroup));
  const preset: Preset = {
    id: `user:${random}`,
    name,
    category: "User",
    tags: ["xmp", "lightroom", "imported"],
    description: "A Lightroom XMP look imported into LumaAI.",
    groups: selectedGroups as Preset["groups"],
    mode: "absolute",
    values: output,
    sceneAffinity: {},
    lightingAffinity: {},
    builtIn: false,
    createdAt: Date.now(),
  };
  return { preset, unmapped, mapped: [...mapped] };
}

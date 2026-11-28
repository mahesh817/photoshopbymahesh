import {
  EDIT_GROUPS,
  EditStackSchema,
  lerpStacks,
  normalizeCurve,
  sampleCurveLinear,
  type EditGroup,
  type EditStack,
  type Point,
} from "@shared/editSchema";
import type { DeepPartial, Preset } from "./types";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNumberArray = (value: unknown): value is number[] =>
  Array.isArray(value) && value.every(item => typeof item === "number" && Number.isFinite(item));

function mergeRelative(base: unknown, patch: unknown, key = ""): unknown {
  if (patch === undefined) return clone(base);
  if (typeof patch === "number") {
    return typeof base === "number" && Number.isFinite(base) ? base + patch : patch;
  }
  if (typeof patch === "boolean" || typeof patch === "string") return patch;
  if (isNumberArray(patch)) {
    if (isNumberArray(base) && base.length === patch.length) return patch.map((v, i) => base[i] + v);
    return clone(patch);
  }
  if (Array.isArray(patch)) return clone(patch);
  if (isRecord(patch)) {
    const out: Record<string, unknown> = isRecord(base) ? clone(base) : {};
    for (const [childKey, childValue] of Object.entries(patch)) {
      out[childKey] = mergeRelative(out[childKey], childValue, childKey || key);
    }
    return out;
  }
  return clone(patch);
}

function mergeAbsolute(base: unknown, patch: unknown): unknown {
  if (patch === undefined) return clone(base);
  if (Array.isArray(patch) || typeof patch !== "object" || patch === null) return clone(patch);
  const out: Record<string, unknown> = isRecord(base) ? clone(base) : {};
  for (const [key, value] of Object.entries(patch)) out[key] = mergeAbsolute(out[key], value);
  return out;
}

function composeCurve(base: Point[], preset: Point[]): Point[] {
  const xs = Array.from({ length: 12 }, (_, i) => i / 11);
  return normalizeCurve(xs.map(x => ({ x, y: sampleCurveLinear(preset, sampleCurveLinear(base, x)) })));
}

function composeToneCurves(
  base: EditStack["toneCurve"],
  patch: DeepPartial<EditStack["toneCurve"]>,
  relative: boolean,
): EditStack["toneCurve"] {
  const out = clone(base);
  for (const key of ["rgb", "r", "g", "b"] as const) {
    const candidate = patch[key];
    if (Array.isArray(candidate)) {
      const points = candidate.filter(
        (point): point is Point =>
          isRecord(point) && typeof point.x === "number" && typeof point.y === "number",
      );
      if (points.length >= 2) out[key] = relative ? composeCurve(base[key], normalizeCurve(points)) : normalizeCurve(points);
    }
  }
  if (patch.parametric !== undefined) {
    out.parametric = (relative
      ? mergeRelative(base.parametric, patch.parametric)
      : mergeAbsolute(base.parametric, patch.parametric)) as EditStack["toneCurve"]["parametric"];
  }
  return out;
}

function buildTarget(base: EditStack, preset: Preset): EditStack {
  const target = clone(base);
  const relative = preset.mode === "relative";
  for (const group of preset.groups) {
    const patch = preset.values[group];
    if (patch === undefined) continue;
    if (group === "toneCurve") {
      target.toneCurve = composeToneCurves(
        base.toneCurve,
        patch as DeepPartial<EditStack["toneCurve"]>,
        relative,
      );
    } else {
      const current = base[group];
      (target as Record<string, unknown>)[group] = relative
        ? mergeRelative(current, patch)
        : mergeAbsolute(current, patch);
    }
  }
  target.meta = { ...target.meta, source: `preset:${preset.id}` };
  return EditStackSchema.parse(target);
}

/** Apply a preset at an amount from 0 (unchanged) through 1 (full), up to 2 (extrapolated). */
export function applyPreset(base: EditStack, preset: Preset, amount: number): EditStack {
  const safeAmount = Number.isFinite(amount) ? Math.min(2, Math.max(0, amount)) : 0;
  const target = buildTarget(EditStackSchema.parse(base), preset);
  const result = lerpStacks(base, target, safeAmount, preset.groups);
  return EditStackSchema.parse({ ...result, meta: { ...result.meta, source: `preset:${preset.id}` } });
}

/** Create an absolute user preset containing only the selected groups from a stack. */
export function presetFromStack(
  stack: EditStack,
  opts: {
    name: string;
    category: Preset["category"];
    groups: EditGroup[];
    tags?: string[];
    description?: string;
  },
): Preset {
  const parsed = EditStackSchema.parse(stack);
  const values: Partial<EditStack> = {};
  for (const group of opts.groups) (values as Record<string, unknown>)[group] = clone(parsed[group]);
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return {
    id: `user:${random}`,
    name: opts.name,
    category: opts.category,
    tags: opts.tags ?? [],
    description: opts.description ?? `A saved look based on ${opts.name}.`,
    groups: [...opts.groups],
    mode: "absolute",
    values: values as DeepPartial<EditStack>,
    sceneAffinity: {},
    lightingAffinity: {},
    builtIn: false,
    createdAt: Date.now(),
  };
}

export function presetTouchesGroups(preset: Preset): boolean {
  return EDIT_GROUPS.some(group => preset.groups.includes(group) && preset.values[group] !== undefined);
}

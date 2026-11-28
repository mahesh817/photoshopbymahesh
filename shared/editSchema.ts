/**
 * LumaAI edit stack schema (shared by client and server).
 *
 * The edit stack is a serializable, versioned JSON document applied on top of
 * the untouched original. All numeric fields have a documented range; the zod
 * schema clamps on parse so that values from presets, XMP imports, or the LLM
 * can never leave the safe range.
 */
import { z } from "zod";

export const EDIT_SCHEMA_VERSION = 2 as const;

/* ------------------------------------------------------------------------- */
/* Helpers                                                                   */
/* ------------------------------------------------------------------------- */

export const clamp = (v: number, lo: number, hi: number): number =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo <= 0 && hi >= 0 ? 0 : lo;

/** Object whose missing/invalid value becomes {} so every field gets its default. */
const obj = <S extends z.ZodRawShape>(shape: S) =>
  z.preprocess(v => (v && typeof v === "object" && !Array.isArray(v) ? v : {}), z.object(shape));

/** Number field that coerces, clamps and defaults instead of failing. */
const num = (lo: number, hi: number, def: number) =>
  z
    .number()
    .optional()
    .catch(undefined)
    .transform(v => (v === undefined || !Number.isFinite(v) ? def : clamp(v, lo, hi)));

const bool = (def: boolean) =>
  z
    .boolean()
    .optional()
    .catch(undefined)
    .transform(v => (v === undefined ? def : v));

/* ------------------------------------------------------------------------- */
/* Ranges (single source of truth for UI sliders and clamping)               */
/* ------------------------------------------------------------------------- */

export interface SliderRange {
  min: number;
  max: number;
  def: number;
  step: number;
}

const r = (min: number, max: number, def = 0, step = 1): SliderRange => ({ min, max, def, step });

export const BASIC_RANGES = {
  temp: r(-100, 100),
  tint: r(-100, 100),
  exposure: r(-5, 5, 0, 0.01),
  contrast: r(-100, 100),
  highlights: r(-100, 100),
  shadows: r(-100, 100),
  whites: r(-100, 100),
  blacks: r(-100, 100),
  texture: r(-100, 100),
  clarity: r(-100, 100),
  dehaze: r(-100, 100),
  vibrance: r(-100, 100),
  saturation: r(-100, 100),
} as const;
export type BasicKey = keyof typeof BASIC_RANGES;
export const BASIC_KEYS = Object.keys(BASIC_RANGES) as BasicKey[];

export const LOCAL_RANGES = {
  exposure: r(-4, 4, 0, 0.01),
  contrast: r(-100, 100),
  highlights: r(-100, 100),
  shadows: r(-100, 100),
  whites: r(-100, 100),
  blacks: r(-100, 100),
  temp: r(-100, 100),
  tint: r(-100, 100),
  saturation: r(-100, 100),
  clarity: r(-100, 100),
  dehaze: r(-100, 100),
  texture: r(-100, 100),
  hue: r(-180, 180),
  sharpness: r(-100, 100),
} as const;
export type LocalKey = keyof typeof LOCAL_RANGES;
export const LOCAL_KEYS = Object.keys(LOCAL_RANGES) as LocalKey[];

export const HSL_CHANNELS = [
  "red",
  "orange",
  "yellow",
  "green",
  "aqua",
  "blue",
  "purple",
  "magenta",
] as const;
export type HslChannel = (typeof HSL_CHANNELS)[number];
/** Center hue (degrees) of each HSL channel. */
export const HSL_CENTERS = [0, 30, 60, 120, 180, 240, 280, 320] as const;

/* ------------------------------------------------------------------------- */
/* Schema                                                                    */
/* ------------------------------------------------------------------------- */

const basicShape = Object.fromEntries(
  BASIC_KEYS.map(k => [k, num(BASIC_RANGES[k].min, BASIC_RANGES[k].max, BASIC_RANGES[k].def)])
) as Record<BasicKey, ReturnType<typeof num>>;
export const BasicSchema = obj(basicShape);

export const PointSchema = z.object({ x: num(0, 1, 0), y: num(0, 1, 0) });
export type Point = { x: number; y: number };

export const IDENTITY_CURVE: Point[] = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
];

const curve = z
  .array(PointSchema)
  .optional()
  .catch(undefined)
  .transform(pts => normalizeCurve(pts ?? IDENTITY_CURVE));

export function normalizeCurve(pts: Point[]): Point[] {
  const sorted = [...pts]
    .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
    .map(p => ({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) }))
    .sort((a, b) => a.x - b.x);
  const out: Point[] = [];
  for (const p of sorted) {
    if (out.length && Math.abs(out[out.length - 1].x - p.x) < 1e-4) out[out.length - 1] = p;
    else out.push(p);
  }
  if (out.length < 2) return IDENTITY_CURVE.map(p => ({ ...p }));
  return out.slice(0, 16);
}

export const ParametricSchema = obj({
    highlights: num(-100, 100, 0),
    lights: num(-100, 100, 0),
    darks: num(-100, 100, 0),
    shadows: num(-100, 100, 0),
    split1: num(10, 40, 25),
    split2: num(40, 60, 50),
    split3: num(60, 90, 75),
  });

export const ToneCurveSchema = obj({ rgb: curve, r: curve, g: curve, b: curve, parametric: ParametricSchema });

const arr8 = (lo: number, hi: number) =>
  z
    .array(z.number())
    .optional()
    .catch(undefined)
    .transform(a => Array.from({ length: 8 }, (_, i) => clamp(a?.[i] ?? 0, lo, hi)));

export const HslSchema = obj({ hue: arr8(-100, 100), sat: arr8(-100, 100), lum: arr8(-100, 100) });

export const WheelSchema = obj({ hue: num(0, 360, 0), sat: num(0, 100, 0), lum: num(-100, 100, 0) });

export const ColorGradingSchema = obj({
    shadows: WheelSchema,
    midtones: WheelSchema,
    highlights: WheelSchema,
    global: WheelSchema,
    blending: num(0, 100, 50),
    balance: num(-100, 100, 0),
  });

export const DetailSchema = obj({
    sharpen: obj({
        amount: num(0, 150, 0),
        radius: num(0.5, 3, 1),
        detail: num(0, 100, 25),
        masking: num(0, 100, 0),
      }),
    nr: obj({ luma: num(0, 100, 0), chroma: num(0, 100, 0), detail: num(0, 100, 50) }),
  });

export const OpticsSchema = obj({
    vignette: obj({
        amount: num(-100, 100, 0),
        midpoint: num(0, 100, 50),
        roundness: num(-100, 100, 0),
        feather: num(0, 100, 50),
        highlights: num(0, 100, 0),
      }),
    grain: obj({ amount: num(0, 100, 0), size: num(0, 100, 25), roughness: num(0, 100, 50) }),
    chromaticAberration: obj({ redCyan: num(-100, 100, 0), blueYellow: num(-100, 100, 0) }),
    distortion: num(-100, 100, 0),
  });

export const CropSchema = obj({ x: num(0, 1, 0), y: num(0, 1, 0), w: num(0.01, 1, 1), h: num(0.01, 1, 1) });

export const GeometrySchema = obj({
    crop: CropSchema,
    aspect: z.string().max(16).optional().catch(undefined).transform(v => v ?? "free"),
    angle: num(-45, 45, 0),
    rotate90: num(0, 3, 0).transform(v => Math.round(v)),
    flipH: bool(false),
    flipV: bool(false),
    perspective: obj({
        vertical: num(-100, 100, 0),
        horizontal: num(-100, 100, 0),
        rotate: num(-10, 10, 0),
        scale: num(50, 150, 100),
      }),
  });

/* ---- Masks --------------------------------------------------------------- */

export const BrushStrokeSchema = z.object({
  points: z.array(z.tuple([z.number(), z.number(), z.number()])).max(5000),
  size: num(0.002, 0.5, 0.05),
  feather: num(0, 100, 50),
  flow: num(1, 100, 100),
  erase: bool(false),
  autoMask: bool(false),
});
export type BrushStroke = z.infer<typeof BrushStrokeSchema>;

export const MaskOpSchema = z.enum(["add", "subtract", "intersect"]).catch("add");
export const AiMaskKindSchema = z.enum(["subject", "sky", "background", "person"]);
export type AiMaskKind = z.infer<typeof AiMaskKindSchema>;

export const MaskComponentSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string(),
    type: z.literal("brush"),
    op: MaskOpSchema,
    invert: bool(false),
    strokes: z.array(BrushStrokeSchema).max(500).catch(() => []),
  }),
  z.object({
    id: z.string(),
    type: z.literal("linear"),
    op: MaskOpSchema,
    invert: bool(false),
    x0: num(-1, 2, 0.5),
    y0: num(-1, 2, 0.3),
    x1: num(-1, 2, 0.5),
    y1: num(-1, 2, 0.6),
  }),
  z.object({
    id: z.string(),
    type: z.literal("radial"),
    op: MaskOpSchema,
    invert: bool(false),
    cx: num(-1, 2, 0.5),
    cy: num(-1, 2, 0.5),
    rx: num(0.005, 2, 0.25),
    ry: num(0.005, 2, 0.25),
    angle: num(-180, 180, 0),
    feather: num(0, 100, 50),
  }),
  z.object({
    id: z.string(),
    type: z.literal("luminance"),
    op: MaskOpSchema,
    invert: bool(false),
    min: num(0, 1, 0.5),
    max: num(0, 1, 1),
    feather: num(0, 1, 0.1),
  }),
  z.object({
    id: z.string(),
    type: z.literal("color"),
    op: MaskOpSchema,
    invert: bool(false),
    /** sampled colors in linear RGB 0..1 */
    samples: z.array(z.tuple([z.number(), z.number(), z.number()])).max(5).catch(() => []),
    tolerance: num(1, 100, 30),
  }),
  z.object({
    id: z.string(),
    type: z.literal("ai"),
    op: MaskOpSchema,
    invert: bool(false),
    kind: AiMaskKindSchema,
    feather: num(0, 100, 10),
  }),
]);
export type MaskComponent = z.infer<typeof MaskComponentSchema>;
export type MaskComponentType = MaskComponent["type"];

const localShape = Object.fromEntries(
  LOCAL_KEYS.map(k => [k, num(LOCAL_RANGES[k].min, LOCAL_RANGES[k].max, LOCAL_RANGES[k].def)])
) as Record<LocalKey, ReturnType<typeof num>>;
export const LocalAdjustSchema = obj(localShape);
export type LocalAdjust = z.infer<typeof LocalAdjustSchema>;

export const MaskSchema = z.object({
  id: z.string(),
  name: z.string().max(64).catch("Mask"),
  enabled: bool(true),
  invert: bool(false),
  amount: num(0, 100, 100),
  components: z.array(MaskComponentSchema).max(8).catch(() => []),
  adjust: LocalAdjustSchema,
});
export type Mask = z.infer<typeof MaskSchema>;

export const HealSpotSchema = z.object({
  id: z.string(),
  mode: z.enum(["heal", "clone"]).catch("heal"),
  x: num(0, 1, 0.5),
  y: num(0, 1, 0.5),
  sx: num(0, 1, 0.5),
  sy: num(0, 1, 0.5),
  radius: num(0.002, 0.2, 0.02),
  feather: num(0, 100, 50),
  opacity: num(0, 100, 100),
});
export type HealSpot = z.infer<typeof HealSpotSchema>;

export const LutRefSchema = z.object({ id: z.string(), amount: num(0, 100, 100) }).nullable();

export const MetaSchema = obj({
    source: z.string().max(80).catch("user"),
    createdAt: z.number().catch(() => Date.now()),
    aiEdited: bool(false),
  })
  .catch(() => ({ source: "user", createdAt: Date.now(), aiEdited: false }));

export const EditStackSchema = z.object({
  version: z.literal(EDIT_SCHEMA_VERSION),
  basic: BasicSchema,
  toneCurve: ToneCurveSchema,
  hsl: HslSchema,
  colorGrading: ColorGradingSchema,
  detail: DetailSchema,
  optics: OpticsSchema,
  geometry: GeometrySchema,
  local: z.array(MaskSchema).max(32).catch(() => []),
  heal: z.array(HealSpotSchema).max(64).catch(() => []),
  lut: LutRefSchema.optional().catch(null).transform(v => v ?? null),
  meta: MetaSchema,
});

export type EditStack = z.infer<typeof EditStackSchema>;
export type Basic = EditStack["basic"];
export type ToneCurve = EditStack["toneCurve"];
export type Hsl = EditStack["hsl"];
export type ColorGrading = EditStack["colorGrading"];
export type Wheel = ColorGrading["shadows"];
export type Detail = EditStack["detail"];
export type Optics = EditStack["optics"];
export type Geometry = EditStack["geometry"];

/** Groups that can be copied/synced, included in presets, or produced by AI. */
export const EDIT_GROUPS = [
  "basic",
  "toneCurve",
  "hsl",
  "colorGrading",
  "detail",
  "optics",
  "geometry",
  "local",
  "heal",
  "lut",
] as const;
export type EditGroup = (typeof EDIT_GROUPS)[number];

export const GROUP_LABELS: Record<EditGroup, string> = {
  basic: "Basic",
  toneCurve: "Tone Curve",
  hsl: "Color Mixer",
  colorGrading: "Color Grading",
  detail: "Detail",
  optics: "Optics & Effects",
  geometry: "Geometry & Crop",
  local: "Masks",
  heal: "Healing",
  lut: "LUT",
};

/* ------------------------------------------------------------------------- */
/* Defaults, parse, migrate                                                  */
/* ------------------------------------------------------------------------- */

export function defaultEditStack(source = "user"): EditStack {
  return EditStackSchema.parse({
    version: EDIT_SCHEMA_VERSION,
    meta: { source, createdAt: Date.now(), aiEdited: false },
  });
}

/**
 * Migrate any historical edit stack document to the current version.
 * v1 -> v2: v1 stored `optics.vignette`/`optics.grain` as plain numbers and
 * `geometry.rotate` in degrees multiples of 90.
 */
export function migrateEditStack(input: unknown): EditStack {
  if (!input || typeof input !== "object") return defaultEditStack();
  const doc = structuredCloneSafe(input as Record<string, unknown>);
  let version = typeof doc.version === "number" ? doc.version : 1;
  if (version < 2) {
    const optics = (doc.optics ?? {}) as Record<string, unknown>;
    if (typeof optics.vignette === "number") optics.vignette = { amount: optics.vignette };
    if (typeof optics.grain === "number") optics.grain = { amount: optics.grain };
    if (typeof optics.chromaticAberration === "number")
      optics.chromaticAberration = { redCyan: optics.chromaticAberration };
    doc.optics = optics;
    const geo = (doc.geometry ?? {}) as Record<string, unknown>;
    if (typeof geo.rotate === "number") {
      geo.rotate90 = (((Math.round(geo.rotate / 90) % 4) + 4) % 4) as number;
      delete geo.rotate;
    }
    doc.geometry = geo;
    // eslint-disable-next-line no-useless-assignment -- keeps the migration chain uniform for future versions
    version = 2;
  }
  doc.version = EDIT_SCHEMA_VERSION;
  const parsed = EditStackSchema.safeParse(doc);
  return parsed.success ? parsed.data : defaultEditStack();
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function cloneStack(s: EditStack): EditStack {
  return structuredCloneSafe(s);
}

/* ------------------------------------------------------------------------- */
/* Equality / diff                                                           */
/* ------------------------------------------------------------------------- */

export function groupEquals(a: EditStack, b: EditStack, g: EditGroup): boolean {
  return JSON.stringify(a[g]) === JSON.stringify(b[g]);
}

export function isDefaultGroup(s: EditStack, g: EditGroup): boolean {
  return groupEquals(s, defaultEditStack(), g);
}

export interface StackDiffEntry {
  path: string;
  from: number | string | boolean | null;
  to: number | string | boolean | null;
}

/** Flat numeric/primitive diff, useful for showing "what changed". */
export function diffStacks(a: EditStack, b: EditStack): StackDiffEntry[] {
  const out: StackDiffEntry[] = [];
  const walk = (x: unknown, y: unknown, path: string) => {
    if (x === y) return;
    if (typeof x === "object" && x !== null && typeof y === "object" && y !== null) {
      if (Array.isArray(x) && Array.isArray(y) && (path.endsWith("rgb") || path.match(/toneCurve\.(r|g|b)$/) || path === "local" || path === "heal")) {
        if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ path, from: `${x.length} items`, to: `${y.length} items` });
        return;
      }
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      keys.forEach(k => walk((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], path ? `${path}.${k}` : k));
      return;
    }
    if (path.startsWith("meta")) return;
    const prim = (v: unknown) => (typeof v === "number" ? Math.round(v * 100) / 100 : (v as string | boolean | null) ?? null);
    if (prim(x) !== prim(y)) out.push({ path, from: prim(x), to: prim(y) });
  };
  walk(a, b, "");
  return out;
}

/* ------------------------------------------------------------------------- */
/* Interpolation                                                             */
/* ------------------------------------------------------------------------- */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Evaluate a monotone piecewise-linear curve (used for interpolation only). */
export function sampleCurveLinear(pts: Point[], x: number): number {
  if (x <= pts[0].x) return pts[0].y;
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i].x) {
      const a = pts[i - 1];
      const b = pts[i];
      const t = (x - a.x) / Math.max(1e-6, b.x - a.x);
      return lerp(a.y, b.y, t);
    }
  }
  return pts[pts.length - 1].y;
}

function lerpCurve(a: Point[], b: Point[], t: number): Point[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return a.map(p => ({ ...p }));
  if (t === 1) return b.map(p => ({ ...p }));
  if (t === 0) return a.map(p => ({ ...p }));
  const xs = Array.from(new Set([...a.map(p => p.x), ...b.map(p => p.x)])).sort((p, q) => p - q);
  const pts = xs.map(x => ({ x, y: clamp(lerp(sampleCurveLinear(a, x), sampleCurveLinear(b, x), t), 0, 1) }));
  return normalizeCurve(thin(pts));
}

function thin(pts: Point[]): Point[] {
  if (pts.length <= 16) return pts;
  const step = (pts.length - 1) / 15;
  return Array.from({ length: 16 }, (_, i) => pts[Math.round(i * step)]);
}

function lerpHue(a: number, b: number, t: number): number {
  const d = ((b - a + 540) % 360) - 180;
  return (a + d * t + 360) % 360;
}

function lerpObj<T>(a: T, b: T, t: number, key = ""): T {
  if (typeof a === "number" && typeof b === "number") {
    if (key === "hue") return lerpHue(a, b, t) as unknown as T;
    return lerp(a, b, t) as unknown as T;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length === b.length && a.every(v => typeof v === "number"))
      return a.map((v, i) => lerp(v as number, b[i] as number, t)) as unknown as T;
    return (t < 0.5 ? a : b) as T;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(b as object)) {
      out[k] = lerpObj((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], t, k);
    }
    return out as T;
  }
  return (t < 0.5 ? a : b) as T;
}

/**
 * Interpolate between two stacks. `t` may exceed 1 (up to 2) for "amount"
 * sliders; all values are re-clamped by the schema afterwards.
 */
export function lerpStacks(a: EditStack, b: EditStack, t: number, groups: readonly EditGroup[] = EDIT_GROUPS): EditStack {
  const out = cloneStack(a);
  for (const g of groups) {
    if (g === "toneCurve") {
      out.toneCurve = {
        rgb: lerpCurve(a.toneCurve.rgb, b.toneCurve.rgb, clamp(t, 0, 1)),
        r: lerpCurve(a.toneCurve.r, b.toneCurve.r, clamp(t, 0, 1)),
        g: lerpCurve(a.toneCurve.g, b.toneCurve.g, clamp(t, 0, 1)),
        b: lerpCurve(a.toneCurve.b, b.toneCurve.b, clamp(t, 0, 1)),
        parametric: lerpObj(a.toneCurve.parametric, b.toneCurve.parametric, t),
      };
      // allow extrapolation of curves beyond 100% by extrapolating samples
      if (t > 1) out.toneCurve.rgb = extrapolateCurve(a.toneCurve.rgb, b.toneCurve.rgb, t);
    } else if (g === "local" || g === "heal" || g === "lut" || g === "geometry") {
      if (g === "lut") {
        if (b.lut) out.lut = { id: b.lut.id, amount: clamp(b.lut.amount * Math.min(t, 2), 0, 100) };
        else if (t >= 0.5) out.lut = null;
      } else if (g === "geometry") {
        out.geometry = t >= 0.5 ? cloneStack(b).geometry : out.geometry;
      } else {
        (out as Record<string, unknown>)[g] = t >= 0.5 ? JSON.parse(JSON.stringify(b[g])) : out[g];
      }
    } else {
      (out as Record<string, unknown>)[g] = lerpObj(a[g], b[g], t);
    }
  }
  out.meta = { ...b.meta };
  return EditStackSchema.parse(out);
}

function extrapolateCurve(a: Point[], b: Point[], t: number): Point[] {
  const xs = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
  return normalizeCurve(
    xs.map(x => ({ x, y: clamp(lerp(sampleCurveLinear(a, x), sampleCurveLinear(b, x), t), 0, 1) }))
  );
}

/** Copy selected groups from `src` into `dst` (copy/paste/sync settings). */
export function mergeGroups(dst: EditStack, src: EditStack, groups: readonly EditGroup[]): EditStack {
  const out = cloneStack(dst);
  for (const g of groups) (out as Record<string, unknown>)[g] = JSON.parse(JSON.stringify(src[g]));
  return EditStackSchema.parse(out);
}

/** Number of groups that differ from defaults (for "edited" badges). */
export function editedGroupCount(s: EditStack): number {
  return EDIT_GROUPS.filter(g => !isDefaultGroup(s, g)).length;
}

/* ------------------------------------------------------------------------- */
/* Skin-tone safety rail                                                     */
/* ------------------------------------------------------------------------- */

/**
 * Protect the skin-tone hue range (red/orange/yellow channels and midtone
 * grading) from extreme shifts. Applied to AI-produced stacks.
 */
export function protectSkin(s: EditStack, strength = 1): EditStack {
  const out = cloneStack(s);
  const lim = (v: number, m: number) => clamp(v, -m, m);
  out.hsl.hue[0] = lim(out.hsl.hue[0], lerp(100, 15, strength));
  out.hsl.hue[1] = lim(out.hsl.hue[1], lerp(100, 12, strength));
  out.hsl.hue[2] = lim(out.hsl.hue[2], lerp(100, 20, strength));
  out.hsl.sat[1] = lim(out.hsl.sat[1], lerp(100, 30, strength));
  out.hsl.lum[1] = lim(out.hsl.lum[1], lerp(100, 35, strength));
  out.colorGrading.midtones.sat = Math.min(out.colorGrading.midtones.sat, lerp(100, 25, strength));
  out.basic.saturation = lim(out.basic.saturation, lerp(100, 45, strength));
  out.basic.tint = lim(out.basic.tint, lerp(100, 35, strength));
  return EditStackSchema.parse(out);
}

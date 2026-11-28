# Edit stack schema

`shared/editSchema.ts` is the single source of truth shared by the browser and server. An `EditStack` is a serializable version-2 JSON document layered over an untouched original. `EditStackSchema` is deliberately forgiving at the persistence/import boundary: missing objects become empty objects, missing fields receive defaults, finite numbers are clamped, and malformed arrays fall back to safe defaults.

## Versioning and defaults

`EDIT_SCHEMA_VERSION` is `2`. `defaultEditStack(source = "user")` creates version 2 with identity curves, neutral controls, empty local/heal arrays, no LUT, and metadata `{ source, createdAt, aiEdited: false }`. `source` is a string (maximum 80 characters), `createdAt` is a timestamp number, and `aiEdited` is boolean.

The parser is not a migration log: callers should use `migrateEditStack(input)` for stored or imported unknown data. Non-objects, garbage, or an invalid migrated document produce a fresh default stack. The migration treats a missing version as v1. For v1 it converts numeric `optics.vignette` to `{ amount }`, numeric `optics.grain` to `{ amount }`, numeric `optics.chromaticAberration` to `{ redCyan }`, and degree-valued `geometry.rotate` to `geometry.rotate90` using the nearest quarter-turn modulo four; the old `rotate` field is removed. The document is then stamped version 2 and parsed, so partial v1/v2 inputs receive every missing default and all limits.

All numeric ranges below are inclusive. `def` is the default and `step` is the UI step where it is defined.

## Groups and fields

### `basic` — Basic

| Field                                                    | Range     | Default / step |
| -------------------------------------------------------- | --------- | -------------- |
| `temp`, `tint`                                           | -100..100 | 0 / 1          |
| `exposure`                                               | -5..5 EV  | 0 / 0.01       |
| `contrast`, `highlights`, `shadows`, `whites`, `blacks`  | -100..100 | 0 / 1          |
| `texture`, `clarity`, `dehaze`, `vibrance`, `saturation` | -100..100 | 0 / 1          |

### `toneCurve` — Tone Curve

`rgb`, `r`, `g`, and `b` are point arrays. Each point has `x` and `y` in 0..1. Curves are sorted by x, duplicate x values within `1e-4` keep the last point, and at most 16 points survive normalization. Fewer than two valid points becomes the identity curve `[(0,0),(1,1)]`.

`parametric` has `highlights`, `lights`, `darks`, and `shadows` in -100..100 (default 0), plus split positions `split1` 10..40 (default 25), `split2` 40..60 (default 50), and `split3` 60..90 (default 75). The parametric fields have step 1.

### `hsl` — Color Mixer

`hue`, `sat`, and `lum` are each exactly eight numbers, in this order: `red`, `orange`, `yellow`, `green`, `aqua`, `blue`, `purple`, `magenta`. Every element is -100..100, default 0, step 1. HSL channel centers used for smooth weighting are 0°, 30°, 60°, 120°, 180°, 240°, 280°, and 320°.

### `colorGrading` — Color Grading

`shadows`, `midtones`, `highlights`, and `global` are wheels with `hue` 0..360 (default 0), `sat` 0..100 (default 0), and `lum` -100..100 (default 0). `blending` is 0..100 (default 50); `balance` is -100..100 (default 0). All defaults use step 1.

### `detail` — Detail

`sharpen.amount` is 0..150 (default 0), `radius` is 0.5..3 (default 1), `detail` is 0..100 (default 25), and `masking` is 0..100 (default 0). `nr.luma`, `nr.chroma`, and `nr.detail` are each 0..100 with defaults 0, 0, and 50 respectively. Steps are 1 except the sharpen radius, whose schema range is still authoritative even when a UI offers a finer step.

### `optics` — Optics & Effects

`vignette.amount` is -100..100 (default 0), `midpoint` 0..100 (50), `roundness` -100..100 (0), `feather` 0..100 (50), and `highlights` 0..100 (0). `grain.amount`, `size`, and `roughness` are each 0..100 with defaults 0, 25, and 50. `chromaticAberration.redCyan` and `blueYellow` are -100..100 (default 0). `distortion` is -100..100 (default 0). All steps are 1.

### `geometry` — Geometry & Crop

`crop.x` and `crop.y` are 0..1 (default 0); `crop.w` and `crop.h` are 0.01..1 (default 1). `aspect` is a string of at most 16 characters (default `"free"`). `angle` is -45..45° (default 0); `rotate90` is 0..3, rounded to an integer (default 0); `flipH` and `flipV` are booleans (default false).

`perspective.vertical` and `horizontal` are -100..100 (default 0), `rotate` is -10..10° (default 0), and `scale` is 50..150% (default 100). Geometry is interpreted in oriented normalized image space; `autoFill` adds scale for keystone/distortion so transformed frame borders do not expose transparent pixels.

### `local` — Masks

`local` contains at most 32 masks. A mask has `id` (string), `name` (maximum 64 characters, default `"Mask"`), `enabled` (default true), `invert` (default false), `amount` 0..100 (default 100), at most eight `components`, and a `LocalAdjust` object. Local adjustment fields are `exposure` -4..4 EV (default 0, step 0.01); `contrast`, `highlights`, `shadows`, `whites`, `blacks`, `temp`, `tint`, `saturation`, `clarity`, `dehaze`, `texture`, and `sharpness` are -100..100 (default 0); and `hue` is -180..180° (default 0).

Each component has an `id`, an operation `op` (`add`, `subtract`, or `intersect`), and `invert` (default false):

- `brush`: at most 500 strokes; each stroke has at most 5,000 `[x, y, pressure]` points, size 0.002..0.5 (default 0.05), feather 0..100 (50), flow 1..100 (100), and `erase`/`autoMask` booleans (false). Brush points are normalized source-space coordinates.
- `linear`: `x0`, `y0`, `x1`, `y1` each -1..2 (defaults 0.5, 0.3, 0.5, 0.6). The extended range permits a gradient handle beyond the image edge.
- `radial`: `cx`, `cy` each -1..2 (0.5), `rx` and `ry` 0.005..2 (0.25), `angle` -180..180° (0), and `feather` 0..100 (50).
- `luminance`: `min` and `max` 0..1 (defaults 0.5 and 1), `feather` 0..1 (default 0.1).
- `color`: up to five sampled linear-RGB `[r,g,b]` triples (the schema limits the array length; sample components themselves are finite numbers), with `tolerance` 1..100 (default 30). Samples are linear RGB 0..1 by contract.
- `ai`: `kind` is `subject`, `sky`, `background`, or `person`; `feather` is 0..100 (default 10).

Component alpha is combined in array order: add is union-like maximum, subtract removes alpha, and intersect multiplies alpha. Mask-level inversion and amount are applied after component combination. Source-space brush/AI textures and analytic components are all evaluated through the crop-to-source mapping; this keeps masks attached to the photograph as crop/geometry changes. UI handles may be expressed in crop space, but persisted mask coordinates are normalized image/source coordinates.

### `heal` — Healing

`heal` contains at most 64 spots. Each has `id`, `mode` (`heal` or `clone`, default heal), target `x`,`y` 0..1 (defaults 0.5), source `sx`,`sy` 0..1 (defaults 0.5), `radius` 0.002..0.2 (default 0.02), `feather` 0..100 (50), and `opacity` 0..100 (100). Coordinates are normalized source space and are sampled before global color adjustments.

### `lut` — LUT

`lut` is either `null` or `{ id: string, amount: 0..100 }`; the default is `null` and a missing value is transformed to null. The LUT is applied after global HSL/grading/vibrance in the renderer.

### `meta`

Metadata is not an editable group and is omitted from stack diffs. `source` is a bounded string (the application uses `user`, `ai-suggestion`, and `preset:<name>` conventions), `createdAt` is a number, and `aiEdited` is a boolean.

## Copying, interpolation, and diffs

`cloneStack` is a JSON-safe deep clone; defaults and copied mask arrays therefore do not share mutable arrays. `mergeGroups(dst, src, groups)` deep-copies only the named groups, then parses the result. It is used for copy/paste, presets, and sync; metadata remains that of `dst`.

`lerpStacks(a, b, t, groups)` starts from a clone of `a` and changes only the requested groups. Numeric fields are linear-interpolated; hue values take the shortest circular path around 360°. Tone curves are sampled over the union of their x positions, linearly blended, normalized, and capped at 16 points. For `geometry`, `local`, and `heal`, the operation is discrete: `t < 0.5` keeps `a`, while `t >= 0.5` selects a deep copy of `b`. LUT interpolation keeps `a` below the midpoint; when `b.lut` exists its amount scales with `t` (capped at 2× before schema clamping), and a null LUT becomes effective at the midpoint. At `t=0` the selected groups equal `a`; at `t=1` they equal `b` apart from schema normalization. Values are parsed/clamped at the end. Metadata is copied from `b` by design. `t` may be extrapolated up to 2 for amount sliders, although curves clamp samples to 0..1.

`diffStacks(a, b)` recursively reports changed numeric and primitive leaves, rounds numbers to two decimals, and skips all `meta` paths. Curves (`rgb`, `r`, `g`, `b`), `local`, and `heal` are summarized as item-count changes rather than emitting every point/stroke. This produces compact UI/AI explanations rather than a persistence patch.

# LumaAI — Step 0: Architecture Plan

LumaAI is a browser-based, non-destructive photo library and RAW/JPEG developer with GPU (WebGL2) rendering and AI-assisted edit suggestions. Everything except the cloud language-model call runs on the device.

## Decisions and stated assumptions

The request specifies a stack. The managed project template already provides React + TypeScript (strict) + Vite + Tailwind + Radix + Express/tRPC, so I keep that and note where I deviate.

| Requested | Chosen | Reason |
| --- | --- | --- |
| React 18 | React 19 (template) | Superset API; nothing in the spec depends on 18-only behavior. |
| Monorepo `/apps/web`, `/apps/server`, `/packages/*` | Single package with the same boundaries: `client/` (web), `server/` (proxy), `shared/editSchema.ts` + `shared/aiContract.ts` (edit-schema / ai contract packages), `client/src/core/shaders` (shaders package), `client/src/core/ai` (ai package) | Managed hosting builds one Dockerfile; module boundaries are kept and enforced by import direction (core never imports UI). |
| Fastify proxy to Anthropic API with key in env | Express + tRPC proxy to the **Manus built-in LLM gateway**, model `claude-sonnet-4-6` by default, configurable via `LUMA_AI_MODEL` | The platform provides server-side credentials (`MANUS_API_KEY`); no key ever reaches the browser. Same contract, rate limiting, zod validation, no image persistence. |
| Zustand | Zustand-style store implemented with React `useSyncExternalStore` (tiny `createStore`) | Avoids an extra dependency; identical semantics (selectors, actions outside React). |
| Dexie | Dexie 4 | as requested |
| OPFS for originals | OPFS when `navigator.storage.getDirectory` + `createWritable` exist, IndexedDB blob fallback (Safari) | feature detection |
| WASM LibRaw | `libraw-wasm` (LibRaw compiled to WASM, runs in its own Web Worker) with embedded-JPEG fallback | RAW decode is CPU-heavy (2–8 s for 24 MP); proxy-first UX with the embedded preview while the full decode runs. |
| ONNX Runtime Web / transformers.js | transformers.js (WebGPU → WASM fallback), lazily loaded on demand: CLIP ViT-B/32 (zero-shot scene/lighting + image embeddings) and SegFormer-B0 ADE20K (sky/person/background) | Models download only when the user enables on-device AI (~90 MB + ~15 MB, cached by the browser). Rule-based fallbacks run instantly and offline. |
| Golden-image shader tests | Color math is factored into pure TS (`colorMath.ts`) mirrored by the GLSL; Vitest covers the math. True GPU pixel-diff tests need a GPU browser runner (Playwright with `--use-gl=swiftshader`) and are listed as a gap if the CI browser is unavailable. | Honest constraint of the sandbox. |

Further assumptions: the white balance sliders are relative (−100..100) for both JPEG and RAW, because RAW is decoded with the camera's as-shot white balance. Soft proofing is out of scope; the output color space toggle (sRGB / Display P3) is implemented through `canvas` color spaces where supported. Closed-eye detection for culling requires a face-landmark model and is implemented only when the browser exposes the Shape Detection `FaceDetector` (otherwise reported as "not available"). Generative inpainting is replaced by patch-based heal/clone with source auto-suggest.

## Folder tree

```
lumaai/
  shared/
    editSchema.ts          # versioned zod schema, defaults, migrations, lerp, diff, skin rail
    aiContract.ts          # LLM system prompt, JSON schema, zod validator, clamp + merge
  server/
    routers.ts             # tRPC: ai.suggest (NL editing), ai.health
    ai/proxy.ts            # LLM call, retry-once-on-invalid, rate limiter
  client/
    public/                # manifest.webmanifest, sw.js, icons, sample photo, manus-routes.json
    src/
      core/
        store/             # createStore, app store (library, develop, ui)
        db/                # Dexie schema, OPFS originals, catalog backup
        decode/            # native decode, RAW (libraw worker), EXIF (exifr), hashing
        shaders/           # GLSL sources: prep, blur, main, mask, local, detail, display
        engine/            # WebGL2 pipeline, textures, LUTs, histogram, tiled full-res render
        color/             # colorMath.ts (curves, WB, Lab, wheels) — tested
        presets/           # 50+ built-ins, applyPreset, JSON/XMP/.cube import
        ai/                # stats, autoEnhance, scene, recommend, styleMatch, culling, taste, ml
        export/            # encode, resize, exif writer, watermark, filename template, zip, queue
        masks/             # brush rasterizer, AI mask cache
        history/           # command-pattern undo/redo, snapshots
        shortcuts.ts
      components/          # UI: library/, develop/, export/, ai/, common/
      pages/App shell
  docs/                    # color-pipeline.md, edit-schema.md, ai-contracts.md, deploy.md
```

## Edit schema (TypeScript types)

The authoritative source is `shared/editSchema.ts` (zod, clamps on parse). The inferred types are:

```ts
type Point = { x: number; y: number };                     // 0..1
interface EditStack {
  version: 2;
  basic: { temp; tint; exposure /*-5..5 EV*/; contrast; highlights; shadows; whites; blacks;
           texture; clarity; dehaze; vibrance; saturation }  // others -100..100
  toneCurve: { rgb: Point[]; r: Point[]; g: Point[]; b: Point[];
               parametric: { highlights; lights; darks; shadows; split1; split2; split3 } };
  hsl: { hue: number[8]; sat: number[8]; lum: number[8] };   // red..magenta, -100..100
  colorGrading: { shadows: Wheel; midtones: Wheel; highlights: Wheel; global: Wheel;
                  blending /*0..100*/; balance /*-100..100*/ };   // Wheel = {hue 0..360, sat 0..100, lum -100..100}
  detail: { sharpen: { amount 0..150; radius 0.5..3; detail; masking };
            nr: { luma; chroma; detail } };
  optics: { vignette: { amount; midpoint; roundness; feather; highlights };
            grain: { amount; size; roughness };
            chromaticAberration: { redCyan; blueYellow }; distortion };
  geometry: { crop: { x; y; w; h }; aspect: string; angle /*-45..45*/; rotate90 /*0..3*/;
              flipH; flipV; perspective: { vertical; horizontal; rotate; scale } };
  local: Mask[];      // { id, name, enabled, invert, amount, components: MaskComponent[], adjust: LocalAdjust }
  heal: HealSpot[];   // { id, mode: 'heal'|'clone', x, y, sx, sy, radius, feather, opacity }
  lut: { id: string; amount: number } | null;
  meta: { source: 'user' | 'ai-suggestion' | `preset:${string}`; createdAt: number; aiEdited: boolean };
}
type MaskComponent =
  | { type: 'brush'; op; invert; strokes: { points: [x, y, pressure][]; size; feather; flow; erase; autoMask }[] }
  | { type: 'linear'; op; invert; x0; y0; x1; y1 }
  | { type: 'radial'; op; invert; cx; cy; rx; ry; angle; feather }
  | { type: 'luminance'; op; invert; min; max; feather }
  | { type: 'color'; op; invert; samples: [r, g, b][]; tolerance }
  | { type: 'ai'; op; invert; kind: 'subject' | 'sky' | 'background' | 'person'; feather };
// op: 'add' | 'subtract' | 'intersect'
```

Migrations are applied by `migrateEditStack(any)`; v1 → v2 converts numeric vignette/grain and degree rotation.

## Shader pipeline

```
 original file ──decode (native / libraw worker)──► ImageBitmap (orientation applied)
        │                                   └─► proxy (≤2048 px long edge) for interaction
        ▼
 [P0 source tex RGBA8 sRGB, mipmapped]
        │  heal/clone spots (source space, low-freq color transfer via mip LOD)
        │  linearize (sRGB EOTF → linear)
        │  geometry: crop · straighten · rotate90 · flip · perspective · lens distortion · CA removal
        ▼
 [P1 linear RGBA16F working image]
        ├──► [B] downsample + separable Gaussian: base (r≈1.5%), wide (r≈6%), dark-channel → blur textures
        ▼
 [P2 main] white balance → exposure → tone (highlights/shadows/whites/blacks/contrast, filmic shoulder)
           → texture/clarity/dehaze (multi-scale local contrast vs. blur textures)
           → parametric + point tone curves (RGB, R, G, B as 1D LUT texture)
           → HSL mixer (8 channels, smooth hue weights) → color grading (3-way + global, blending/balance)
           → vibrance/saturation (skin-protected vibrance) → 3D LUT (.cube, trilinear)
        ▼
 [P3 per mask] mask alpha = combine(components: brush tex, linear, radial, luminance, color, AI tex; add/subtract/intersect; invert)
               → local adjustments blended by alpha (ping-pong)
        ▼
 [P4 detail] noise reduction (edge-aware bilateral, separate luma/chroma) → sharpen (unsharp, radius, detail, edge masking)
        ▼
 [P5 output] vignette (post-crop, highlight protection) → grain (luma-modulated, sized) → output transform
             (linear → sRGB or Display P3 encode) → RGBA8
        ▼
 [Display] zoom/pan, before/after split, clipping overlay (J), mask overlay → canvas
 [Histogram] P5 output downsampled to 256 px → readPixels → RGB + luma histogram
 [Export] same graph at full resolution in 2048 px tiles with an 8 px apron; blur textures from the
          whole-image proxy are shared across tiles, so tiles match the proxy without seams.
```

## AI prompt contract (natural-language editing)

The server receives `{ prompt, preview (JPEG data URL, ≤768 px), stats, currentStack, sceneHint }` and never stores the image. System prompt (abridged — full text in `shared/aiContract.ts` and `docs/ai-contracts.md`):

> You are LumaAI's photo-editing assistant. You receive a downscaled preview, measured image statistics, and the current edit stack. Produce ABSOLUTE target values for the listed controls that fulfil the user's request while keeping the photo natural. Never shift skin hues by more than ±15; keep highlights unclipped unless asked. Respond with ONLY a JSON object matching the schema. Omit controls you do not change.

JSON schema of the reply:

```json
{
  "summary": "string (≤160 chars)",
  "confidence": "number 0..1",
  "basic":        { "temp|tint|exposure|contrast|highlights|shadows|whites|blacks|texture|clarity|dehaze|vibrance|saturation": "number" },
  "parametric":   { "highlights|lights|darks|shadows": "number -100..100" },
  "hsl":          { "hue|sat|lum": { "red|orange|yellow|green|aqua|blue|purple|magenta": "number" } },
  "colorGrading": { "shadows|midtones|highlights|global": { "hue": 0, "sat": 0, "lum": 0 }, "blending": 50, "balance": 0 },
  "detail":       { "sharpenAmount": 0, "noiseReduction": 0 },
  "effects":      { "vignette": 0, "grain": 0 },
  "reasons":      [ { "group": "basic|toneCurve|hsl|colorGrading|detail|optics", "why": "string" } ]
}
```

Validation: zod parse; on failure the server retries once, feeding back the zod error. Then all values are clamped to schema ranges, `protectSkin()` is applied, and the result is returned as a ghost edit with a diff.

## Phase plan

1. Scaffolding, import JPEG/PNG/WebP, WebGL pipeline + Basic + histogram, undo/redo, IndexedDB persistence, JPEG export.
2. Tone curve, HSL, color grading, detail, optics, crop/geometry, before/after, zoom/pan, shortcuts.
3. Library: virtualized grid, ratings/flags/labels, collections + smart collections, filters/sort, metadata, batch sync, virtual copies, stacks, snapshots, history.
4. Presets (50+ built-ins, hover preview, amount, JSON/XMP/.cube import), RAW via libraw-wasm.
5. Local adjustments (brush/linear/radial/luminance/color), healing.
6. AI: Auto Enhance, scene + preset recommender, backend proxy, NL editing.
7. AI: segmentation masks, style match, smart culling, taste profile.
8. Export queue/watermark/ZIP, PWA/offline, accessibility, performance, docs, tests.

## Design

Style candidates considered (probabilities are tail samples): darkroom-instrument minimalism, a calibrated-lab neutral console (0.07), and a cinematic slate with film-edge motifs (0.05). The request already fixes the style (dark, neutral-gray, professional, color-accurate surroundings), so I chose the **calibrated-lab neutral console**.

- **Design movement**: Swiss instrument design meets broadcast-monitor UI; neutral and quiet so the photo is the only saturated thing on screen.
- **Core principles**: neutral surroundings (all chrome is achromatic, L* 12–28); density over decoration; every value is visible and editable; state is always reversible.
- **Color philosophy**: neutral greys measured in OKLCH with chroma 0 so they don't bias color judgment. A single accent — "Luma Amber" `#E8A33D` — marks active state and AI, used sparingly in thin strokes, never as large fills near the image.
- **Layout paradigm**: three-column workspace — left navigator/collections or presets, central canvas, right instrument stack of collapsible panels — with a filmstrip at the bottom. No centered marketing layouts.
- **Signature elements**: hairline 1 px dividers with tick marks on sliders; mono-spaced numeric readouts; the AI "ghost" state shown as a dashed amber outline.
- **Interaction philosophy**: direct manipulation (scrub labels, drag on the canvas, keyboard first); double-click resets; nothing commits without the user's confirmation.
- **Animation**: 120–160 ms ease-out for panel collapse and toasts; no motion on the image itself; respects `prefers-reduced-motion` (all transitions disabled).
- **Typography**: IBM Plex Sans (UI, 11–13 px, medium labels) + IBM Plex Mono (numbers, EXIF). Panel titles are 11 px uppercase with tracking.
- **Brand essence**: a private, GPU-fast photo developer that suggests and never imposes — for photographers who want AI help without giving up control. Precise, calm, trustworthy.
- **Brand voice**: brief and technical. Examples: "Suggestion ready — preview it, then keep what you like." / "Your photos stay on this device."
- **Wordmark & logo**: lowercase "luma" in Plex Sans semibold, with the "a" replaced by a half-filled circle (a histogram/exposure glyph) in Luma Amber, followed by a small "AI" in mono.
- **Signature brand color**: Luma Amber `#E8A33D`.

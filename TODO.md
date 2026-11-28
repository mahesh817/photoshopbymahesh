# LumaAI — outcome checklist

Status of each spec clause. `[x]` = implemented and exercised (evidence in parentheses); `[~]` = implemented with a documented limitation.

## Principles
- [x] Non-destructive JSON edit stack, versioned and migrated (`shared/editSchema.ts`, vitest schema tests)
- [x] WebGL2 float16 linear working space, RGBA8 fallback (`docs/color-pipeline.md`, golden 34/34)
- [x] Interactive ~2K proxy, full-res render on idle, tiled full-res export (e2e export 2496x1664)
- [x] AI ghost edits with Accept / Reject / Amount 0–200% and per-group "why" (e2e auto-enhance accept)
- [x] Privacy: only a downscaled preview plus stats leave the device; the server persists no images (`server/ai`, docs/ai-contracts.md)

## Library
- [x] Import via drag/drop, picker and folder, with progress and SHA-256 dedupe (e2e import)
- [x] Virtualized grid, loupe, survey/compare, filmstrip
- [x] EXIF via exifr, ratings, flags, color labels, keywords, captions
- [x] Collections, smart collections, search/filter/sort
- [x] Virtual copies, stacks, batch sync / copy-paste / preset, catalog backup and restore
- [~] RAW via LibRaw WASM, decoded at 8 bits per channel before float upload

## Develop
- [x] Histogram, Basic, Tone Curve (parametric and point, monotone spline matching the LUT), HSL + TAT, Color Grading, Detail, Optics, Geometry/Crop, Local masks, Healing, Presets, Snapshots, History, Info
- [x] Double-click reset, Shift fine control, label scrub, Alt clipping, before/after (split / side / `\`), zoom fit/fill/100/200/pinch, pan, WB eyedropper, pixel readout, sRGB/P3 toggle
- [x] Edits persist, including a flush on pagehide or hidden tab (e2e persist after reload)

## Presets
- [x] 50+ built-ins, hover preview, amount 0–200% (e2e preset)
- [x] JSON / XMP (unmapped-field report) / .cube import; create from current edits

## Export
- [x] JPEG/PNG/WebP/AVIF (AVIF where the browser can encode it), quality, resize, output sharpening, color space, metadata, watermark, filename templates
- [x] Batch queue with progress/cancel, ZIP, full-res tiled (e2e export)

## AI
- [x] Auto Enhance with confidence and per-group why
- [x] Smart Preset Recommender: top 6, diversified, auto-tuned amount (vitest diversify)
- [x] Natural-language edit: strict zod JSON, one retry, clamped, ghost with diff; model set by env var
- [x] Style Match
- [x] AI masks (subject/sky/background) with refine, feather, invert and cache; heuristic fallback offline
- [~] Smart Culling: sharpness, exposure and duplicates; closed-eye detection is heuristic
- [x] Taste Profile screen: view, enable/disable, export, import, reset, delete
- [x] Safety rails: clamping, skin protection, confidence gating, undoable, "AI-edited" tag, offline fallback

## UI / quality
- [x] Dark pro UI with optional light theme, resizable/collapsible panels, touch/pinch
- [x] Shortcut map and `?` cheat sheet, empty states, onboarding tour with sample photos, skeletons, toasts
- [x] PWA: manifest, icons and service worker (production) for offline editing
- [x] Strict TS, ESLint, no `any`; vitest 50/50; golden 34/34; Playwright E2E 8/8
- [x] Docs: color pipeline, edit schema, AI contracts, deploy; `.env.example`

## Known gaps (honest)
- No generative inpainting; healing is patch-based heal/clone.
- Local ML models download on first use; heuristic fallbacks run until then.
- Under software GL, preset recommendation thumbnails render slowly.
- The main JS chunk is about 0.9 MB before gzip.

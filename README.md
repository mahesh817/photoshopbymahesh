# LumaAI

LumaAI is a browser-based, non-destructive RAW/JPEG photo editor. It keeps the original untouched, stores a versioned edit stack locally, and renders edits through a WebGL2 pipeline. AI suggestions are reversible: preview them as a ghost edit, then accept or reject them.

## Features

- RAW/JPEG/PNG/WebP library workflow with proxy-first previews and local IndexedDB/OPFS storage.
- WebGL2 linear-light rendering with float16 intermediates when supported, sRGB/Display P3 output, histogram/clipping readback, and tiled full-resolution export.
- Basic exposure and tone controls, curves, HSL, three-way color grading, detail/noise reduction/sharpening, optics/effects, geometry/crop, LUTs, local masks, healing, presets, snapshots, and undo/redo.
- Local AI features including conservative auto enhance, scene/preset recommendation, style match, segmentation masks, smart culling, and a taste model. transformers.js uses WebGPU when available and WASM otherwise.
- Optional natural-language editing through a server-side tRPC proxy. Only a downscaled preview (≤768px target, ≤700k data URL), statistics, prompt, and compact current values are sent; originals and edit files stay on the device.

## Architecture

```text
browser
  ├─ React/Vite UI
  ├─ IndexedDB + OPFS originals/catalog/edit stacks
  ├─ decode workers (native image / libraw-wasm)
  ├─ WebGL2 renderer: prep → analysis blur → main color → masks → detail → output → display
  └─ local AI (transformers.js, then heuristic fallback)
                         │
                         ▼
                  Express + tRPC /api
                         │
                         └─ validated, rate-limited LLM proxy
```

The source boundaries are intentionally small: `shared/editSchema.ts` owns the serializable v2 edit contract, `shared/aiContract.ts` owns the LLM request/response contract, `client/src/core/color` mirrors pure shader math for tests, `client/src/core/shaders` contains GLSL, and `client/src/core/engine` owns GPU pass orchestration. See [`docs/color-pipeline.md`](docs/color-pipeline.md), [`docs/edit-schema.md`](docs/edit-schema.md), and [`docs/ai-contracts.md`](docs/ai-contracts.md) for contracts.

## Install and run

```bash
pnpm install
pnpm dev
pnpm test
pnpm check
python3 tests/golden/run_golden.py
python3 tests/e2e/test_e2e.py   # with `pnpm dev` running; E2E_URL overrides http://localhost:3000
```

## GitHub Pages

The included Pages workflow builds the browser editor as a static site. Local photo editing, browser storage, WebGL rendering, and on-device AI work in the browser. The optional natural-language AI proxy and Manus sign-in require the Node server and its private environment variables, so those server features are not available on GitHub Pages. The sample photo is bundled with the site and does not depend on Manus storage.

GitHub Pages deployment uses the repository path automatically, including app routes and the service worker. In the repository's **Settings → Pages**, select **GitHub Actions** as the build source before the first deployment. To build locally for the `photoshopbymahesh` repository:

```bash
VITE_BASE_PATH=/photoshopbymahesh/ pnpm build:static
```

The generated static site is in `dist/public`.

`pnpm dev` starts the Express server with Vite middleware. For production, use `pnpm build` followed by `pnpm start`; deployment notes are in [`docs/deploy.md`](docs/deploy.md). The golden and E2E runners need Python Playwright with Chromium (software GL works: `--use-angle=swiftshader`) and Pillow. The golden runner renders every shader stage through the development-only `/dev/golden` route and compares against `tests/golden/refs` (`--update` rewrites references). The E2E runner covers import, opening Develop, a slider edit, undo/redo, a preset, accepting Auto Enhance, persistence across reload, and a full-resolution JPEG export.

## Browser support and feature detection

The primary renderer requires WebGL2. `EXT_color_buffer_float` enables RGBA16F working targets; without it the renderer falls back to RGBA8 intermediates. `drawingBufferColorSpace` is detected for Display P3 canvas presentation. OPFS is used when the Storage Foundation methods are available, with IndexedDB blob storage as the fallback. WebGPU is preferred by transformers.js for local models, with WASM fallback. Model downloads are lazy and cached by the browser.

A browser with a GPU/WebGL2 context, IndexedDB, and modern workers provides the best experience. The editor does not assume P3 canvas support, persistent OPFS, WebGPU, Shape Detection, or a face-landmark model; each optional capability degrades to a documented fallback.

## Known tradeoffs

- RAW files are currently decoded at 8-bit precision by libraw-wasm at the texture boundary; float16 processing begins after upload.
- Local ML models download on first use and can be large; heuristic fallbacks are used while unavailable.
- There is no generative inpainting. Healing is patch-based heal/clone.
- Closed-eye detection is heuristic-limited and reports limited availability when the browser lacks a suitable detector/model.
- Float color targets, P3 presentation, and high-resolution zoom depend on browser/GPU capabilities. Tiled export shares proxy-derived blur textures to prevent seams, which favors preview consistency over recomputing full-resolution blur per tile.
- The LLM proxy is optional, networked, rate-limited, and provider-retention behavior is outside the app's control. It never receives the original file.

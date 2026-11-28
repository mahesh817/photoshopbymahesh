# LumaAI color pipeline

LumaAI keeps edits as instructions over an untouched original. The browser renders a small proxy for interaction and uses the same graph for high-resolution tiles and export. The authoritative pass wiring is `client/src/core/engine/renderer.ts`; the shader bodies are in `client/src/core/shaders/sources.ts`.

## Working space and precision

Uploaded source textures are RGBA8 textures with mipmaps. Browser/native decoders and the LibRaw path currently provide 8-bit pixels to this texture boundary (see the tradeoff in the root README). The prep shader applies the sRGB electro-optical transfer function (`toLin`) before any exposure, white balance, or geometric sampling is used for the working image.

Intermediate render targets use RGBA16F when `EXT_color_buffer_float` is available. The renderer exposes this as `F16`; otherwise it deliberately falls back to RGBA8 so WebGL2 devices without float color targets still render. Float targets are linear-light RGB with alpha, and are used for prep, blur, main, local, and detail passes. The curve LUT is uploaded as a 1024×1 RGBA16F texture. There is no RGBA32F storage target in the current renderer; `Float32Array` is used for float readback/sampling, so the documented float16/32 boundary is half-float GPU storage with 32-bit CPU readback. Final output targets are always RGBA8. The main color stages temporarily use a pure gamma-2.2 perceptual encoding (`toP`/`fromP`) for tone, contrast, curves, HSL, and grading; this is not a replacement for the linear-light working buffer.

The relative white-balance controls produce luminance-preserving linear multipliers. Exposure is an EV gain (`exp2(exposure)`). Luma uses Rec.709 coefficients `(0.2126, 0.7152, 0.0722)` throughout the GLSL and TypeScript helpers.

## Exact pass order

`Renderer.renderRegionInternal` executes this order for every interactive, 1:1, thumbnail, or export region:

1. **Prep (`PREP_FRAG`, P1).** Crop-space coordinates are mapped to source coordinates, including 90-degree rotation, flips, straighten/perspective keystone, and lens distortion. The source is mip-sampled, chromatic aberration is sampled per channel, and healing/clone spots are applied. Source sRGB is decoded to linear RGB. Pixels outside the transformed source receive transparent alpha.
2. **Analysis/downsample (`DOWN_FRAG`, B).** The prep image is reduced to an analysis texture containing luma and dark-channel values. Two separable Gaussian blurs are then made by horizontal and vertical `BLUR_FRAG` passes: a narrow base blur (about 1.2% of the 320px analysis size) and a wide blur (about 4.5%). These whole-image proxy textures are shared by later local-contrast work.
3. **Main global color (`MAIN_FRAG`, P2).** In shader order: linear white balance and exposure; texture; clarity against the base blur; dehaze using the wide dark channel; highlights/shadows/whites/blacks in perceptual luminance; contrast; highlight shoulder/filmic roll-off; parametric and point RGB/R/G/B tone curve LUT; eight-channel HSL mixer; three-way plus global color grading; vibrance and saturation (with a skin-hue rail for positive vibrance); and optional trilinear 3D LUT. The result is converted back to linear RGB.
4. **Local masks (`LOCAL_FRAG`, P3).** Each enabled mask is applied in stack order using ping-pong targets. Component alpha is combined with add, subtract, or intersect, then mask inversion and amount are applied. Components are brush/AI textures, linear, radial, luminance, or sampled color masks in source-normalized coordinates. Local white balance, exposure, tone, contrast, color, texture, and sharpness are blended by the resulting alpha.
5. **Detail (`DETAIL_FRAG`, P4).** When needed, edge-aware bilateral luma/chroma noise reduction runs first, followed by unsharp sharpening with radius/detail/masking controls. Optional export sharpening is added to the sharpen amount.
6. **Output (`OUTPUT_FRAG`, P5).** Vignette is applied after crop and protects highlights; grain is added with luma modulation and size/roughness controls. If Display P3 is selected, the implementation applies the shader's `SRGB_TO_P3` matrix to the linear RGB result. The output is then encoded to sRGB transfer values, clamped to 0..1, and written to RGBA8.
7. **Display (`DISPLAY_FRAG`).** The output texture is composited into the canvas with zoom/pan, before/after or split view, clipping colors, mask overlay, checkerboard transparent pixels, and background. Only this default-framebuffer pass accounts for the canvas's inverted viewport convention.

The display pass is not part of exported pixels. Histogram readback copies the output to a texture no larger than 256px on its long edge and bins the resulting 8-bit output into RGB and luma histograms.

## Geometry and coordinate spaces

The editor uses image coordinates with y downward. Crop rectangles, linear/radial/luminance/color mask controls, healing spots, and AI-mask textures use normalized source-oriented coordinates. A mask brush is rasterized into a source-space alpha texture. `cropToSource` is the shared mapping from crop space to source space; `sourceToCrop` numerically inverts it for overlays and tools. Geometry auto-fill binary-searches additional scale so sampled frame borders stay inside the source after keystone or lens distortion.

## Proxy, full resolution, and tiled export

The interactive proxy is at most 2048px on its long edge. If a full-resolution source is attached, the renderer uses it for 1:1 regions when the crop is large enough to benefit; otherwise it keeps using the proxy. `renderHiRes` draws the visible crop-space region into a high-resolution texture for zoom.

`renderFull` divides an export into tiles no larger than the requested tile size (default 1536px, capped below the device's maximum texture size). Each tile has a 16px apron, is rendered through the same pass graph, and only the core region is copied into the final output. Blur textures remain shared from the whole-image proxy so local-contrast behavior is stable across tile boundaries. The tiled loop yields between tiles and supports progress callbacks and `AbortSignal` cancellation.

## Output color spaces and feature detection

The public render option is `srgb` or `display-p3`. The output shader performs the P3 transform when requested; the renderer also sets `drawingBufferColorSpace` when the WebGL context exposes it. `Renderer.caps.p3Canvas` reports that capability. `floatTargets` reports `EXT_color_buffer_float`; absence causes the RGBA8 intermediate fallback. WebGL2 itself is required and a missing context throws a clear error.

A P3-capable display/canvas is not assumed: exports are still encoded through the shader, while canvas presentation falls back to the browser's supported color space. Color-management behavior can therefore differ between browsers and monitors.

## Golden tests

`tests/golden/run_golden.py` opens `/dev/golden` in Chromium using SwiftShader/ANGLE WebGL2, waits for `window.__golden.done`, and checks each reported stage's semantic result plus PNG references under `tests/golden/ref/`. Existing references cover identity, exposure, tone, HSL, grading, local-mask variants, geometry, optics, healing, detail, LUT, and tiled-export matching. A mean absolute RGB difference above 3/255 fails a reference comparison. Run:

```bash
python3 tests/golden/run_golden.py
python3 tests/golden/run_golden.py --update  # intentionally rewrite references
```

The ordinary Vitest suite tests the pure TypeScript color math mirrored by GLSL. True GPU pixel-diff coverage requires the Chromium/SwiftShader runner; it is not silently replaced by a CPU approximation when that browser dependency is unavailable.

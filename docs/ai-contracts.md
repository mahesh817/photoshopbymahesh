# AI contracts and privacy

LumaAI keeps photo editing local by default. The natural-language suggestion endpoint is a narrow server proxy to the Manus built-in LLM gateway; the browser never receives a provider key. The shared contract lives in `shared/aiContract.ts`, and the server flow is in `server/ai/proxy.ts` and `server/routers.ts`.

## System prompt contract

The system prompt identifies the model as LumaAI's non-destructive RAW/JPEG editing assistant. It receives the user's request, a downscaled preview of the photo as currently edited, measured statistics, and compact current edit values. It must return absolute target values, not deltas, and omit controls it is not changing. It is told to keep edits natural, avoid clipping, justify extremes, protect skin, and respond with one JSON object only—no Markdown fence or prose.

The safety rules in the prompt are: red/orange hue shifts stay within about ±15; orange saturation stays within about ±30; midtone grading saturation is at most 25 when people are present; if `clipHigh` exceeds 0.5%, exposure/whites should not increase without lowering highlights; and values beyond ±70 need a clear reason. These are guidance to the model, not the security boundary—server-side parsing and clamping remain authoritative.

## Request schema

`AiRequestSchema` accepts:

- `prompt`: string, 2–600 characters.
- `preview`: a base64 data URL matching `data:image/(jpeg|webp|png);base64,...`, at most 700,000 characters. The UI contract targets a preview no larger than 768px on its long edge (roughly 700k maximum encoded data); it is never the original file.
- `stats`: `AiStatsSchema`, with finite numeric `meanLuma`, `p5`, `p50`, `p95`, `clipHigh`, `clipLow`, `colorfulness`, `skinFraction`, `noiseSigma`, `wbTemp`, and `wbTint`, plus `scene` and `lighting` strings of at most 40 characters.
- `current`: a record of compact current-stack values. It is structurally unknown at the wire boundary and is serialized into the prompt; the browser's full original is not sent.

The current implementation does not accept an extra `sceneHint` field; scene and lighting are carried in `stats`. Unknown request fields are rejected by the zod object contract's normal behavior when used through the tRPC input parser.

## Response schema

`AiSuggestionSchema` accepts a sparse suggestion:

- `summary`: string, maximum 400 characters, default empty.
- `confidence`: finite number in 0..1, default 0.6.
- `basic`: optional sparse object over `temp`, `tint`, `exposure`, `contrast`, `highlights`, `shadows`, `whites`, `blacks`, `texture`, `clarity`, `dehaze`, `vibrance`, and `saturation`; each value is finite and later clamped to the edit schema ranges.
- `parametric`: optional sparse `highlights`, `lights`, `darks`, `shadows` values.
- `hsl`: optional sparse `hue`, `sat`, and `lum` objects over red, orange, yellow, green, aqua, blue, purple, and magenta.
- `colorGrading`: optional sparse shadow/midtone/highlight/global wheels (`hue`, `sat`, `lum`), plus `blending` and `balance`.
- `detail`: optional `sharpenAmount` and `noiseReduction`.
- `effects`: optional `vignette` and `grain`.
- `reasons`: at most 12 `{ group: string ≤40, why: string ≤400 }` entries.

A valid zod shape may contain finite values outside editor ranges because `AiSuggestionSchema` validates type/finite-ness and `applySuggestion` performs the authoritative range clamp. This allows a safe, deterministic repair step rather than trusting model output.

## Parse, validate, retry, and apply

`extractJson` first removes an optional ` ```json ` fence, tries the whole trimmed response, and otherwise parses the substring between the first `{` and last `}`. Fenced responses and prose-wrapped JSON are therefore tolerated, but malformed or absent objects fail.

The proxy validates the parsed object with `validateSuggestion`, which returns a compact zod error when invalid. The first invalid or empty model response is appended to the conversation with a request to reply with only valid JSON and is retried exactly once. A second failure raises a `BAD_GATEWAY` tRPC error; it is not silently applied.

`applySuggestion` deep-clones the current stack, changes only supplied fields, clamps basic/parametric/HSL/detail/effect values, wraps grading hue modulo 360, clamps wheel saturation/luminance and blending/balance, then sets `meta.source` to `ai-suggestion`, refreshes `createdAt`, and sets `meta.aiEdited: true`. It calls `protectSkin` before returning. At default strength 1, red/orange/yellow HSL hue limits become 15/12/20, orange saturation 30, orange luminance 35, midtone grading saturation 25, basic saturation 45, and tint 35; a caller may pass a lower skin-protection strength for a softer rail. The UI presents the result as a reversible ghost edit until the user accepts it.

## Privacy and server behavior

Only a downscaled preview data URL (at most about 700k characters, normally ≤768px long edge), compact statistics, the user's text, and compact current values are sent to the proxy. Originals, full-resolution pixels, IndexedDB/OPFS contents, and generated edit files are not uploaded by this feature. The proxy does not persist the request, image, response, or prompt; it only holds the in-memory request while invoking the gateway. Provider retention policies are outside this app's control, so users should still treat a cloud suggestion as a network operation.

The model is selected by `LUMA_AI_MODEL`; the default is `claude-sonnet-4-6`. `MANUS_API_KEY` and `MANUS_API_URL` remain server-side. `ai.status` reports availability only when both are present and returns the selected model name.

Requests are rate-limited before the LLM call by an in-memory token bucket keyed by the first `x-forwarded-for` address or socket address. Each key starts with a burst of 8 tokens and refills at 6 tokens per minute. A depleted bucket returns `TOO_MANY_REQUESTS`; the map is pruned when it grows beyond 5,000 keys. This is a per-process limiter, not a distributed quota, so horizontally scaled deployments should add an external gateway limiter if stronger global enforcement is required.

## Local AI features

Non-language-model AI features run in the browser and do not need the server proxy:

- **Auto Enhance** combines measured histogram/white-balance/noise statistics with conservative heuristics and offers an editable suggestion.
- **Scene/preset recommender** uses scene, lighting, histogram, and CLIP-style embeddings when available to rank candidate presets.
- **Style match** compares image embeddings and proposes a reversible edit/preset match; it does not upload the image.
- **Segmentation masks** use transformers.js with CLIP ViT-B/32 for scene/lighting and SegFormer-B0 ADE20K for subject/sky/person/background-style masks when models are enabled. WebGPU is preferred and WASM is the fallback.
- **Heuristic fallback** keeps auto enhance, recommendation, and culling useful when a model is unavailable, too slow, or still downloading. Model files are downloaded lazily on first use and cached by the browser.
- **Culling** uses available blur/exposure/face/closed-eye signals. Closed-eye detection is intentionally heuristic-limited: when the browser lacks the relevant face detector/model it reports limited availability rather than claiming reliable detection.
- **Taste model** learns local preference signals from accepted/rejected suggestions and preset choices. It ranks future recommendations; it does not rewrite a photo without confirmation.

Large model inference is culled to the active photo, selected batch, or low-resolution proxy rather than every library original. Local masks and all accepted edits remain in the browser's edit stack/storage. There is no generative inpainting endpoint; healing is patch-based heal/clone.

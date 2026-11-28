# LumaAI — UI build contracts (for parallel workers)

Project root: `/home/ubuntu/lumaai` (React 19 + TS strict + Vite 7 + Tailwind 4 + shadcn/Radix in `client/src/components/ui`, wouter, sonner toasts, zustand, lucide-react icons). Aliases: `@/` → `client/src`, `@shared/` → `shared`.
The dev server is already running on port 3000 (`pnpm dev`, do NOT start another one, do NOT restart it). Type-check with `cd /home/ubuntu/lumaai && npx tsc --noEmit -p .` and tests with `npx vitest run`. Never use `any`. No placeholders/TODOs, no mock features: every control must really change state that persists and renders.

## Design system
Dark neutral-grey pro UI (chroma-0 greys), compact (12px body, 11px labels, 24px control rows), accent "Luma Amber" = `text-primary` / `bg-primary` (#E8A33D). Fonts: IBM Plex Sans (UI) and `font-mono` IBM Plex Mono for numbers. Tailwind tokens: `bg-panel`, `bg-panel-2`, `bg-canvas`, `border-border`, `text-muted-foreground`. Section headers uppercase 11px tracking-wide (use `PanelSection`). Use subtle hover states, no gradients/drop-shadows on panels. Accessible: buttons have aria-labels/titles, keyboard focusable.

## Shared primitives (already written — use them)
- `@/components/luma/ParamSlider` — `ParamSlider {label,value,min,max,def?,step?,onChange(v) /*live*/,onCommit(v) /*on release*/,format?,track? /*css gradient*/,clipPreview?,disabled?,centered?}`. Double-click reset, Shift fine, label scrub, Alt clipping preview.
- `@/components/luma/PanelSection` — `PanelSection {id,title,defaultOpen?,edited?,onReset?,actions?,children}`.
- `@/components/luma/Wordmark` — `Wordmark`, `LumaMark`.
- `@/core/store/ui` — `useUi` (exportOpen/exportIds/openExport(ids), syncOpen/syncIds/openSync(ids), catalogOpen, cheatSheetOpen, leftOpen/rightOpen/filmstripOpen, set(k,v)).

## Edit stack
`shared/editSchema.ts` — read it. Key exports: `EditStack`, `defaultEditStack()`, `cloneStack`, `BASIC_RANGES` (min/max/def/step per basic key), `HSL_CHANNELS`, `EDIT_GROUPS`, `GROUP_LABELS`, `isDefaultGroup(stack, group)`, `mergeGroups(dst, src, groups)`, `lerpStacks`, `diffStacks`, `normalizeCurve`, `IDENTITY_CURVE`, `sampleCurveLinear`.

## Develop store (`@/core/store/develop` → `useDevelop`)
Pattern for any control:
```ts
const v = useDevelop(s => s.stack.basic.exposure);
const update = useDevelop(s => s.update);
const commit = useDevelop(s => s.commit);
<ParamSlider value={v} onChange={x => update(s => { s.basic.exposure = x; })} onCommit={() => commit("Exposure")} .../>
```
`update(fn)` mutates a clone live (renders immediately, not recorded); `commit(label)` records one undo step (no-op if unchanged) and persists (debounced). `apply(stack,label)` sets+records a whole stack. `resetGroup(group|"all")`. `undo/redo/jumpTo(i)`, `history.entries[{label,ai,at,stack}]`, `history.index`, `historyVersion` (subscribe to it to re-render history lists). `setPreview(stack|null)` = temporary hover preview (presets). `setGhost/acceptGhost/rejectGhost/setGhostAmount` = AI/preset ghost edits. `tool` + `setTool(t)` toggles ('crop','wb','tat','brush','linear','radial','heal','colorSample','maskBrush'). `histogram` (r,g,b,l: Uint32Array-ish arrays of 256 bins? — check `Histogram` in `client/src/core/engine/renderer.ts`), `clipping`, `set(k,v)`, `readout`, `renderInfo`, `photoId`, `cropAspect`, `guides`, `displayColorSpace`, `copied`, `copySettings(groups)`, `pasteSettings()`.
Also exported: `effectiveStack(state)`, `saveStackFor(photoId, stack, label, ai?)` (write a stack to ANY photo, records history), `loadEdit(photoId)` → `{stack, entries, index}`.

## Library store (`@/core/store/library` → `useLibrary`)
Read the file. `photos`, `byId`, `collections`, `filters`/`setFilters`, `sort`/`setSort`, `selection`, `activeId`, `select(id, mode)`, `selectAll/None`, `view` grid|loupe|compare|survey|cull, `gridSize`, `importFiles(files, folder?)`, `importProgress`, `cancelImport`, `setRating/setFlag/setLabel/addKeywords/removeKeyword/updatePhotos`, `createVirtualCopy`, `stackSelection`, `unstack`, `toggleStack`, `expandedStacks`, `deletePhotos`, collection CRUD, `thumbVersion`, `bumpThumb`. Helpers: `visiblePhotos(state)` (memoize!), `thumbUrl(photo, version) → Promise<objectURL|null>`.
DB: `@/core/db/db` (`db`, `PhotoRecord`, `COLOR_LABELS`, snapshots table `db.snapshots`, `db.presets`, `db.luts`, `getSetting/setSetting`, `uid`), `@/core/db/catalog` (`exportCatalog`, `importCatalog`, `matchRule`).

## Engine
`@/core/engine/session`: `editorSession` (the live develop canvas — owned by the lead), `batchEngine.renderPreview(photo, stack, maxEdge) → {data,width,height}` and `batchEngine.renderExport(photo, stack, outW, outH, {colorSpace, outputSharpen, onProgress, signal})`, `BatchEngine.croppedFullSize(photo, stack)`, `loadProxyBitmap(photo)`.

## Routing
wouter. `/` = Library, `/develop/:id` = Develop, `/taste` = Taste profile. Navigate with `useLocation()[1]("/develop/" + id)`.

## File ownership — only create/edit files you own
- Lead: `App.tsx`, `pages/DevelopPage.tsx`, `components/develop/Canvas*`, `components/develop/overlays/*`, `components/develop/panels/{MasksPanel,HealPanel,AiAssistPanel}.tsx`, `components/luma/*` (ask nothing; if you need a new shared primitive, create it inside your own folder), stores, engine, shortcuts, PWA.
- Worker A (develop panels): `client/src/components/develop/panels/{HistogramPanel,BasicPanel,ToneCurvePanel,ColorMixerPanel,ColorGradingPanel,DetailPanel,OpticsPanel,GeometryPanel,InfoPanel}.tsx` + `client/src/components/develop/panels/widgets/*`.
- Worker B (library): `client/src/pages/LibraryPage.tsx`, `client/src/components/library/*`.
- Worker C (export/presets/history): `client/src/components/export/*`, `client/src/components/develop/panels/{PresetsPanel,SnapshotsPanel,HistoryPanel}.tsx`, `client/src/core/export/queue.ts`.
- Worker D (docs/tests/tooling): `docs/*`, `tests/unit/*` or `*.test.ts` next to modules they test (new files only), `.eslintrc`/`eslint.config.js`, `.prettierrc`, `.env.example`, `README.md`.
Each panel component is a default-less named export with no required props (e.g. `export function BasicPanel()`), rendering one or more `PanelSection`s.

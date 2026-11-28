/**
 * Develop module state: the active photo's edit stack, history, ghost (AI or
 * preset preview) edits, tools and view state. Panels call `update()` while a
 * control is being dragged (live, not recorded) and `commit()` on release.
 */
import { create } from "zustand";
import {
  cloneStack,
  defaultEditStack,
  diffStacks,
  EDIT_GROUPS,
  lerpStacks,
  mergeGroups,
  migrateEditStack,
  type EditGroup,
  type EditStack,
  type StackDiffEntry,
} from "@shared/editSchema";
import { db } from "../db/db";
import { History, SetStackCommand, type HistoryEntry } from "../history/history";
import type { Histogram } from "../engine/renderer";

export type Tool =
  | "none"
  | "crop"
  | "brush"
  | "linear"
  | "radial"
  | "heal"
  | "wb"
  | "tat"
  | "colorSample"
  | "maskBrush";

export type CompareMode = "off" | "split" | "side" | "before";

export interface GhostEdit {
  kind: "auto" | "preset" | "nl" | "style" | "recommend";
  label: string;
  base: EditStack;
  target: EditStack;
  /** 0..2; 1 = exactly the suggestion */
  amount: number;
  groups: readonly EditGroup[];
  why: { group: string; why: string; confidence?: number }[];
  confidence: number;
  summary?: string;
  presetId?: string;
  presetCategory?: string;
  /** model that produced an NL suggestion */
  model?: string;
}

export interface BrushSettings {
  size: number; // normalized to source long edge
  feather: number;
  flow: number;
  erase: boolean;
  autoMask: boolean;
}

export interface ViewState {
  /** "fit" | "fill" | zoom factor relative to full-res pixels (1 = 100%) */
  zoom: "fit" | "fill" | number;
  /** view center in crop-space normalized coords */
  cx: number;
  cy: number;
}

export interface CopiedSettings {
  stack: EditStack;
  groups: EditGroup[];
}

interface DevelopState {
  photoId: string | null;
  stack: EditStack;
  history: History;
  historyVersion: number;
  ghost: GhostEdit | null;
  /** temporary preview (preset hover) – not recorded */
  preview: EditStack | null;
  tool: Tool;
  activeMaskId: string | null;
  /** how drawing tools combine with the active mask: new mask or add a component with this op */
  maskOp: "new" | "add" | "subtract" | "intersect";
  /** selected heal spot */
  healSelected: string | null;
  healSettings: { mode: "heal" | "clone"; size: number; feather: number; opacity: number };
  showMaskOverlay: boolean;
  brush: BrushSettings;
  view: ViewState;
  compare: CompareMode;
  splitPos: number;
  clipping: boolean;
  /** Alt-drag clipping preview (temporary) */
  tempClipping: boolean;
  displayColorSpace: "srgb" | "display-p3";
  histogram: Histogram | null;
  copied: CopiedSettings | null;
  /** readout under cursor (sRGB 0..255) */
  readout: { r: number; g: number; b: number } | null;
  cropAspect: string;
  guides: "thirds" | "grid" | "golden" | "diagonal" | "none";
  renderInfo: { width: number; height: number; ms: number; fullLoaded: boolean; source: string };
  loading: boolean;
  dirty: boolean;

  open(photoId: string): Promise<void>;
  close(): void;
  /** live change (during drag); not recorded in history */
  update(fn: (s: EditStack) => void): void;
  /** record the current stack (after a drag) as a history step */
  commit(label: string, opts?: { ai?: boolean }): void;
  /** set a whole new stack and record it */
  apply(stack: EditStack, label: string, opts?: { ai?: boolean }): void;
  undo(): void;
  redo(): void;
  jumpTo(index: number): void;
  resetGroup(group: EditGroup | "all"): void;
  setGhost(g: GhostEdit | null): void;
  setGhostAmount(a: number): void;
  acceptGhost(): void;
  rejectGhost(): void;
  setPreview(s: EditStack | null): void;
  setTool(t: Tool): void;
  setActiveMask(id: string | null): void;
  set<K extends keyof DevelopState>(k: K, v: DevelopState[K]): void;
  setView(v: Partial<ViewState>): void;
  copySettings(groups: EditGroup[]): void;
  pasteSettings(): void;
}

/** The stack the renderer should show right now. */
export function effectiveStack(s: Pick<DevelopState, "stack" | "ghost" | "preview">): EditStack {
  if (s.preview) return s.preview;
  if (s.ghost) return ghostStack(s.ghost);
  return s.stack;
}

export function ghostStack(g: GhostEdit): EditStack {
  return lerpStacks(g.base, g.target, g.amount, g.groups);
}

export function ghostDiff(g: GhostEdit): StackDiffEntry[] {
  return diffStacks(g.base, ghostStack(g));
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
type Listener = (photoId: string, stack: EditStack) => void;
const commitListeners = new Set<Listener>();
/** notified (debounced) after the stack of a photo is committed */
export function onStackCommitted(fn: Listener): () => void {
  commitListeners.add(fn);
  return () => commitListeners.delete(fn);
}

type GhostListener = (g: GhostEdit, outcome: "accept" | "reject", final: EditStack) => void;
const ghostListeners = new Set<GhostListener>();
/** used by the taste model to learn from accept/reject */
export function onGhostResolved(fn: GhostListener): () => void {
  ghostListeners.add(fn);
  return () => ghostListeners.delete(fn);
}

async function persist(photoId: string, history: History): Promise<void> {
  const stack = history.current;
  await db.transaction("rw", [db.edits, db.history, db.photos], async () => {
    await db.edits.put({ photoId, stack, updatedAt: Date.now(), historyIndex: history.index });
    await db.history.where("photoId").equals(photoId).delete();
    await db.history.bulkAdd(
      history.entries.map((e, seq) => ({ photoId, seq, label: e.label, stack: e.stack, at: e.at, ai: e.ai }))
    );
    const edited = JSON.stringify({ ...stack, meta: null }) !== JSON.stringify({ ...defaultEditStack(), meta: null });
    await db.photos.update(photoId, { edited, editedAt: Date.now(), aiEdited: history.entries.slice(1, history.index + 1).some(e => e.ai) });
  });
}

function schedulePersist(photoId: string, history: History): void {
  if (persistTimer) clearTimeout(persistTimer);
  pendingPersist = { photoId, history };
  persistTimer = setTimeout(() => {
    persistTimer = null;
    pendingPersist = null;
    void persist(photoId, history).then(() => commitListeners.forEach(l => l(photoId, history.current)));
  }, 350);
}

let pendingPersist: { photoId: string; history: History } | null = null;
/** Write a debounced edit immediately (tab hidden / page unloading) so quick reloads never lose work. */
export function flushPersist(): void {
  if (!persistTimer || !pendingPersist) return;
  clearTimeout(persistTimer);
  persistTimer = null;
  const { photoId, history } = pendingPersist;
  pendingPersist = null;
  void persist(photoId, history).then(() => commitListeners.forEach(l => l(photoId, history.current)));
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushPersist);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPersist();
  });
}

export async function loadEdit(photoId: string): Promise<{ stack: EditStack; entries: HistoryEntry[]; index: number }> {
  const rec = await db.edits.get(photoId);
  const hist = await db.history.where("photoId").equals(photoId).sortBy("seq");
  const entries: HistoryEntry[] = hist.map(h => ({ label: h.label, ai: h.ai, at: h.at, stack: migrateEditStack(h.stack) }));
  const stack = rec ? migrateEditStack(rec.stack) : defaultEditStack();
  return { stack, entries, index: rec?.historyIndex ?? entries.length - 1 };
}

/** Save a stack for a photo outside the develop module (batch sync, paste, presets). */
export async function saveStackFor(photoId: string, stack: EditStack, label: string, ai = false): Promise<void> {
  const { stack: cur, entries, index } = await loadEdit(photoId);
  const h = new History(cur, entries, index);
  h.run(new SetStackCommand(label, stack, ai));
  await persist(photoId, h);
  commitListeners.forEach(l => l(photoId, h.current));
}

export const useDevelop = create<DevelopState>((set, get) => ({
  photoId: null,
  stack: defaultEditStack(),
  history: new History(defaultEditStack()),
  historyVersion: 0,
  ghost: null,
  preview: null,
  tool: "none",
  activeMaskId: null,
  maskOp: "new",
  healSelected: null,
  healSettings: { mode: "heal", size: 0.025, feather: 50, opacity: 100 },
  showMaskOverlay: true,
  brush: { size: 0.06, feather: 60, flow: 80, erase: false, autoMask: false },
  view: { zoom: "fit", cx: 0.5, cy: 0.5 },
  compare: "off",
  splitPos: 0.5,
  clipping: false,
  tempClipping: false,
  displayColorSpace: "srgb",
  histogram: null,
  copied: null,
  readout: null,
  cropAspect: "free",
  guides: "thirds",
  renderInfo: { width: 0, height: 0, ms: 0, fullLoaded: false, source: "" },
  loading: false,
  dirty: false,

  async open(photoId) {
    const prev = get().photoId;
    if (prev && persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
      await persist(prev, get().history);
    }
    set({ loading: true, photoId });
    const { stack, entries, index } = await loadEdit(photoId);
    const history = new History(stack, entries, index);
    set({
      stack: history.current,
      history,
      historyVersion: get().historyVersion + 1,
      ghost: null,
      preview: null,
      activeMaskId: null,
      tool: "none",
      view: { zoom: "fit", cx: 0.5, cy: 0.5 },
      loading: false,
      cropAspect: history.current.geometry.aspect,
    });
  },

  close() {
    const { photoId, history } = get();
    if (photoId && persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
      void persist(photoId, history).then(() => commitListeners.forEach(l => l(photoId, history.current)));
    }
    set({ photoId: null, ghost: null, preview: null, tool: "none" });
  },

  update(fn) {
    const s = cloneStack(get().stack);
    fn(s);
    set({ stack: s, dirty: true });
  },

  commit(label, opts) {
    const { history, stack, photoId } = get();
    if (JSON.stringify(stack) === JSON.stringify(history.current)) {
      set({ dirty: false });
      return;
    }
    history.run(new SetStackCommand(label, stack, opts?.ai ?? false));
    set({ stack: history.current, historyVersion: get().historyVersion + 1, dirty: false });
    if (photoId) schedulePersist(photoId, history);
  },

  apply(stack, label, opts) {
    const { history, photoId } = get();
    history.run(new SetStackCommand(label, stack, opts?.ai ?? false));
    set({ stack: history.current, historyVersion: get().historyVersion + 1, dirty: false });
    if (photoId) schedulePersist(photoId, history);
  },

  undo() {
    const { history, photoId } = get();
    const s = history.undo();
    if (!s) return;
    set({ stack: cloneStack(s), historyVersion: get().historyVersion + 1, ghost: null });
    if (photoId) schedulePersist(photoId, history);
  },

  redo() {
    const { history, photoId } = get();
    const s = history.redo();
    if (!s) return;
    set({ stack: cloneStack(s), historyVersion: get().historyVersion + 1, ghost: null });
    if (photoId) schedulePersist(photoId, history);
  },

  jumpTo(i) {
    const { history, photoId } = get();
    const s = history.jumpTo(i);
    set({ stack: cloneStack(s), historyVersion: get().historyVersion + 1, ghost: null });
    if (photoId) schedulePersist(photoId, history);
  },

  resetGroup(group) {
    const def = defaultEditStack();
    if (group === "all") {
      get().apply(def, "Reset all");
      return;
    }
    get().apply(mergeGroups(get().stack, def, [group]), `Reset ${group}`);
  },

  setGhost(g) {
    set({ ghost: g, preview: null });
  },
  setGhostAmount(a) {
    const g = get().ghost;
    if (g) set({ ghost: { ...g, amount: Math.min(2, Math.max(0, a)) } });
  },
  acceptGhost() {
    const g = get().ghost;
    if (!g) return;
    const final = ghostStack(g);
    final.meta = { ...final.meta, aiEdited: g.kind !== "preset" };
    const ai = g.kind !== "preset";
    set({ ghost: null });
    get().apply(final, ai ? `AI: ${g.label}${g.amount !== 1 ? ` (${Math.round(g.amount * 100)}%)` : ""}` : g.label, { ai });
    ghostListeners.forEach(l => l(g, "accept", final));
  },
  rejectGhost() {
    const g = get().ghost;
    if (!g) return;
    set({ ghost: null });
    ghostListeners.forEach(l => l(g, "reject", g.base));
  },
  setPreview(s) {
    set({ preview: s });
  },
  setTool(t) {
    set({ tool: get().tool === t ? "none" : t });
  },
  setActiveMask(id) {
    set({ activeMaskId: id });
  },
  set(k, v) {
    set({ [k]: v } as Partial<DevelopState>);
  },
  setView(v) {
    set({ view: { ...get().view, ...v } });
  },
  copySettings(groups) {
    set({ copied: { stack: cloneStack(get().stack), groups } });
  },
  pasteSettings() {
    const c = get().copied;
    if (!c) return;
    get().apply(mergeGroups(get().stack, c.stack, c.groups), `Paste settings (${c.groups.length} groups)`);
  },
}));

export const ALL_GROUPS = EDIT_GROUPS;

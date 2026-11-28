/**
 * Library state: catalog records in memory (10k+ photos is a few MB of
 * metadata), filters, sorting, selection and catalog mutations. Pixel data
 * lives in IndexedDB/OPFS and is loaded on demand.
 */
import { create } from "zustand";
import { defaultEditStack } from "@shared/editSchema";
import {
  db,
  deleteOriginal,
  putOriginal,
  uid,
  type CollectionRecord,
  type ColorLabel,
  type Flag,
  type PhotoRecord,
} from "../db/db";
import { matchCollection } from "../db/catalog";
import {
  bitmapToBlob,
  decodeFile,
  downscale,
  extOf,
  isRawName,
  isSupportedName,
  readExif,
  sha256,
} from "../decode/decode";

export type SortKey = "captureTime" | "importedAt" | "fileName" | "rating" | "editedAt";
export type LibraryView = "grid" | "loupe" | "compare" | "survey" | "cull";

export interface Filters {
  text: string;
  minRating: number;
  flag: "any" | "pick" | "reject" | "unflagged";
  label: ColorLabel | "any";
  collectionId: string | null;
  folder: string | null;
  type: "any" | "raw" | "jpeg";
  edited: "any" | "edited" | "unedited";
}

export const DEFAULT_FILTERS: Filters = {
  text: "",
  minRating: 0,
  flag: "any",
  label: "any",
  collectionId: null,
  folder: null,
  type: "any",
  edited: "any",
};

export interface ImportProgress {
  total: number;
  done: number;
  skipped: number;
  failed: { name: string; reason: string }[];
  current: string;
  running: boolean;
}

interface LibraryState {
  loaded: boolean;
  photos: PhotoRecord[];
  byId: Map<string, PhotoRecord>;
  collections: CollectionRecord[];
  filters: Filters;
  sort: { key: SortKey; dir: "asc" | "desc" };
  selection: string[];
  activeId: string | null;
  anchorId: string | null;
  view: LibraryView;
  gridSize: number;
  expandedStacks: string[];
  importProgress: ImportProgress | null;
  /** increments per photo when its thumbnail changes */
  thumbVersion: Record<string, number>;

  load(): Promise<void>;
  importFiles(files: File[], folder?: string): Promise<void>;
  cancelImport(): void;
  setFilters(f: Partial<Filters>): void;
  setSort(key: SortKey, dir?: "asc" | "desc"): void;
  setView(v: LibraryView): void;
  setGridSize(n: number): void;
  select(id: string, mode?: "single" | "toggle" | "range"): void;
  selectAll(): void;
  selectNone(): void;
  setActive(id: string | null): void;
  updatePhotos(ids: string[], patch: Partial<PhotoRecord> | ((p: PhotoRecord) => Partial<PhotoRecord>)): Promise<void>;
  setRating(ids: string[], rating: number): Promise<void>;
  setFlag(ids: string[], flag: Flag): Promise<void>;
  setLabel(ids: string[], label: ColorLabel): Promise<void>;
  addKeywords(ids: string[], kws: string[]): Promise<void>;
  removeKeyword(ids: string[], kw: string): Promise<void>;
  createVirtualCopy(id: string): Promise<string>;
  stackSelection(): Promise<void>;
  unstack(stackId: string): Promise<void>;
  toggleStack(stackId: string): void;
  deletePhotos(ids: string[]): Promise<void>;
  createCollection(c: Omit<CollectionRecord, "id" | "createdAt">): Promise<string>;
  updateCollection(id: string, patch: Partial<CollectionRecord>): Promise<void>;
  deleteCollection(id: string): Promise<void>;
  addToCollection(ids: string[], collectionId: string): Promise<void>;
  removeFromCollection(ids: string[], collectionId: string): Promise<void>;
  bumpThumb(id: string): void;
}

let importAbort: AbortController | null = null;

function indexPhotos(photos: PhotoRecord[]): Map<string, PhotoRecord> {
  return new Map(photos.map(p => [p.id, p]));
}

/** Apply filters + sort + stack collapsing. Pure; memoize at call sites. */
export function visiblePhotos(s: Pick<LibraryState, "photos" | "filters" | "sort" | "collections" | "expandedStacks">): PhotoRecord[] {
  const f = s.filters;
  const coll = f.collectionId ? s.collections.find(c => c.id === f.collectionId) : null;
  const q = f.text.trim().toLowerCase();
  const out = s.photos.filter(p => {
    if (p.stackId && !p.stackTop && !s.expandedStacks.includes(p.stackId)) return false;
    if (p.rating < f.minRating) return false;
    if (f.flag === "pick" && p.flag !== "pick") return false;
    if (f.flag === "reject" && p.flag !== "reject") return false;
    if (f.flag === "unflagged" && p.flag !== null) return false;
    if (f.label !== "any" && p.label !== f.label) return false;
    if (f.type === "raw" && !p.isRaw) return false;
    if (f.type === "jpeg" && p.isRaw) return false;
    if (f.edited === "edited" && !p.edited) return false;
    if (f.edited === "unedited" && p.edited) return false;
    if (f.folder && p.folder !== f.folder) return false;
    if (coll && !matchCollection(p, coll)) return false;
    if (q) {
      const hay = `${p.fileName} ${p.title} ${p.caption} ${p.keywords.join(" ")} ${p.exif.make ?? ""} ${p.exif.model ?? ""} ${p.exif.lens ?? ""} ${p.scene?.scene ?? ""}`.toLowerCase();
      if (!q.split(/\s+/).every(t => hay.includes(t))) return false;
    }
    return true;
  });
  const { key, dir } = s.sort;
  const m = dir === "asc" ? 1 : -1;
  out.sort((a, b) => {
    const va = a[key];
    const vb = b[key];
    if (typeof va === "string" && typeof vb === "string") return va.localeCompare(vb, undefined, { numeric: true }) * m;
    return (((va as number) ?? 0) - ((vb as number) ?? 0)) * m || a.fileName.localeCompare(b.fileName);
  });
  return out;
}

async function importOne(file: File, folder: string, known: Set<string>): Promise<PhotoRecord | "dup"> {
  const buf = await file.arrayBuffer();
  const hash = await sha256(buf);
  if (known.has(hash)) return "dup";
  known.add(hash);
  const raw = isRawName(file.name);
  const exif = await readExif(buf);
  const dec = await decodeFile(new Blob([buf], { type: file.type }), file.name, { half: true });
  const proxy = await downscale(dec.bitmap, 2048);
  const thumb = await downscale(proxy, 480);
  const [proxyBlob, thumbBlob] = await Promise.all([
    bitmapToBlob(proxy, "image/jpeg", 0.94),
    bitmapToBlob(thumb, "image/jpeg", 0.85),
  ]);
  // half-size RAW decode → full-size is 2x; corrected after first full decode
  const fullW = raw && dec.method === "raw" ? dec.width * 2 : dec.width;
  const fullH = raw && dec.method === "raw" ? dec.height * 2 : dec.height;
  dec.bitmap.close();
  proxy.close();
  thumb.close();
  await putOriginal(hash, file);
  await db.proxies.put({ key: hash, blob: proxyBlob });
  await db.thumbs.put({ key: `base:${hash}`, blob: thumbBlob });
  const now = Date.now();
  const rec: PhotoRecord = {
    id: uid("p_"),
    hash,
    fileName: file.name,
    mime: file.type || (raw ? `image/x-${extOf(file.name)}` : "image/jpeg"),
    size: file.size,
    width: fullW,
    height: fullH,
    isRaw: raw,
    importedAt: now,
    captureTime: exif.captureTime ?? file.lastModified ?? now,
    rating: 0,
    flag: null,
    label: null,
    keywords: [],
    caption: "",
    title: "",
    collectionIds: [],
    stackId: null,
    stackTop: false,
    virtualOf: null,
    copyName: "",
    exif,
    editedAt: 0,
    edited: false,
    aiEdited: false,
    folder,
  };
  if (dec.method === "raw-embedded-preview") rec.keywords = ["raw-preview-only"];
  await db.photos.put(rec);
  return rec;
}

export const useLibrary = create<LibraryState>((set, get) => ({
  loaded: false,
  photos: [],
  byId: new Map(),
  collections: [],
  filters: DEFAULT_FILTERS,
  sort: { key: "captureTime", dir: "desc" },
  selection: [],
  activeId: null,
  anchorId: null,
  view: "grid",
  gridSize: 180,
  expandedStacks: [],
  importProgress: null,
  thumbVersion: {},

  async load() {
    const [photos, collections] = await Promise.all([db.photos.toArray(), db.collections.toArray()]);
    set({ photos, byId: indexPhotos(photos), collections, loaded: true });
  },

  async importFiles(files, folder = "Imported") {
    const list = files.filter(f => isSupportedName(f.name));
    const unsupported = files.filter(f => !isSupportedName(f.name));
    importAbort = new AbortController();
    const signal = importAbort.signal;
    const progress: ImportProgress = {
      total: list.length,
      done: 0,
      skipped: 0,
      failed: unsupported.map(f => ({ name: f.name, reason: "Unsupported file type" })),
      current: "",
      running: true,
    };
    set({ importProgress: { ...progress } });
    const known = new Set(get().photos.filter(p => !p.virtualOf).map(p => p.hash));
    const added: PhotoRecord[] = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < list.length && !signal.aborted) {
        const f = list[cursor++];
        progress.current = f.name;
        try {
          const r = await importOne(f, folder, known);
          if (r === "dup") progress.skipped++;
          else added.push(r);
        } catch (e) {
          progress.failed.push({ name: f.name, reason: e instanceof Error ? e.message : String(e) });
        }
        progress.done++;
        set({ importProgress: { ...progress } });
        if (added.length && (added.length % 8 === 0 || progress.done === list.length)) {
          const photos = [...get().photos, ...added.splice(0)];
          set({ photos, byId: indexPhotos(photos) });
        }
      }
    };
    await Promise.all([worker(), worker()]);
    if (added.length) {
      const photos = [...get().photos, ...added];
      set({ photos, byId: indexPhotos(photos) });
    }
    progress.running = false;
    progress.current = "";
    set({ importProgress: { ...progress } });
    importAbort = null;
    // a clean import summary fades away; failures stay until dismissed
    if (!progress.failed.length) {
      setTimeout(() => {
        const cur = get().importProgress;
        if (cur && !cur.running && !cur.failed.length) set({ importProgress: null });
      }, 4000);
    }
  },

  cancelImport() {
    importAbort?.abort();
  },

  setFilters(f) {
    set({ filters: { ...get().filters, ...f } });
  },
  setSort(key, dir) {
    const cur = get().sort;
    set({ sort: { key, dir: dir ?? (cur.key === key ? (cur.dir === "asc" ? "desc" : "asc") : "desc") } });
  },
  setView(v) {
    set({ view: v });
  },
  setGridSize(n) {
    set({ gridSize: Math.min(400, Math.max(90, n)) });
  },

  select(id, mode = "single") {
    const { selection, anchorId } = get();
    if (mode === "toggle") {
      const next = selection.includes(id) ? selection.filter(x => x !== id) : [...selection, id];
      set({ selection: next, activeId: id, anchorId: id });
      return;
    }
    if (mode === "range" && anchorId) {
      const vis = visiblePhotos(get()).map(p => p.id);
      const a = vis.indexOf(anchorId);
      const b = vis.indexOf(id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        set({ selection: vis.slice(lo, hi + 1), activeId: id });
        return;
      }
    }
    set({ selection: [id], activeId: id, anchorId: id });
  },
  selectAll() {
    set({ selection: visiblePhotos(get()).map(p => p.id) });
  },
  selectNone() {
    const a = get().activeId;
    set({ selection: a ? [a] : [] });
  },
  setActive(id) {
    set({ activeId: id, selection: id && !get().selection.includes(id) ? [id] : get().selection, anchorId: id });
  },

  async updatePhotos(ids, patch) {
    const idset = new Set(ids);
    const updated: PhotoRecord[] = [];
    const photos = get().photos.map(p => {
      if (!idset.has(p.id)) return p;
      const np = { ...p, ...(typeof patch === "function" ? patch(p) : patch) };
      updated.push(np);
      return np;
    });
    set({ photos, byId: indexPhotos(photos) });
    await db.photos.bulkPut(updated);
  },
  setRating(ids, rating) {
    return get().updatePhotos(ids, { rating: Math.max(0, Math.min(5, rating)) });
  },
  setFlag(ids, flag) {
    return get().updatePhotos(ids, { flag });
  },
  setLabel(ids, label) {
    return get().updatePhotos(ids, p => ({ label: p.label === label ? null : label }));
  },
  addKeywords(ids, kws) {
    const clean = kws.map(k => k.trim()).filter(Boolean);
    return get().updatePhotos(ids, p => ({ keywords: Array.from(new Set([...p.keywords, ...clean])) }));
  },
  removeKeyword(ids, kw) {
    return get().updatePhotos(ids, p => ({ keywords: p.keywords.filter(k => k !== kw) }));
  },

  async createVirtualCopy(id) {
    const src = get().byId.get(id);
    if (!src) throw new Error("Photo not found");
    const masterId = src.virtualOf ?? src.id;
    const n = get().photos.filter(p => p.virtualOf === masterId).length + 1;
    const copy: PhotoRecord = { ...src, id: uid("p_"), virtualOf: masterId, copyName: `Copy ${n}`, importedAt: Date.now(), stackId: src.stackId, stackTop: false };
    await db.photos.put(copy);
    const edit = await db.edits.get(id);
    await db.edits.put({ photoId: copy.id, stack: edit?.stack ?? defaultEditStack(), updatedAt: Date.now(), historyIndex: 0 });
    const thumb = await db.thumbs.get(id);
    if (thumb) await db.thumbs.put({ key: copy.id, blob: thumb.blob });
    const photos = [...get().photos, copy];
    set({ photos, byId: indexPhotos(photos), selection: [copy.id], activeId: copy.id });
    return copy.id;
  },

  async stackSelection() {
    const ids = get().selection;
    if (ids.length < 2) return;
    const sel = ids.map(i => get().byId.get(i)).filter((p): p is PhotoRecord => !!p).sort((a, b) => a.captureTime - b.captureTime);
    const stackId = uid("s_");
    const top = get().activeId && ids.includes(get().activeId as string) ? get().activeId : sel[0].id;
    await get().updatePhotos(sel.map(p => p.id), p => ({ stackId, stackTop: p.id === top }));
  },
  async unstack(stackId) {
    const ids = get().photos.filter(p => p.stackId === stackId).map(p => p.id);
    await get().updatePhotos(ids, { stackId: null, stackTop: false });
    set({ expandedStacks: get().expandedStacks.filter(s => s !== stackId) });
  },
  toggleStack(stackId) {
    const e = get().expandedStacks;
    set({ expandedStacks: e.includes(stackId) ? e.filter(s => s !== stackId) : [...e, stackId] });
  },

  async deletePhotos(ids) {
    const idset = new Set(ids);
    const victims = get().photos.filter(p => idset.has(p.id));
    // deleting a master also deletes its virtual copies
    for (const v of victims) if (!v.virtualOf) get().photos.filter(p => p.virtualOf === v.id).forEach(p => idset.add(p.id));
    const remaining = get().photos.filter(p => !idset.has(p.id));
    const all = [...idset];
    await db.transaction("rw", [db.photos, db.edits, db.history, db.snapshots, db.thumbs], async () => {
      await db.photos.bulkDelete(all);
      await db.edits.bulkDelete(all);
      await db.thumbs.bulkDelete(all);
      for (const id of all) {
        await db.history.where("photoId").equals(id).delete();
        await db.snapshots.where("photoId").equals(id).delete();
      }
    });
    const stillUsed = new Set(remaining.map(p => p.hash));
    for (const h of new Set(victims.map(v => v.hash))) {
      if (stillUsed.has(h)) continue;
      await deleteOriginal(h);
      await db.proxies.delete(h);
      await db.thumbs.delete(`base:${h}`);
      await db.masks.where("key").startsWith(`${h}:`).delete();
    }
    set({ photos: remaining, byId: indexPhotos(remaining), selection: [], activeId: null });
  },

  async createCollection(c) {
    const rec: CollectionRecord = { ...c, id: uid("c_"), createdAt: Date.now() };
    await db.collections.put(rec);
    set({ collections: [...get().collections, rec] });
    return rec.id;
  },
  async updateCollection(id, patch) {
    const collections = get().collections.map(c => (c.id === id ? { ...c, ...patch } : c));
    set({ collections });
    const c = collections.find(x => x.id === id);
    if (c) await db.collections.put(c);
  },
  async deleteCollection(id) {
    await db.collections.delete(id);
    await get().updatePhotos(
      get().photos.filter(p => p.collectionIds.includes(id)).map(p => p.id),
      p => ({ collectionIds: p.collectionIds.filter(c => c !== id) })
    );
    set({ collections: get().collections.filter(c => c.id !== id), filters: get().filters.collectionId === id ? { ...get().filters, collectionId: null } : get().filters });
  },
  addToCollection(ids, collectionId) {
    return get().updatePhotos(ids, p => ({ collectionIds: Array.from(new Set([...p.collectionIds, collectionId])) }));
  },
  removeFromCollection(ids, collectionId) {
    return get().updatePhotos(ids, p => ({ collectionIds: p.collectionIds.filter(c => c !== collectionId) }));
  },

  bumpThumb(id) {
    const tv = get().thumbVersion;
    set({ thumbVersion: { ...tv, [id]: (tv[id] ?? 0) + 1 } });
  },
}));

/* ------------------------------------------------------------------------- */
/* Thumbnail URL cache                                                        */
/* ------------------------------------------------------------------------- */

const urlCache = new Map<string, { v: number; url: string }>();

export async function thumbUrl(p: PhotoRecord, version: number): Promise<string | null> {
  const key = p.id;
  const c = urlCache.get(key);
  if (c && c.v === version) return c.url;
  const rec = (await db.thumbs.get(p.id)) ?? (await db.thumbs.get(`base:${p.hash}`));
  if (!rec) return null;
  if (c) URL.revokeObjectURL(c.url);
  const url = URL.createObjectURL(rec.blob);
  urlCache.set(key, { v: version, url });
  return url;
}

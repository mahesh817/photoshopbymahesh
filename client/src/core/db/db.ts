/**
 * LumaAI catalog (IndexedDB via Dexie) + original-file storage (OPFS with an
 * IndexedDB fallback). Originals are never modified; edits are JSON stacks.
 */
import Dexie, { type Table } from "dexie";
import type { EditStack } from "@shared/editSchema";
import type { Preset } from "../presets/types";
import type { CubeLut } from "../presets/cube";

export type Flag = "pick" | "reject" | null;
export type ColorLabel = "red" | "yellow" | "green" | "blue" | "purple" | null;
export const COLOR_LABELS: Exclude<ColorLabel, null>[] = ["red", "yellow", "green", "blue", "purple"];

export interface ExifSummary {
  make?: string;
  model?: string;
  lens?: string;
  iso?: number;
  exposureTime?: number;
  fNumber?: number;
  focalLength?: number;
  flash?: boolean;
  captureTime?: number;
  gps?: { lat: number; lon: number };
  orientation?: number;
  software?: string;
  artist?: string;
  copyright?: string;
  /** raw key/value dump for the EXIF viewer */
  all?: Record<string, string>;
}

export interface PhotoRecord {
  id: string;
  /** SHA-256 of the original file; shared by virtual copies */
  hash: string;
  fileName: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  isRaw: boolean;
  importedAt: number;
  captureTime: number;
  rating: number;
  flag: Flag;
  label: ColorLabel;
  keywords: string[];
  caption: string;
  title: string;
  collectionIds: string[];
  stackId: string | null;
  stackTop: boolean;
  /** master photo id when this is a virtual copy */
  virtualOf: string | null;
  copyName: string;
  exif: ExifSummary;
  editedAt: number;
  edited: boolean;
  aiEdited: boolean;
  /** culling results */
  cull?: { sharpness: number; exposure: number; motion: number; overall: number; issues: string[]; hash: string; signature: number[] };
  /** scene classification cache */
  scene?: { scene: string; lighting: string; confidence: number };
  folder: string;
}

export interface EditRecord {
  photoId: string;
  stack: EditStack;
  updatedAt: number;
  /** position in the persisted history list */
  historyIndex: number;
}

export interface HistoryRecord {
  id?: number;
  photoId: string;
  seq: number;
  label: string;
  stack: EditStack;
  at: number;
  ai: boolean;
}

export interface SnapshotRecord {
  id: string;
  photoId: string;
  name: string;
  stack: EditStack;
  at: number;
}

export interface LutRecord {
  id: string;
  name: string;
  lut: CubeLut;
  createdAt: number;
}

export interface MaskCacheRecord {
  key: string; // `${hash}:${kind}`
  width: number;
  height: number;
  alpha: Uint8Array;
  at: number;
}

export interface BlobRecord {
  key: string;
  blob: Blob;
}

export type SmartRule =
  | { field: "rating"; op: ">=" | "<=" | "="; value: number }
  | { field: "flag"; op: "="; value: "pick" | "reject" | "none" }
  | { field: "label"; op: "="; value: string }
  | { field: "keyword"; op: "contains"; value: string }
  | { field: "camera" | "lens" | "fileName"; op: "contains"; value: string }
  | { field: "iso"; op: ">=" | "<="; value: number }
  | { field: "edited"; op: "="; value: boolean }
  | { field: "raw"; op: "="; value: boolean }
  | { field: "captureTime"; op: ">=" | "<="; value: number };

export interface CollectionRecord {
  id: string;
  name: string;
  kind: "manual" | "smart";
  match: "all" | "any";
  rules: SmartRule[];
  createdAt: number;
}

export interface SettingRecord {
  key: string;
  value: unknown;
}

export class LumaDB extends Dexie {
  photos!: Table<PhotoRecord, string>;
  edits!: Table<EditRecord, string>;
  history!: Table<HistoryRecord, number>;
  snapshots!: Table<SnapshotRecord, string>;
  presets!: Table<Preset, string>;
  luts!: Table<LutRecord, string>;
  masks!: Table<MaskCacheRecord, string>;
  thumbs!: Table<BlobRecord, string>;
  proxies!: Table<BlobRecord, string>;
  originals!: Table<BlobRecord, string>;
  collections!: Table<CollectionRecord, string>;
  settings!: Table<SettingRecord, string>;

  constructor(name = "lumaai") {
    super(name);
    this.version(1).stores({
      photos: "id, hash, importedAt, captureTime, rating, flag, label, *keywords, *collectionIds, stackId, virtualOf, editedAt, folder",
      edits: "photoId, updatedAt",
      history: "++id, photoId, [photoId+seq]",
      snapshots: "id, photoId",
      presets: "id, category, createdAt",
      luts: "id",
      masks: "key, at",
      thumbs: "key",
      proxies: "key",
      originals: "key",
      collections: "id, kind",
      settings: "key",
    });
  }
}

export const db = new LumaDB();

/* ------------------------------------------------------------------------- */
/* Original file storage: OPFS preferred, IndexedDB fallback                 */
/* ------------------------------------------------------------------------- */

let opfsRoot: Promise<FileSystemDirectoryHandle | null> | null = null;

function getOpfs(): Promise<FileSystemDirectoryHandle | null> {
  if (!opfsRoot) {
    opfsRoot = (async () => {
      try {
        if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) return null;
        const root = await navigator.storage.getDirectory();
        return await root.getDirectoryHandle("originals", { create: true });
      } catch {
        return null;
      }
    })();
  }
  return opfsRoot;
}

export async function storageBackend(): Promise<"opfs" | "indexeddb"> {
  return (await getOpfs()) ? "opfs" : "indexeddb";
}

export async function putOriginal(hash: string, blob: Blob): Promise<void> {
  const dir = await getOpfs();
  if (dir) {
    try {
      const fh = await dir.getFileHandle(hash, { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
      return;
    } catch {
      /* fall through to IndexedDB (e.g. Safari without createWritable) */
    }
  }
  await db.originals.put({ key: hash, blob });
}

export async function getOriginal(hash: string): Promise<Blob | null> {
  const dir = await getOpfs();
  if (dir) {
    try {
      const fh = await dir.getFileHandle(hash);
      return await fh.getFile();
    } catch {
      /* not in OPFS */
    }
  }
  return (await db.originals.get(hash))?.blob ?? null;
}

export async function deleteOriginal(hash: string): Promise<void> {
  const dir = await getOpfs();
  if (dir) {
    try {
      await dir.removeEntry(hash);
    } catch {
      /* ignore */
    }
  }
  await db.originals.delete(hash);
}

export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null;
  } catch {
    return null;
  }
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const r = await db.settings.get(key);
  return r ? (r.value as T) : fallback;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value });
}

export const uid = (prefix = ""): string =>
  prefix + (crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);

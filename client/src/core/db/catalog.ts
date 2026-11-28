/**
 * Catalog backup (zip of JSON + optional originals) and smart-collection rules.
 */
import { strFromU8, strToU8, unzip, zip, type Unzipped } from "fflate";
import { migrateEditStack } from "@shared/editSchema";
import { db, getOriginal, putOriginal, type CollectionRecord, type PhotoRecord, type SmartRule } from "./db";

const BACKUP_FORMAT = "lumaai-catalog";
const BACKUP_VERSION = 1;

export async function exportCatalog(
  opts: { includeOriginals: boolean },
  onProgress?: (p: number) => void
): Promise<Blob> {
  const [photos, edits, history, snapshots, presets, luts, collections, settings] = await Promise.all([
    db.photos.toArray(),
    db.edits.toArray(),
    db.history.toArray(),
    db.snapshots.toArray(),
    db.presets.toArray(),
    db.luts.toArray(),
    db.collections.toArray(),
    db.settings.toArray(),
  ]);
  const files: Record<string, Uint8Array> = {
    "catalog.json": strToU8(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt: Date.now(),
        photos,
        edits,
        history,
        snapshots,
        presets,
        luts,
        collections,
        settings,
      })
    ),
  };
  if (opts.includeOriginals) {
    const hashes = Array.from(new Set(photos.map(p => p.hash)));
    let i = 0;
    for (const h of hashes) {
      const blob = await getOriginal(h);
      if (blob) files[`originals/${h}`] = new Uint8Array(await blob.arrayBuffer());
      onProgress?.(++i / hashes.length);
    }
  }
  const out = await new Promise<Uint8Array>((res, rej) =>
    zip(files, { level: 0 }, (err, data) => (err ? rej(err) : res(data)))
  );
  return new Blob([out as BlobPart], { type: "application/zip" });
}

export interface ImportReport {
  photos: number;
  skipped: number;
  originals: number;
  presets: number;
  collections: number;
}

export async function importCatalog(file: Blob): Promise<ImportReport> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const files = await new Promise<Unzipped>((res, rej) => unzip(buf, (err, d) => (err ? rej(err) : res(d))));
  const cat = files["catalog.json"];
  if (!cat) throw new Error("Not a LumaAI catalog backup (catalog.json missing)");
  const doc = JSON.parse(strFromU8(cat)) as {
    format?: string;
    version?: number;
    photos?: PhotoRecord[];
    edits?: { photoId: string; stack: unknown; updatedAt: number; historyIndex: number }[];
    history?: { photoId: string; seq: number; label: string; stack: unknown; at: number; ai: boolean }[];
    snapshots?: { id: string; photoId: string; name: string; stack: unknown; at: number }[];
    presets?: unknown[];
    luts?: unknown[];
    collections?: CollectionRecord[];
    settings?: { key: string; value: unknown }[];
  };
  if (doc.format !== BACKUP_FORMAT) throw new Error("Unrecognized backup format");
  const report: ImportReport = { photos: 0, skipped: 0, originals: 0, presets: 0, collections: 0 };
  const existing = new Set((await db.photos.toCollection().primaryKeys()) as string[]);
  for (const name of Object.keys(files)) {
    if (!name.startsWith("originals/")) continue;
    const hash = name.slice("originals/".length);
    if (!hash) continue;
    await putOriginal(hash, new Blob([files[name] as BlobPart]));
    report.originals++;
  }
  await db.transaction("rw", [db.photos, db.edits, db.history, db.snapshots, db.presets, db.luts, db.collections, db.settings], async () => {
    for (const p of doc.photos ?? []) {
      if (existing.has(p.id)) {
        report.skipped++;
        continue;
      }
      await db.photos.put(p);
      report.photos++;
    }
    for (const e of doc.edits ?? []) {
      if (existing.has(e.photoId)) continue;
      await db.edits.put({ ...e, stack: migrateEditStack(e.stack) });
    }
    for (const h of doc.history ?? []) {
      if (existing.has(h.photoId)) continue;
      await db.history.add({ photoId: h.photoId, seq: h.seq, label: h.label, at: h.at, ai: h.ai, stack: migrateEditStack(h.stack) });
    }
    for (const s of doc.snapshots ?? []) {
      if (existing.has(s.photoId)) continue;
      await db.snapshots.put({ ...s, stack: migrateEditStack(s.stack) });
    }
    for (const p of (doc.presets ?? []) as Parameters<typeof db.presets.put>[0][]) {
      await db.presets.put(p);
      report.presets++;
    }
    for (const l of (doc.luts ?? []) as Parameters<typeof db.luts.put>[0][]) await db.luts.put(l);
    for (const c of doc.collections ?? []) {
      await db.collections.put(c);
      report.collections++;
    }
    for (const s of doc.settings ?? []) if (!(await db.settings.get(s.key))) await db.settings.put(s);
  });
  return report;
}

/* ------------------------------------------------------------------------- */
/* Smart collections                                                          */
/* ------------------------------------------------------------------------- */

export function matchRule(p: PhotoRecord, r: SmartRule): boolean {
  const cmp = (a: number, op: string, b: number) => (op === ">=" ? a >= b : op === "<=" ? a <= b : a === b);
  const has = (s: string | undefined, q: string) => (s ?? "").toLowerCase().includes(q.toLowerCase());
  switch (r.field) {
    case "rating":
      return cmp(p.rating, r.op, r.value);
    case "flag":
      return r.value === "none" ? p.flag === null : p.flag === r.value;
    case "label":
      return r.value === "none" ? p.label === null : p.label === r.value;
    case "keyword":
      return p.keywords.some(k => has(k, r.value));
    case "camera":
      return has(`${p.exif.make ?? ""} ${p.exif.model ?? ""}`, r.value);
    case "lens":
      return has(p.exif.lens, r.value);
    case "fileName":
      return has(p.fileName, r.value);
    case "iso":
      return p.exif.iso !== undefined && cmp(p.exif.iso, r.op, r.value);
    case "edited":
      return p.edited === r.value;
    case "raw":
      return p.isRaw === r.value;
    case "captureTime":
      return cmp(p.captureTime, r.op, r.value);
  }
}

export function matchCollection(p: PhotoRecord, c: CollectionRecord): boolean {
  if (c.kind === "manual") return p.collectionIds.includes(c.id);
  if (c.rules.length === 0) return true;
  return c.match === "all" ? c.rules.every(r => matchRule(p, r)) : c.rules.some(r => matchRule(p, r));
}

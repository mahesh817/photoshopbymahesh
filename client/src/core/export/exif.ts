import type { ExportPhotoMeta } from "./types";

type ExifMode = "all" | "copyright";
type ExifOptions = { mode: ExifMode; copyright: string; software: string; width: number; height: number };
export type ExifTagValue = string | number;
export type ExifTags = Record<string, ExifTagValue>;

type Entry = { tag: number; type: number; count: number; value: number | Uint8Array };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function ascii(value: string): Uint8Array {
  const bytes = encoder.encode(value);
  const result = new Uint8Array(bytes.length + 1);
  result.set(bytes);
  return result;
}

function dateTime(timestamp?: number): string | undefined {
  if (timestamp === undefined || !Number.isFinite(timestamp)) return undefined;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return undefined;
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}:${two(date.getMonth() + 1)}:${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

function rational(value: number): Uint8Array {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  let denominator = 1000000;
  let numerator = Math.round(safe * denominator);
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(numerator, denominator) || 1;
  numerator /= divisor;
  denominator /= divisor;
  const result = new Uint8Array(8);
  const view = new DataView(result.buffer);
  view.setUint32(0, Math.min(0xffffffff, numerator), true);
  view.setUint32(4, Math.min(0xffffffff, denominator), true);
  return result;
}

function inlineOrOffset(entry: Entry, dataOffset: number): Uint8Array {
  if (entry.type === 3 && entry.count === 1) {
    const result = new Uint8Array(4);
    new DataView(result.buffer).setUint16(0, entry.value as number, true);
    return result;
  }
  if (entry.type === 4 && entry.count === 1) {
    const result = new Uint8Array(4);
    new DataView(result.buffer).setUint32(0, entry.value as number, true);
    return result;
  }
  const result = new Uint8Array(4);
  new DataView(result.buffer).setUint32(0, dataOffset, true);
  return result;
}

function writeIfd(view: DataView, offset: number, entries: Entry[], dataStart: number): number {
  view.setUint16(offset, entries.length, true);
  let cursor = offset + 2;
  let dataCursor = dataStart;
  for (const entry of entries) {
    view.setUint16(cursor, entry.tag, true);
    view.setUint16(cursor + 2, entry.type, true);
    view.setUint32(cursor + 4, entry.count, true);
    const bytes = entry.value instanceof Uint8Array ? entry.value : undefined;
    const byteLength = bytes?.length ?? (entry.type === 3 ? 2 : entry.type === 4 ? 4 : 0);
    const inline = byteLength <= 4 && entry.type !== 2;
    if (inline) {
      view.setUint32(cursor + 8, 0, true);
      if (entry.type === 3) view.setUint16(cursor + 8, entry.value as number, true);
      else view.setUint32(cursor + 8, entry.value as number, true);
    } else {
      const pointer = inlineOrOffset(entry, dataCursor);
      for (let i = 0; i < 4; i += 1) view.setUint8(cursor + 8 + i, pointer[i] ?? 0);
      if (bytes) {
        for (let i = 0; i < bytes.length; i += 1) view.setUint8(dataCursor + i, bytes[i] ?? 0);
        dataCursor += bytes.length;
      }
    }
    cursor += 12;
  }
  view.setUint32(cursor, 0, true);
  return dataCursor;
}

function ifdDataLength(entries: Entry[]): number {
  return entries.reduce((sum, entry) => {
    const bytes = entry.value instanceof Uint8Array ? entry.value.length : entry.type === 3 ? 2 : 4;
    return sum + (bytes > 4 || entry.type === 2 ? bytes : 0);
  }, 0);
}

function entryAscii(tag: number, value: string | undefined): Entry | undefined {
  return value === undefined || value.length === 0 ? undefined : { tag, type: 2, count: ascii(value).length, value: ascii(value) };
}

export function buildExifApp1(meta: ExportPhotoMeta, opts: ExifOptions): Uint8Array {
  const copyright = opts.copyright || "";
  const software = opts.software || "LumaAI";
  const orientation: Entry = { tag: 274, type: 3, count: 1, value: 1 };
  const ifd0: Entry[] = [orientation];
  if (opts.mode === "all") {
    const date = dateTime(meta.captureTime);
    for (const entry of [
      entryAscii(271, meta.make),
      entryAscii(272, meta.model || meta.camera),
      entryAscii(305, software),
      entryAscii(306, date),
      entryAscii(33432, copyright),
      entryAscii(270, meta.caption),
    ]) {
      if (entry) ifd0.push(entry);
    }
  } else {
    const copyrightEntry = entryAscii(33432, copyright);
    if (copyrightEntry) ifd0.push(copyrightEntry);
    const softwareEntry = entryAscii(305, software);
    if (softwareEntry) ifd0.push(softwareEntry);
  }

  let exifEntries: Entry[] = [];
  if (opts.mode === "all") {
    const date = dateTime(meta.captureTime);
    exifEntries = [
      meta.exposureTime === undefined ? undefined : { tag: 33434, type: 5, count: 1, value: rational(meta.exposureTime) },
      meta.fNumber === undefined ? undefined : { tag: 33437, type: 5, count: 1, value: rational(meta.fNumber) },
      meta.iso === undefined ? undefined : { tag: 34855, type: 3, count: 1, value: Math.max(0, Math.round(meta.iso)) },
      entryAscii(36867, date),
      meta.focalLength === undefined ? undefined : { tag: 37386, type: 5, count: 1, value: rational(meta.focalLength) },
      { tag: 40962, type: 4, count: 1, value: Math.max(1, Math.round(opts.width)) },
      { tag: 40963, type: 4, count: 1, value: Math.max(1, Math.round(opts.height)) },
      entryAscii(42036, meta.lens || meta.camera),
    ].filter((entry): entry is Entry => entry !== undefined);
    if (exifEntries.length > 0) ifd0.push({ tag: 34665, type: 4, count: 1, value: 0 });
  }

  const ifd0Size = 2 + ifd0.length * 12 + 4;
  const ifd0DataStart = 8 + ifd0Size;
  const exifOffset = ifd0DataStart + ifdDataLength(ifd0);
  const exifSize = exifEntries.length > 0 ? 2 + exifEntries.length * 12 + 4 : 0;
  const exifDataStart = exifOffset + exifSize;
  const totalTiffSize = exifDataStart + ifdDataLength(exifEntries);
  const tiff = new Uint8Array(totalTiffSize);
  const view = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00], 0);
  if (exifEntries.length > 0) {
    const pointerEntry = ifd0.find((entry) => entry.tag === 34665);
    if (pointerEntry) pointerEntry.value = exifOffset;
  }
  writeIfd(view, 8, ifd0, ifd0DataStart);
  if (exifEntries.length > 0) writeIfd(view, exifOffset, exifEntries, exifDataStart);

  const payloadLength = 6 + tiff.length;
  if (payloadLength + 2 > 0xffff) throw new Error("EXIF metadata is too large for a JPEG APP1 segment");
  const result = new Uint8Array(4 + payloadLength);
  result.set([0xff, 0xe1, (payloadLength + 2) >> 8, (payloadLength + 2) & 0xff], 0);
  result.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4);
  result.set(tiff, 10);
  return result;
}

function isExifApp1(bytes: Uint8Array, offset: number, length: number): boolean {
  return length >= 8 && decoder.decode(bytes.subarray(offset + 4, offset + 10)) === "Exif\0\0";
}

export function insertApp1IntoJpeg(jpeg: Uint8Array, app1: Uint8Array): Uint8Array {
  if (jpeg.length < 2 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("Not a JPEG byte stream");
  const segment = app1[0] === 0xff && app1[1] === 0xe1 ? app1 : (() => {
    const payload = app1;
    const result = new Uint8Array(payload.length + 4);
    result.set([0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff]);
    result.set(payload, 4);
    return result;
  })();
  const chunks: Uint8Array[] = [jpeg.subarray(0, 2)];
  let offset = 2;
  let inserted = false;
  while (offset + 4 <= jpeg.length && jpeg[offset] === 0xff) {
    const marker = jpeg[offset + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const length = (jpeg[offset + 2] << 8) | jpeg[offset + 3];
    if (length < 2 || offset + 2 + length > jpeg.length) break;
    const isApp0 = marker === 0xe0;
    const isExif = marker === 0xe1 && isExifApp1(jpeg, offset, length);
    if (isExif) {
      offset += 2 + length;
      continue;
    }
    chunks.push(jpeg.subarray(offset, offset + 2 + length));
    offset += 2 + length;
    if (isApp0) continue;
    if (!inserted) {
      chunks.splice(chunks.length - 1, 0, segment);
      inserted = true;
    }
  }
  if (!inserted) chunks.push(segment);
  chunks.push(jpeg.subarray(offset));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    result.set(chunk, cursor);
    cursor += chunk.length;
  }
  return result;
}

function readAscii(view: DataView, tiff: number, offset: number, count: number, base: number): string {
  const start = base + view.getUint32(offset, true);
  const bytes = new Uint8Array(view.buffer, view.byteOffset + start, Math.min(count, view.byteLength - start));
  return decoder.decode(bytes).replace(/\0+$/, "");
}

function parseIfd(view: DataView, tiff: number, ifdOffset: number, tags: ExifTags): number | undefined {
  const absolute = tiff + ifdOffset;
  if (absolute + 2 > view.byteLength) return undefined;
  const count = view.getUint16(absolute, true);
  for (let i = 0; i < count; i += 1) {
    const entry = absolute + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, true);
    const type = view.getUint16(entry + 2, true);
    const itemCount = view.getUint32(entry + 4, true);
    const valueOffset = entry + 8;
    const scalar = type === 3 ? view.getUint16(valueOffset, true) : type === 4 ? view.getUint32(valueOffset, true) : undefined;
    const name: Record<number, string> = { 270: "ImageDescription", 271: "Make", 272: "Model", 274: "Orientation", 305: "Software", 306: "DateTime", 315: "Artist", 33432: "Copyright", 33434: "ExposureTime", 33437: "FNumber", 34665: "ExifIFDPointer", 34855: "ISOSpeedRatings", 36867: "DateTimeOriginal", 37386: "FocalLength", 40962: "PixelXDimension", 40963: "PixelYDimension", 42036: "LensModel" };
    const label = name[tag];
    if (!label) continue;
    if (type === 2) tags[label] = readAscii(view, tiff, valueOffset, itemCount, tiff);
    else if (scalar !== undefined) tags[label] = scalar;
    else if (type === 5 && itemCount > 0) {
      const rationalOffset = tiff + view.getUint32(valueOffset, true);
      if (rationalOffset + 8 <= view.byteLength) tags[label] = view.getUint32(rationalOffset, true) / Math.max(1, view.getUint32(rationalOffset + 4, true));
    }
    if (tag === 34665 && scalar !== undefined) parseIfd(view, tiff, scalar, tags);
  }
  return view.getUint32(absolute + 2 + count * 12, true);
}

export function readExifTags(jpeg: Uint8Array): ExifTags {
  const tags: ExifTags = {};
  for (let offset = 2; offset + 10 <= jpeg.length; ) {
    if (jpeg[offset] !== 0xff) break;
    const marker = jpeg[offset + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const length = (jpeg[offset + 2] << 8) | jpeg[offset + 3];
    if (length < 2 || offset + 2 + length > jpeg.length) break;
    if (marker === 0xe1 && isExifApp1(jpeg, offset, length)) {
      const tiff = offset + 10;
      const view = new DataView(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength);
      const ifdOffset = view.getUint32(tiff + 4, true);
      parseIfd(view, tiff, ifdOffset, tags);
      break;
    }
    offset += length + 2;
  }
  return tags;
}

import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildExifApp1, insertApp1IntoJpeg, readExifTags } from "./exif";
import { dedupeNames, renderFilename } from "./filename";
import { computeOutputSize } from "./size";
import { buildZip } from "./zip";
import type { ExportPhotoMeta, ExportSettings } from "./types";

const resize = (overrides: Partial<ExportSettings["resize"]>): ExportSettings["resize"] => ({
  mode: "none",
  value: 100,
  dontEnlarge: true,
  ...overrides,
});

describe("computeOutputSize", () => {
  it("handles none and long/short edge resizing", () => {
    expect(computeOutputSize(4000, 3000, resize({ mode: "none" }))).toEqual({ width: 4000, height: 3000 });
    expect(computeOutputSize(4000, 3000, resize({ mode: "long-edge", value: 2000 }))).toEqual({ width: 2000, height: 1500 });
    expect(computeOutputSize(4000, 3000, resize({ mode: "short-edge", value: 1000 }))).toEqual({ width: 1333, height: 1000 });
  });

  it("handles pixels, percent, and dontEnlarge", () => {
    expect(computeOutputSize(4000, 3000, resize({ mode: "pixels", width: 800, height: 600 }))).toEqual({ width: 800, height: 600 });
    expect(computeOutputSize(4000, 3000, resize({ mode: "percent", value: 50 }))).toEqual({ width: 2000, height: 1500 });
    expect(computeOutputSize(4000, 3000, resize({ mode: "long-edge", value: 8000 }))).toEqual({ width: 4000, height: 3000 });
    expect(computeOutputSize(4000, 3000, resize({ mode: "pixels", width: 8000, height: 6000, dontEnlarge: false }))).toEqual({ width: 8000, height: 6000 });
  });
});

describe("filenames", () => {
  it("renders tokens, pads sequences, and sanitizes", () => {
    const result = renderFilename("{name}: {seq:3}-{date}-{time}-{rating}-{w}x{h}-{preset}-{total}", {
      name: "my/photo",
      seq: 2,
      total: 10,
      date: new Date(2025, 0, 3, 4, 5, 6),
      rating: 4,
      width: 1200,
      height: 800,
      preset: "web",
    }, "jpg");
    expect(result).toBe("my_photo_ 002-2025-01-03-040506-4-1200x800-web-10.jpg");
  });

  it("deduplicates case-insensitively before the extension", () => {
    expect(dedupeNames(["photo.jpg", "photo.jpg", "PHOTO.jpg", "photo (2).jpg"])).toEqual([
      "photo.jpg",
      "photo (2).jpg",
      "PHOTO (3).jpg",
      "photo (2) (2).jpg",
    ]);
  });
});

describe("EXIF", () => {
  it("round-trips selected tags and removes a prior Exif APP1", () => {
    const meta: ExportPhotoMeta = {
      name: "sample",
      captureTime: new Date(2024, 5, 7, 8, 9, 10).getTime(),
      rating: 5,
      make: "Luma Camera",
      model: "LC-1",
      lens: "50mm Prime",
      iso: 400,
      exposureTime: 0.01,
      fNumber: 2.8,
      focalLength: 50,
      caption: "A caption",
      keywords: ["test"],
    };
    const app1 = buildExifApp1(meta, { mode: "all", copyright: "© Luma", software: "LumaAI", width: 1600, height: 900 });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xd9]);
    const withExif = insertApp1IntoJpeg(jpeg, app1);
    const replaced = insertApp1IntoJpeg(withExif, app1);
    const tags = readExifTags(replaced);
    expect(tags.Make).toBe("Luma Camera");
    expect(tags.Model).toBe("LC-1");
    expect(tags.Copyright).toBe("© Luma");
    expect(tags.Orientation).toBe(1);
    expect(tags.PixelXDimension).toBe(1600);
    expect(tags.PixelYDimension).toBe(900);
    expect(tags.ISOSpeedRatings).toBe(400);
  });
});

describe("ZIP", () => {
  it("produces a ZIP readable by fflate", async () => {
    const blob = await buildZip([
      { name: "one.txt", data: new TextEncoder().encode("one") },
      { name: "two.txt", data: new TextEncoder().encode("two") },
    ]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0)).toBe("PK");
    const contents = unzipSync(bytes);
    expect(new TextDecoder().decode(contents["one.txt"])).toBe("one");
    expect(new TextDecoder().decode(contents["two.txt"])).toBe("two");
  });
});

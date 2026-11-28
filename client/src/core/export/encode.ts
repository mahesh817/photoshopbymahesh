import type { ExportFormat } from "./types";

const FORMATS: ExportFormat[] = ["jpeg", "png", "webp", "avif"];
const supportCache: Promise<Record<ExportFormat, boolean>> | undefined = undefined;
let cachedSupport: Promise<Record<ExportFormat, boolean>> | undefined = supportCache;

export function mimeFor(format: ExportFormat): string {
  switch (format) {
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "avif":
      return "image/avif";
  }
}

export function extFor(format: ExportFormat): string {
  return format === "jpeg" ? "jpg" : format;
}

function unsupportedResult(): Record<ExportFormat, boolean> {
  return { jpeg: false, png: false, webp: false, avif: false };
}

export function detectEncodeSupport(): Promise<Record<ExportFormat, boolean>> {
  if (cachedSupport) return cachedSupport;
  cachedSupport = new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(unsupportedResult());
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 2;
    const support = unsupportedResult();
    let remaining = FORMATS.length;
    for (const format of FORMATS) {
      canvas.toBlob((blob) => {
        support[format] = blob !== null && blob.type === mimeFor(format);
        remaining -= 1;
        if (remaining === 0) resolve(support);
      }, mimeFor(format), 0.8);
    }
  });
  return cachedSupport;
}

export async function encodeCanvas(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  format: ExportFormat,
  quality: number,
): Promise<Blob> {
  const type = mimeFor(format);
  const clampedQuality = Math.max(0, Math.min(1, quality / 100));

  if ("convertToBlob" in canvas && typeof canvas.convertToBlob === "function") {
    try {
      const blob = await canvas.convertToBlob({ type, quality: clampedQuality });
      if (blob.type !== type) throw new Error(`returned ${blob.type || "an unknown format"}`);
      return blob;
    } catch (error) {
      throw new Error(`Unable to encode canvas as ${type}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }

  if ("toBlob" in canvas && typeof canvas.toBlob === "function") {
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob && blob.type === type) {
          resolve(blob);
        } else if (blob) {
          reject(new Error(`Canvas does not support ${type} (returned ${blob.type || "an unknown format"})`));
        } else {
          reject(new Error(`Canvas could not encode an image as ${type}`));
        }
      }, type, clampedQuality);
    });
  }

  throw new Error(`This canvas implementation does not support encoding ${type}`);
}

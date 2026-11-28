import type { ExportSettings } from "./types";

type ResizeSettings = ExportSettings["resize"];

function positiveNumber(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function roundedSize(width: number, height: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
}

export function computeOutputSize(
  srcW: number,
  srcH: number,
  resize: ResizeSettings,
): { width: number; height: number } {
  const source = roundedSize(positiveNumber(srcW, 1), positiveNumber(srcH, 1));
  const width = source.width;
  const height = source.height;

  if (resize.mode === "none") return source;

  let outputWidth = width;
  let outputHeight = height;
  if (resize.mode === "long-edge") {
    const edge = positiveNumber(resize.value, Math.max(width, height));
    const scale = edge / Math.max(width, height);
    outputWidth = width * scale;
    outputHeight = height * scale;
  } else if (resize.mode === "short-edge") {
    const edge = positiveNumber(resize.value, Math.min(width, height));
    const scale = edge / Math.min(width, height);
    outputWidth = width * scale;
    outputHeight = height * scale;
  } else if (resize.mode === "percent") {
    const scale = positiveNumber(resize.value, 100) / 100;
    outputWidth = width * scale;
    outputHeight = height * scale;
  } else if (resize.mode === "pixels") {
    outputWidth = positiveNumber(resize.width ?? resize.value, width);
    outputHeight = positiveNumber(resize.height ?? resize.value, height);
  }

  if (resize.dontEnlarge) {
    if (resize.mode === "pixels") {
      const scale = Math.min(1, width / outputWidth, height / outputHeight);
      outputWidth *= scale;
      outputHeight *= scale;
    } else {
      const scale = Math.min(1, width / outputWidth, height / outputHeight);
      outputWidth *= scale;
      outputHeight *= scale;
    }
  }

  return roundedSize(outputWidth, outputHeight);
}

export function outputSharpenAmount(outputSharpen: ExportSettings["outputSharpen"]): number {
  if (outputSharpen.target === "none") return 0;
  const targetMultiplier = outputSharpen.target === "screen" ? 1 : 1.35;
  const amount = outputSharpen.amount === "low" ? 0.16 : outputSharpen.amount === "high" ? 0.42 : 0.28;
  return Math.min(1, amount * targetMultiplier);
}

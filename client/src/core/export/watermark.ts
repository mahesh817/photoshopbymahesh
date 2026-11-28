import type { ExportSettings } from "./types";

type WatermarkSettings = ExportSettings["watermark"];
type WatermarkContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type WatermarkImage = ImageBitmap | HTMLImageElement;

function positionPoint(
  position: WatermarkSettings["position"],
  width: number,
  height: number,
  itemWidth: number,
  itemHeight: number,
  margin: number,
): { x: number; y: number } {
  const horizontal = position[1];
  const vertical = position[0];
  const x = horizontal === "l" ? margin : horizontal === "c" ? (width - itemWidth) / 2 : width - itemWidth - margin;
  const y = vertical === "t" ? margin : vertical === "c" ? (height - itemHeight) / 2 : height - itemHeight - margin;
  return { x, y };
}

export function drawWatermark(
  ctx: WatermarkContext,
  width: number,
  height: number,
  wm: WatermarkSettings,
  image?: WatermarkImage,
): void {
  if (!wm.enabled) return;
  const shortEdge = Math.max(1, Math.min(width, height));
  const margin = (shortEdge * Math.max(0, wm.marginPct)) / 100;
  const targetSize = (shortEdge * Math.max(1, wm.sizePct)) / 100;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(100, wm.opacity)) / 100;
  ctx.fillStyle = wm.color;
  ctx.strokeStyle = wm.color;

  if (wm.kind === "image" && image) {
    const sourceWidth = image instanceof ImageBitmap ? image.width : image.naturalWidth || image.width;
    const sourceHeight = image instanceof ImageBitmap ? image.height : image.naturalHeight || image.height;
    if (sourceWidth > 0 && sourceHeight > 0) {
      const scale = targetSize / Math.max(sourceWidth, sourceHeight);
      const itemWidth = sourceWidth * scale;
      const itemHeight = sourceHeight * scale;
      const point = positionPoint(wm.position, width, height, itemWidth, itemHeight, margin);
      ctx.drawImage(image, point.x, point.y, itemWidth, itemHeight);
    }
  } else if (wm.text) {
    const fontSize = Math.max(1, targetSize);
    ctx.font = `${fontSize}px ${wm.font || "sans-serif"}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = wm.position[1] === "l" ? "left" : wm.position[1] === "c" ? "center" : "right";
    if (wm.shadow) {
      ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
      ctx.shadowBlur = Math.max(1, fontSize * 0.12);
      ctx.shadowOffsetX = fontSize * 0.04;
      ctx.shadowOffsetY = fontSize * 0.04;
    }
    const metrics = ctx.measureText(wm.text);
    const textWidth = metrics.width;
    const textHeight = fontSize;
    const point = positionPoint(wm.position, width, height, textWidth, textHeight, margin);
    const x = ctx.textAlign === "left" ? point.x : ctx.textAlign === "center" ? point.x + textWidth / 2 : point.x + textWidth;
    ctx.fillText(wm.text, x, point.y + textHeight / 2);
  }
  ctx.restore();
}

export async function loadWatermarkImage(dataUrl: string): Promise<ImageBitmap> {
  if (typeof fetch === "undefined" || typeof createImageBitmap === "undefined") {
    throw new Error("Image watermark loading is not supported in this environment");
  }
  const response = await fetch(dataUrl);
  if (!response.ok) throw new Error(`Unable to load watermark image (${response.status})`);
  return createImageBitmap(await response.blob());
}

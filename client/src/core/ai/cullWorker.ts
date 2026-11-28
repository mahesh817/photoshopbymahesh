/// <reference lib="webworker" />
import { scoreFrame, dHash, colorSignature, type FrameScore } from "./culling";

type WorkerRequest = { id: string; bitmap?: ImageBitmap; pixels?: Uint8ClampedArray; width: number; height: number };
type WorkerResponse = { id: string; score: FrameScore; hash: string; signature: number[] };
type WorkerScope = { onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null; postMessage: (message: WorkerResponse) => void };
const scope = globalThis as unknown as WorkerScope;
const downsample = (pixels: Uint8ClampedArray, width: number, height: number): { pixels: Uint8ClampedArray; width: number; height: number } => {
  const scale = Math.min(1, 640 / Math.max(width, height)); if (scale >= 1) return { pixels, width, height };
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale)), out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = Math.min(width - 1, Math.floor(x / scale)), sy = Math.min(height - 1, Math.floor(y / scale)), si = (sy * width + sx) * 4, di = (y * w + x) * 4; out[di] = pixels[si]; out[di + 1] = pixels[si + 1]; out[di + 2] = pixels[si + 2]; out[di + 3] = pixels[si + 3]; }
  return { pixels: out, width: w, height: h };
};
scope.onmessage = async (event: MessageEvent<WorkerRequest>): Promise<void> => {
  const request = event.data; let pixels = request.pixels, width = request.width, height = request.height;
  if (request.bitmap) { const scale = Math.min(1, 640 / Math.max(request.bitmap.width, request.bitmap.height)), w = Math.max(1, Math.round(request.bitmap.width * scale)), h = Math.max(1, Math.round(request.bitmap.height * scale)); const canvas = new OffscreenCanvas(w, h), context = canvas.getContext("2d"); if (!context) throw new Error("2D canvas is unavailable"); context.drawImage(request.bitmap, 0, 0, w, h); const data = context.getImageData(0, 0, w, h); pixels = data.data; width = w; height = h; request.bitmap.close(); }
  if (!pixels) throw new Error("Worker request requires bitmap or pixels"); const small = downsample(pixels, width, height), score = scoreFrame(small.pixels, small.width, small.height); scope.postMessage({ id: request.id, score, hash: dHash(small.pixels, small.width, small.height), signature: colorSignature(small.pixels, small.width, small.height) });
};
export {};

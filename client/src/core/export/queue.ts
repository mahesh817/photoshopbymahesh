import { create } from "zustand";
import { toast } from "sonner";
import { useLibrary } from "../store/library";
import { loadEdit } from "../store/develop";
import type { PhotoRecord } from "../db/db";
import { BatchEngine, batchEngine } from "../engine/session";
import { buildExifApp1, insertApp1IntoJpeg } from "./exif";
import { encodeCanvas, mimeFor } from "./encode";
import { dedupeNames, renderFilename } from "./filename";
import { computeOutputSize, outputSharpenAmount } from "./size";
import { drawWatermark, loadWatermarkImage } from "./watermark";
import { buildZip, downloadBlob } from "./zip";
import type { ExportSettings } from "./types";

export type ExportJobStatus = "queued" | "running" | "done" | "cancelled" | "error";

export interface ExportQueueJob {
  id: string;
  photoId: string;
  photoName: string;
  fileName: string;
  status: ExportJobStatus;
  progress: number;
  error?: string;
}

interface ExportQueueState {
  jobs: ExportQueueJob[];
  processing: boolean;
  enqueue: (photoIds: string[], settings: ExportSettings) => string[];
  cancel: (jobId: string) => void;
  clearFinished: () => void;
}

type ExportFile = { name: string; data: Uint8Array };

const aborters = new Map<string, AbortController>();
const settingsByJob = new Map<string, ExportSettings>();
let running = false;
let sequence = 0;

const jobId = (): string => {
  sequence += 1;
  return `export-${Date.now().toString(36)}-${sequence.toString(36)}`;
};

function updateJob(id: string, patch: Partial<ExportQueueJob>): void {
  useExportQueue.setState(state => ({
    jobs: state.jobs.map(job => (job.id === id ? { ...job, ...patch } : job)),
  }));
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function photoMeta(photo: PhotoRecord) {
  return {
    name: photo.fileName.replace(/\.[^.]+$/, ""),
    captureTime: photo.captureTime,
    rating: photo.rating,
    camera: photo.exif.model,
    make: photo.exif.make,
    model: photo.exif.model,
    lens: photo.exif.lens,
    iso: photo.exif.iso,
    exposureTime: photo.exif.exposureTime,
    fNumber: photo.exif.fNumber,
    focalLength: photo.exif.focalLength,
    caption: photo.caption,
    keywords: photo.keywords,
  };
}

function createCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  throw new Error("Canvas export is not supported in this environment");
}

async function renderFile(
  photo: PhotoRecord,
  settings: ExportSettings,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
  fileName: string
): Promise<ExportFile> {
  if (signal.aborted) throw new DOMException("Export cancelled", "AbortError");
  const { stack } = await loadEdit(photo.id);
  const [sourceW, sourceH] = BatchEngine.croppedFullSize(photo, stack);
  const output = computeOutputSize(sourceW, sourceH, settings.resize);
  const render = await batchEngine.renderExport(photo, stack, output.width, output.height, {
    colorSpace: settings.colorSpace,
    outputSharpen: outputSharpenAmount(settings.outputSharpen),
    signal,
    onProgress: p => onProgress(Math.max(0, Math.min(0.72, p * 0.72))),
  });
  if (signal.aborted) throw new DOMException("Export cancelled", "AbortError");

  const canvas = createCanvas(render.width, render.height);
  const context = canvas.getContext("2d");
  if (!context || !("putImageData" in context) || !("measureText" in context))
    throw new Error("Unable to create a 2D export canvas");
  context.putImageData(
    new ImageData(new Uint8ClampedArray(render.data), render.width, render.height),
    0,
    0
  );

  let watermarkImage: ImageBitmap | undefined;
  if (
    settings.watermark.enabled &&
    settings.watermark.kind === "image" &&
    settings.watermark.imageDataUrl
  ) {
    watermarkImage = await loadWatermarkImage(settings.watermark.imageDataUrl);
  }
  drawWatermark(context, render.width, render.height, settings.watermark, watermarkImage);
  watermarkImage?.close();
  onProgress(0.82);

  const encoded = await encodeCanvas(canvas, settings.format, settings.quality);
  let bytes = new Uint8Array(await encoded.arrayBuffer());
  if (settings.format === "jpeg" && settings.metadata !== "none") {
    const exif = buildExifApp1(photoMeta(photo), {
      mode: settings.metadata === "all" ? "all" : "copyright",
      copyright: settings.copyright,
      software: "LumaAI",
      width: render.width,
      height: render.height,
    });
    bytes = Uint8Array.from(insertApp1IntoJpeg(bytes, exif));
  }
  onProgress(1);
  return { name: fileName, data: bytes };
}

async function processOne(
  job: ExportQueueJob,
  settings: ExportSettings,
  usedNames: string[]
): Promise<ExportFile> {
  const photo = useLibrary.getState().byId.get(job.photoId);
  if (!photo) throw new Error("Photo is no longer in the catalog");
  const controller = new AbortController();
  aborters.set(job.id, controller);
  updateJob(job.id, { status: "running", progress: 0 });
  try {
    const { stack } = await loadEdit(photo.id);
    const [sourceW, sourceH] = BatchEngine.croppedFullSize(photo, stack);
    const output = computeOutputSize(sourceW, sourceH, settings.resize);
    const rawName = renderFilename(
      settings.filenameTemplate,
      {
        name: photo.fileName.replace(/\.[^.]+$/, ""),
        seq: usedNames.length + 1,
        total: useExportQueue.getState().jobs.length,
        date: new Date(photo.captureTime),
        rating: photo.rating,
        width: output.width,
        height: output.height,
      },
      `.${settings.format === "jpeg" ? "jpg" : settings.format}`
    );
    const name = dedupeNames([...usedNames, rawName]).at(-1) ?? rawName;
    usedNames.push(name);
    updateJob(job.id, { fileName: name });
    const file = await renderFile(
      photo,
      settings,
      controller.signal,
      progress => updateJob(job.id, { progress }),
      name
    );
    updateJob(job.id, { status: "done", progress: 1 });
    return file;
  } catch (error) {
    if (controller.signal.aborted || isAbortError(error)) {
      updateJob(job.id, { status: "cancelled", progress: 0 });
      throw new DOMException("Export cancelled", "AbortError");
    }
    const message = error instanceof Error ? error.message : String(error);
    updateJob(job.id, { status: "error", progress: 0, error: message });
    throw error instanceof Error ? error : new Error(message);
  } finally {
    aborters.delete(job.id);
  }
}

async function processQueue(): Promise<void> {
  if (running) return;
  running = true;
  useExportQueue.setState({ processing: true });
  const usedNames: string[] = [];
  const files: ExportFile[] = [];
  let completed = 0;
  try {
    while (true) {
      const job = useExportQueue.getState().jobs.find(item => item.status === "queued");
      if (!job) break;
      const settings = settingsByJob.get(job.id) ?? undefined;
      if (!settings) {
        updateJob(job.id, { status: "error", error: "Export settings are missing" });
        continue;
      }
      try {
        const file = await processOne(job, settings, usedNames);
        files.push(file);
        if (!settings.zip)
          downloadBlob(
            new Blob([file.data.buffer as ArrayBuffer], { type: mimeFor(settings.format) }),
            file.name
          );
      } catch (error) {
        if (!isAbortError(error)) console.warn("Export failed", error);
      }
      completed += 1;
      const total = useExportQueue.getState().jobs.length;
      if (total > 0) {
        useExportQueue.setState(state => ({
          jobs: state.jobs.map(item =>
            item.status === "queued"
              ? item
              : { ...item, progress: item.status === "done" ? 1 : item.progress }
          ),
        }));
      }
    }
    const settings =
      files.length > 0 ? settingsByJob.get(useExportQueue.getState().jobs[0]?.id ?? "") : undefined;
    if (settings?.zip && files.length === 1) {
      downloadBlob(
        new Blob([files[0].data.buffer as ArrayBuffer], { type: mimeFor(settings.format) }),
        files[0].name
      );
    } else if (settings?.zip && files.length > 1) {
      const zip = await buildZip(files);
      downloadBlob(zip, `lumaai-export-${new Date().toISOString().slice(0, 10)}.zip`);
    }
    if (completed > 0)
      toast.success(`${files.length} photo${files.length === 1 ? "" : "s"} exported`);
  } finally {
    for (const job of useExportQueue.getState().jobs) settingsByJob.delete(job.id);
    running = false;
    useExportQueue.setState({ processing: false });
  }
}

export const useExportQueue = create<ExportQueueState>((set, get) => ({
  jobs: [],
  processing: false,
  enqueue(photoIds, settings) {
    const photos = useLibrary.getState().byId;
    const additions: ExportQueueJob[] = photoIds.flatMap(photoId => {
      const photo = photos.get(photoId);
      if (!photo) return [];
      const id = jobId();
      settingsByJob.set(id, settings);
      return [
        {
          id,
          photoId,
          photoName: photo.fileName,
          fileName: photo.fileName,
          status: "queued",
          progress: 0,
        },
      ];
    });
    if (additions.length === 0) return [];
    set(state => ({ jobs: [...state.jobs, ...additions] }));
    void processQueue();
    return additions.map(job => job.id);
  },
  cancel(id) {
    const job = get().jobs.find(item => item.id === id);
    if (!job) return;
    if (job.status === "queued") {
      updateJob(id, { status: "cancelled", progress: 0 });
      settingsByJob.delete(id);
      return;
    }
    aborters.get(id)?.abort();
  },
  clearFinished() {
    set(state => ({
      jobs: state.jobs.filter(job => job.status === "queued" || job.status === "running"),
    }));
  },
}));

export function enqueueExport(photoIds: string[], settings: ExportSettings): string[] {
  return useExportQueue.getState().enqueue(photoIds, settings);
}

export function cancelExport(jobId: string): void {
  useExportQueue.getState().cancel(jobId);
}

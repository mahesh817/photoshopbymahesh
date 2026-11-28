import { useEffect, useMemo, useRef, useState } from "react";
import { Download, ImagePlus, X } from "lucide-react";
import { toast } from "sonner";
import { useUi } from "@/core/store/ui";
import { useLibrary } from "@/core/store/library";
import { loadEdit } from "@/core/store/develop";
import { BatchEngine } from "@/core/engine/session";
import { getSetting, setSetting } from "@/core/db/db";
import { computeOutputSize, outputSharpenAmount } from "@/core/export/size";
import { detectEncodeSupport } from "@/core/export/encode";
import { renderFilename } from "@/core/export/filename";
import { enqueueExport } from "@/core/export/queue";
import { defaultExportSettings, type ExportFormat, type ExportSettings } from "@/core/export/types";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const formatLabels: Record<ExportFormat, string> = {
  jpeg: "JPEG",
  png: "PNG",
  webp: "WebP",
  avif: "AVIF",
};
const resizeLabels: Record<ExportSettings["resize"]["mode"], string> = {
  none: "Original size",
  "long-edge": "Long edge",
  "short-edge": "Short edge",
  pixels: "Width × height",
  percent: "Percentage",
};

function fieldClass(): string {
  return "h-7 rounded border border-border bg-panel-2 px-2 text-[11px] text-foreground outline-none focus:border-primary";
}

function formatBytes(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} MP`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}k px`;
  return `${Math.round(value)} px`;
}

function estimateBytes(width: number, height: number, settings: ExportSettings): string {
  const pixels = width * height;
  if (settings.format === "png") return `~${formatBytes(pixels)}`;
  const channels = settings.format === "jpeg" ? 0.55 : settings.format === "avif" ? 0.28 : 0.42;
  return `~${Math.max(1, Math.round((pixels * channels * settings.quality) / 100 / 1024))} KB`;
}

export function ExportDialog() {
  const open = useUi(s => s.exportOpen);
  const ids = useUi(s => s.exportIds);
  const setUi = useUi(s => s.set);
  const byId = useLibrary(s => s.byId);
  const [settings, setSettings] = useState<ExportSettings>(() => defaultExportSettings());
  const [support, setSupport] = useState<Record<ExportFormat, boolean>>({
    jpeg: true,
    png: true,
    webp: true,
    avif: false,
  });
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const loaded = useRef(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void Promise.all([
      getSetting<ExportSettings>("export.settings", defaultExportSettings()),
      detectEncodeSupport(),
    ]).then(([saved, detected]) => {
      if (!alive) return;
      setSettings({
        ...defaultExportSettings(),
        ...saved,
        resize: { ...defaultExportSettings().resize, ...saved.resize },
        watermark: { ...defaultExportSettings().watermark, ...saved.watermark },
      });
      setSupport(detected);
      loaded.current = true;
    });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !loaded.current) return;
    void setSetting("export.settings", settings);
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void Promise.all(
      ids.map(async id => {
        const photo = byId.get(id);
        if (!photo) return null;
        const { stack } = await loadEdit(id);
        const [w, h] = BatchEngine.croppedFullSize(photo, stack);
        const output = computeOutputSize(w, h, settings.resize);
        return [id, output] as const;
      })
    )
      .then(values => {
        if (!alive) return;
        setSizes(
          Object.fromEntries(
            values.filter(
              (v): v is readonly [string, { width: number; height: number }] => v !== null
            )
          )
        );
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open, ids, byId, settings.resize]);

  const selectedPhotos = useMemo(
    () => ids.map(id => byId.get(id)).filter((p): p is NonNullable<typeof p> => p !== undefined),
    [ids, byId]
  );
  const update = <K extends keyof ExportSettings>(key: K, value: ExportSettings[K]) =>
    setSettings(current => ({ ...current, [key]: value }));
  const updateResize = (patch: Partial<ExportSettings["resize"]>) =>
    setSettings(current => ({ ...current, resize: { ...current.resize, ...patch } }));
  const updateWatermark = (patch: Partial<ExportSettings["watermark"]>) =>
    setSettings(current => ({ ...current, watermark: { ...current.watermark, ...patch } }));

  const close = () => setUi("exportOpen", false);
  const samplePhoto = selectedPhotos[0];
  const sampleSize = samplePhoto ? sizes[samplePhoto.id] : undefined;
  const sampleName =
    samplePhoto && sampleSize
      ? renderFilename(
          settings.filenameTemplate,
          {
            name: samplePhoto.fileName.replace(/\.[^.]+$/, ""),
            seq: 1,
            total: selectedPhotos.length,
            date: new Date(samplePhoto.captureTime),
            rating: samplePhoto.rating,
            width: sampleSize.width,
            height: sampleSize.height,
          },
          `.${settings.format === "jpeg" ? "jpg" : settings.format}`
        )
      : "photo.jpg";
  const start = () => {
    if (!settings.format || !support[settings.format]) {
      toast.error(`${formatLabels[settings.format]} encoding is not available in this browser`);
      return;
    }
    enqueueExport(ids, settings);
    close();
  };

  const pickWatermark = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") updateWatermark({ imageDataUrl: reader.result });
    };
    reader.readAsDataURL(file);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={value => {
        if (!value) close();
      }}
    >
      <DialogContent className="max-h-[min(92vh,760px)] max-w-2xl overflow-y-auto border-border bg-panel p-0 text-foreground">
        <DialogHeader className="border-b border-border px-4 py-3 text-left">
          <DialogTitle className="text-sm font-medium">
            Export {selectedPhotos.length} photo{selectedPhotos.length === 1 ? "" : "s"}
          </DialogTitle>
          <DialogDescription className="text-[11px] text-muted-foreground">
            Render full resolution from the non-destructive edit stack.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 p-4 text-[11px]">
          <section className="grid gap-2">
            <h3 className="uppercase tracking-[0.08em] text-muted-foreground">File</h3>
            <div className="grid grid-cols-3 gap-2">
              <label className="grid gap-1">
                Format
                <select
                  className={fieldClass()}
                  value={settings.format}
                  onChange={e => update("format", e.target.value as ExportFormat)}
                >
                  {(Object.keys(formatLabels) as ExportFormat[]).map(format => (
                    <option key={format} value={format} disabled={!support[format]}>
                      {formatLabels[format]}
                      {support[format] ? "" : " · unavailable"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1">
                Colour space
                <select
                  className={fieldClass()}
                  value={settings.colorSpace}
                  onChange={e =>
                    update("colorSpace", e.target.value as ExportSettings["colorSpace"])
                  }
                >
                  <option value="srgb">sRGB</option>
                  <option value="display-p3">Display P3</option>
                </select>
              </label>
              <label className="grid gap-1">
                Metadata
                <select
                  className={fieldClass()}
                  value={settings.metadata}
                  onChange={e => update("metadata", e.target.value as ExportSettings["metadata"])}
                >
                  <option value="all">All metadata</option>
                  <option value="copyright">Copyright only</option>
                  <option value="none">None</option>
                </select>
              </label>
            </div>
            <ParamSlider
              label="Quality"
              value={settings.quality}
              min={1}
              max={100}
              def={90}
              onChange={value => update("quality", value)}
              onCommit={value => update("quality", value)}
              format={value => `${Math.round(value)}%`}
              disabled={settings.format === "png"}
            />
            <label className="flex items-center gap-2 text-muted-foreground">
              <input
                type="checkbox"
                checked={settings.zip}
                onChange={e => update("zip", e.target.checked)}
              />{" "}
              Bundle multiple files as one ZIP
            </label>
            {settings.metadata !== "none" && (
              <label className="flex items-center gap-2 text-muted-foreground">
                <input
                  type="text"
                  className={cn(fieldClass(), "flex-1")}
                  placeholder="Copyright notice"
                  value={settings.copyright}
                  onChange={e => update("copyright", e.target.value)}
                />
              </label>
            )}
          </section>

          <section className="grid gap-2">
            <h3 className="uppercase tracking-[0.08em] text-muted-foreground">Resize</h3>
            <div className="grid grid-cols-[1fr_110px_110px] gap-2">
              <label className="grid gap-1">
                Mode
                <select
                  className={fieldClass()}
                  value={settings.resize.mode}
                  onChange={e =>
                    updateResize({ mode: e.target.value as ExportSettings["resize"]["mode"] })
                  }
                >
                  {(Object.keys(resizeLabels) as ExportSettings["resize"]["mode"][]).map(mode => (
                    <option key={mode} value={mode}>
                      {resizeLabels[mode]}
                    </option>
                  ))}
                </select>
              </label>
              {settings.resize.mode === "pixels" ? (
                <>
                  <label className="grid gap-1">
                    Width
                    <input
                      className={fieldClass()}
                      type="number"
                      min={1}
                      value={settings.resize.width ?? 2000}
                      onChange={e => updateResize({ width: Number(e.target.value) })}
                    />
                  </label>
                  <label className="grid gap-1">
                    Height
                    <input
                      className={fieldClass()}
                      type="number"
                      min={1}
                      value={settings.resize.height ?? 2000}
                      onChange={e => updateResize({ height: Number(e.target.value) })}
                    />
                  </label>
                </>
              ) : settings.resize.mode === "none" ? (
                <div />
              ) : (
                <label className="col-span-2 grid gap-1">
                  Value
                  <input
                    className={fieldClass()}
                    type="number"
                    min={1}
                    value={settings.resize.value}
                    onChange={e => updateResize({ value: Number(e.target.value) })}
                  />
                </label>
              )}
            </div>
            <label className="flex items-center gap-2 text-muted-foreground">
              <input
                type="checkbox"
                checked={settings.resize.dontEnlarge}
                onChange={e => updateResize({ dontEnlarge: e.target.checked })}
              />{" "}
              Don't enlarge
            </label>
            <div className="grid gap-1 rounded border border-border bg-panel-2 p-2">
              {selectedPhotos.map(photo => {
                const size = sizes[photo.id];
                return (
                  <div className="flex items-center justify-between gap-2" key={photo.id}>
                    <span className="truncate text-muted-foreground">{photo.fileName}</span>
                    <span className="shrink-0 font-mono text-[10px]">
                      {size
                        ? `${size.width} × ${size.height} · ${estimateBytes(size.width, size.height, settings)}`
                        : "Calculating…"}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="grid gap-2">
            <h3 className="uppercase tracking-[0.08em] text-muted-foreground">Output sharpening</h3>
            <div className="grid grid-cols-2 gap-2">
              <select
                className={fieldClass()}
                value={settings.outputSharpen.target}
                onChange={e =>
                  update("outputSharpen", {
                    ...settings.outputSharpen,
                    target: e.target.value as ExportSettings["outputSharpen"]["target"],
                  })
                }
              >
                <option value="none">None</option>
                <option value="screen">Screen</option>
                <option value="matte">Matte paper</option>
                <option value="glossy">Glossy paper</option>
              </select>
              <select
                className={fieldClass()}
                value={settings.outputSharpen.amount}
                disabled={settings.outputSharpen.target === "none"}
                onChange={e =>
                  update("outputSharpen", {
                    ...settings.outputSharpen,
                    amount: e.target.value as ExportSettings["outputSharpen"]["amount"],
                  })
                }
              >
                <option value="low">Low</option>
                <option value="standard">Standard</option>
                <option value="high">High</option>
              </select>
            </div>
            <span className="text-[10px] text-muted-foreground">
              Render amount: {Math.round(outputSharpenAmount(settings.outputSharpen) * 100)}%
            </span>
          </section>

          <section className="grid gap-2">
            <h3 className="uppercase tracking-[0.08em] text-muted-foreground">Watermark</h3>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.watermark.enabled}
                onChange={e => updateWatermark({ enabled: e.target.checked })}
              />{" "}
              Enable watermark
            </label>
            {settings.watermark.enabled && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    className={fieldClass()}
                    value={settings.watermark.kind}
                    onChange={e =>
                      updateWatermark({
                        kind: e.target.value as ExportSettings["watermark"]["kind"],
                      })
                    }
                  >
                    <option value="text">Text</option>
                    <option value="image">Logo image</option>
                  </select>
                  <select
                    className={fieldClass()}
                    value={settings.watermark.position}
                    onChange={e =>
                      updateWatermark({
                        position: e.target.value as ExportSettings["watermark"]["position"],
                      })
                    }
                  >
                    <option value="tl">Top left</option>
                    <option value="tc">Top centre</option>
                    <option value="tr">Top right</option>
                    <option value="cl">Centre left</option>
                    <option value="cc">Centre</option>
                    <option value="cr">Centre right</option>
                    <option value="bl">Bottom left</option>
                    <option value="bc">Bottom centre</option>
                    <option value="br">Bottom right</option>
                  </select>
                </div>
                {settings.watermark.kind === "text" ? (
                  <Input
                    className="h-7 text-[11px]"
                    placeholder="Watermark text"
                    value={settings.watermark.text}
                    onChange={e => updateWatermark({ text: e.target.value })}
                  />
                ) : (
                  <label className="flex h-7 cursor-pointer items-center gap-2 rounded border border-border bg-panel-2 px-2 text-muted-foreground">
                    <ImagePlus className="size-3" />{" "}
                    {settings.watermark.imageDataUrl ? "Logo selected" : "Choose logo image"}
                    <input
                      className="hidden"
                      type="file"
                      accept="image/*"
                      onChange={e => pickWatermark(e.target.files?.[0])}
                    />
                  </label>
                )}
                <ParamSlider
                  label="Size"
                  value={settings.watermark.sizePct}
                  min={1}
                  max={30}
                  def={5}
                  step={0.5}
                  onChange={value => updateWatermark({ sizePct: value })}
                  onCommit={value => updateWatermark({ sizePct: value })}
                  format={value => `${value.toFixed(1)}%`}
                />
                <ParamSlider
                  label="Opacity"
                  value={settings.watermark.opacity}
                  min={0}
                  max={100}
                  def={70}
                  onChange={value => updateWatermark({ opacity: value })}
                  onCommit={value => updateWatermark({ opacity: value })}
                  format={value => `${Math.round(value)}%`}
                />
                {settings.watermark.kind === "text" && (
                  <label className="flex items-center gap-2">
                    Colour
                    <input
                      className="h-6 w-8 border-0 bg-transparent p-0"
                      type="color"
                      value={settings.watermark.color}
                      onChange={e => updateWatermark({ color: e.target.value })}
                    />
                  </label>
                )}
              </>
            )}
          </section>

          <section className="grid gap-2">
            <h3 className="uppercase tracking-[0.08em] text-muted-foreground">Filename</h3>
            <Input
              className="h-7 text-[11px]"
              value={settings.filenameTemplate}
              onChange={e => update("filenameTemplate", e.target.value)}
            />
            <span className="text-[10px] text-muted-foreground">
              Tokens: &#123;name&#125; &#123;seq&#125; &#123;seq:03&#125; &#123;date&#125;
              &#123;time&#125; &#123;rating&#125; &#123;w&#125; &#123;h&#125;
            </span>
            <span className="font-mono text-[10px] text-primary">Sample: {sampleName}</span>
          </section>
        </div>
        <DialogFooter className="sticky bottom-0 z-10 border-t border-border bg-panel px-4 py-3 sm:justify-between">
          <Button variant="ghost" size="sm" onClick={close}>
            <X className="size-3" /> Cancel
          </Button>
          <Button size="sm" onClick={start} disabled={selectedPhotos.length === 0}>
            <Download className="size-3" /> Start export
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

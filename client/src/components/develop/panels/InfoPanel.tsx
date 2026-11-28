import { PanelSection } from "@/components/luma/PanelSection";
import { useDevelop } from "@/core/store/develop";
import { useLibrary } from "@/core/store/library";
import { formatShutter } from "@/core/decode/decode";
import { InfoRow, mutedText } from "./widgets/PanelWidgets";

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(value: number): string {
  if (!value) return "–";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value)
  );
}

export function InfoPanel() {
  const photoId = useDevelop(s => s.photoId);
  const photo = useLibrary(s => (photoId ? s.byId.get(photoId) : undefined));
  if (!photo)
    return (
      <PanelSection id="info" title="Info" edited={false} onReset={() => undefined}>
        <div className={mutedText}>No photo selected</div>
      </PanelSection>
    );
  const exif = photo.exif;
  const camera = [exif.make, exif.model].filter(Boolean).join(" ") || "–";
  return (
    <PanelSection id="info" title="Info" edited={false} onReset={() => undefined}>
      <div className="space-y-1">
        <div className="mb-1 flex flex-wrap gap-1">
          <span className="rounded-sm border border-border bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            {photo.isRaw ? "RAW" : (photo.mime.split("/").pop()?.toUpperCase() ?? "IMAGE")}
          </span>
          {photo.edited && (
            <span className="rounded-sm border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
              Edited
            </span>
          )}
          {photo.aiEdited && (
            <span className="rounded-sm border border-violet-400/40 bg-violet-400/10 px-1.5 py-0.5 text-[10px] text-violet-300">
              AI edited
            </span>
          )}
        </div>
        <InfoRow label="File" value={photo.fileName} />
        <InfoRow label="Dimensions" value={`${photo.width} × ${photo.height}`} />
        <InfoRow label="Size" value={formatBytes(photo.size)} />
        <InfoRow label="Camera" value={camera} />
        <InfoRow label="Lens" value={exif.lens ?? "–"} />
        <InfoRow label="ISO" value={exif.iso ? `ISO ${exif.iso}` : "–"} />
        <InfoRow label="Shutter" value={formatShutter(exif.exposureTime)} />
        <InfoRow label="Aperture" value={exif.fNumber ? `ƒ/${exif.fNumber.toFixed(1)}` : "–"} />
        <InfoRow
          label="Focal length"
          value={exif.focalLength ? `${exif.focalLength.toFixed(0)} mm` : "–"}
        />
        <InfoRow label="Captured" value={formatDate(exif.captureTime ?? photo.captureTime)} />
      </div>
    </PanelSection>
  );
}

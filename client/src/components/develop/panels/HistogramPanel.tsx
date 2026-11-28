import { useEffect, useRef } from "react";
import { PanelSection } from "@/components/luma/PanelSection";
import { useDevelop } from "@/core/store/develop";
import { buttonClass, activeButtonClass, mutedText } from "./widgets/PanelWidgets";

function HistogramCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const histogram = useDevelop(s => s.histogram);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#17191c";
    ctx.fillRect(0, 0, w, h);
    if (!histogram) return;
    const max = Math.max(
      1,
      ...Array.from(histogram.r),
      ...Array.from(histogram.g),
      ...Array.from(histogram.b),
      ...Array.from(histogram.l)
    );
    const draw = (bins: Uint32Array, color: string, width: number, alpha: number) => {
      ctx.beginPath();
      bins.forEach((value, i) => {
        const x = (i / 255) * w;
        const y = h - (Math.log1p(value) / Math.log1p(max)) * h * 0.92;
        if (i === 0) ctx.moveTo(x, h);
        ctx.lineTo(x, y);
      });
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.beginPath();
      bins.forEach((value, i) => {
        const x = (i / 255) * w;
        const y = h - (Math.log1p(value) / Math.log1p(max)) * h * 0.92;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha + 0.12;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    draw(histogram.l, "#d8dce0", 1, 0.22);
    draw(histogram.r, "#ef5350", 1, 0.55);
    draw(histogram.g, "#66bb6a", 1, 0.5);
    draw(histogram.b, "#42a5f5", 1, 0.5);
  }, [histogram]);
  return (
    <canvas
      ref={canvasRef}
      className="h-28 w-full rounded-sm border border-border"
      aria-label="RGB and luminance histogram"
    />
  );
}

export function HistogramPanel() {
  const clipping = useDevelop(s => s.clipping);
  const set = useDevelop(s => s.set);
  const histogram = useDevelop(s => s.histogram);
  const readout = useDevelop(s => s.readout);
  const info = useDevelop(s => s.renderInfo);
  const displayColorSpace = useDevelop(s => s.displayColorSpace);
  return (
    <PanelSection id="histogram" title="Histogram" edited={false} onReset={() => undefined}>
      <div className="relative">
        <HistogramCanvas />
        <button
          type="button"
          className={`absolute left-1 top-1 size-0 border-x-[7px] border-b-[10px] border-x-transparent ${histogram && histogram.clipLow > 0 ? "border-b-sky-300" : "border-b-muted-foreground/45"}`}
          onClick={() => set("clipping", !clipping)}
          aria-label="Toggle shadow clipping"
          title="Toggle clipping preview"
        />
        <button
          type="button"
          className={`absolute right-1 top-1 size-0 border-x-[7px] border-b-[10px] border-x-transparent ${histogram && histogram.clipHigh > 0 ? "border-b-red-400" : "border-b-muted-foreground/45"}`}
          onClick={() => set("clipping", !clipping)}
          aria-label="Toggle highlight clipping"
          title="Toggle clipping preview"
        />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px] text-muted-foreground">
        <span>
          {readout
            ? `R ${readout.r}  G ${readout.g}  B ${readout.b}`
            : "Move over image for readout"}
        </span>
        <span>
          {info.width > 0 ? `${info.width}×${info.height} · ${Math.round(info.ms)}ms` : "–"}
        </span>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className={mutedText}>Display</span>
        <div className="flex gap-1">
          <button
            type="button"
            className={displayColorSpace === "srgb" ? activeButtonClass : buttonClass}
            onClick={() => set("displayColorSpace", "srgb")}
          >
            sRGB
          </button>
          <button
            type="button"
            className={displayColorSpace === "display-p3" ? activeButtonClass : buttonClass}
            onClick={() => set("displayColorSpace", "display-p3")}
          >
            P3
          </button>
        </div>
      </div>
    </PanelSection>
  );
}

/**
 * Precision slider used by every develop control.
 *  - drag the track or scrub the label horizontally
 *  - Shift = fine control (10x slower), double-click = reset to default
 *  - arrow keys step (Shift = 10 steps), value field is editable
 *  - Alt while dragging tone sliders shows the clipping preview
 * `onChange` fires live during interaction, `onCommit` once on release.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { useDevelop } from "@/core/store/develop";

export interface ParamSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  def?: number;
  step?: number;
  onChange: (v: number) => void;
  onCommit: (v: number) => void;
  format?: (v: number) => string;
  /** CSS background for the track (e.g. temperature gradient) */
  track?: string;
  /** enable Alt-drag clipping preview */
  clipPreview?: boolean;
  disabled?: boolean;
  className?: string;
  /** show a filled bar from the default value */
  centered?: boolean;
}

const decimals = (step: number) => (step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step))));

export function ParamSlider({
  label,
  value,
  min,
  max,
  def = 0,
  step = 1,
  onChange,
  onCommit,
  format,
  track,
  clipPreview,
  disabled,
  className,
  centered = true,
}: ParamSliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ startX: number; startV: number; width: number; mode: "track" | "scrub"; last: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(false);
  const setTempClip = useDevelop(s => s.set);

  const quant = useCallback(
    (v: number) => {
      const q = Math.round(v / step) * step;
      return Math.min(max, Math.max(min, Number(q.toFixed(decimals(step)))));
    },
    [min, max, step]
  );

  const fmt = format ?? ((v: number) => (v > 0 && min < 0 ? "+" : "") + v.toFixed(decimals(step)));
  const pct = ((value - min) / (max - min)) * 100;
  const defPct = ((def - min) / (max - min)) * 100;

  const begin = (e: PointerEvent<HTMLElement>, mode: "track" | "scrub") => {
    if (disabled || e.button !== 0) return;
    const el = trackRef.current;
    if (!el) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    let v = value;
    if (mode === "track" && !e.shiftKey) {
      v = quant(min + ((e.clientX - rect.left) / rect.width) * (max - min));
      onChange(v);
    }
    drag.current = { startX: e.clientX, startV: v, width: rect.width, mode, last: v };
    setActive(true);
    if (clipPreview && e.altKey) setTempClip("tempClipping", true);
  };

  const move = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const fine = e.shiftKey ? 0.1 : 1;
    const span = max - min;
    const scale = d.mode === "scrub" ? 0.6 : 1;
    const v = quant(d.startV + ((e.clientX - d.startX) / d.width) * span * fine * scale);
    if (clipPreview) setTempClip("tempClipping", e.altKey);
    if (v !== d.last) {
      d.last = v;
      onChange(v);
    }
  };

  const end = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setActive(false);
    if (clipPreview) setTempClip("tempClipping", false);
    onCommit(d.last);
  };

  const reset = () => {
    if (disabled) return;
    onChange(def);
    onCommit(def);
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const k = e.shiftKey ? 10 : 1;
    let v: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") v = quant(value + step * k);
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") v = quant(value - step * k);
    if (e.key === "Home") v = min;
    if (e.key === "End") v = max;
    if (e.key === "Delete" || e.key === "Backspace") v = def;
    if (v !== null) {
      e.preventDefault();
      e.stopPropagation();
      onChange(v);
      onCommit(v);
    }
  };

  useEffect(() => {
    if (!editing) setText(value.toFixed(decimals(step)));
  }, [value, editing, step]);

  const fillStyle: CSSProperties = centered
    ? { left: `${Math.min(pct, defPct)}%`, width: `${Math.abs(pct - defPct)}%` }
    : { left: 0, width: `${pct}%` };

  return (
    <div className={cn("group flex h-6 select-none items-center gap-2", disabled && "opacity-40", className)}>
      <div
        className="w-[88px] shrink-0 cursor-ew-resize truncate text-[11px] text-muted-foreground group-hover:text-foreground"
        onPointerDown={e => begin(e, "scrub")}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={reset}
        title={`${label} — drag to scrub, Shift for fine, double-click to reset`}
      >
        {label}
      </div>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={fmt(value)}
        className="relative h-4 flex-1 cursor-pointer touch-none outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onPointerDown={e => begin(e, "track")}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={reset}
        onKeyDown={onKey}
      >
        <div
          className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-secondary"
          style={track ? { background: track, height: 4 } : undefined}
        />
        {!track && <div className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-foreground/35" style={fillStyle} />}
        {centered && min < def && <div className="absolute top-1/2 h-2 w-px -translate-y-1/2 bg-muted-foreground/50" style={{ left: `${defPct}%` }} />}
        <div
          className={cn(
            "absolute top-1/2 h-3 w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-background bg-foreground shadow transition-transform",
            active && "scale-y-125 bg-primary"
          )}
          style={{ left: `${pct}%` }}
        />
      </div>
      {editing ? (
        <input
          autoFocus
          className="h-5 w-12 rounded-sm border border-input bg-background px-1 text-right font-mono text-[11px] outline-none"
          value={text}
          onChange={e => setText(e.target.value)}
          onBlur={() => {
            setEditing(false);
            const n = Number(text.replace("+", ""));
            if (Number.isFinite(n)) {
              const v = quant(n);
              onChange(v);
              onCommit(v);
            }
          }}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setEditing(false);
          }}
        />
      ) : (
        <button
          type="button"
          className={cn("h-5 w-12 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-foreground hover:text-foreground", value !== def && "text-foreground")}
          onClick={() => !disabled && setEditing(true)}
          onDoubleClick={reset}
          aria-label={`Edit ${label} value`}
        >
          {fmt(value)}
        </button>
      )}
    </div>
  );
}

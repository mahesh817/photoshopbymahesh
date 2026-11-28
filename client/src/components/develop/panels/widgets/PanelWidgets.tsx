import {
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import type { Point } from "@shared/editSchema";
import { normalizeCurve } from "@shared/editSchema";
import { monotoneSpline } from "@/core/color/colorMath";
import type { Histogram } from "@/core/engine/renderer";

export const selectClass =
  "h-6 w-full rounded-sm border border-border bg-panel-2 px-1.5 text-[11px] text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring";
export const buttonClass =
  "rounded-sm border border-border bg-panel-2 px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
export const activeButtonClass =
  "rounded-sm border border-primary/70 bg-primary/15 px-2 py-1 text-[11px] text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
export const mutedText = "text-[11px] text-muted-foreground";

export function Tabs({
  items,
  value,
  onChange,
}: {
  items: readonly string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex overflow-hidden rounded-sm border border-border bg-panel-2">
      {items.map(item => (
        <button
          type="button"
          key={item}
          className={
            value === item
              ? "flex-1 bg-primary/15 px-2 py-1 text-[10px] font-medium text-primary"
              : "flex-1 px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground"
          }
          onClick={() => onChange(item)}
        >
          {item}
        </button>
      ))}
    </div>
  );
}

export function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border/40 py-1 last:border-0">
      <span className={mutedText}>{label}</span>
      <span className="max-w-[68%] truncate text-right font-mono text-[11px] text-foreground">
        {value}
      </span>
    </div>
  );
}

function histogramPath(values: Uint32Array, width: number, height: number, max: number): string {
  const points: string[] = [];
  for (let i = 0; i < values.length; i++) {
    const x = (i / (values.length - 1)) * width;
    const y = height - (Math.log1p(values[i]) / Math.log1p(max)) * height;
    points.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  }
  return points.join(" ");
}

export function CurveEditor({
  channel,
  points,
  histogram,
  onChange,
  onCommit,
}: {
  channel: "rgb" | "r" | "g" | "b";
  points: Point[];
  histogram: Histogram | null;
  onChange: (points: Point[]) => void;
  onCommit: (points: Point[]) => void;
}) {
  const size = 240;
  const pad = 12;
  const graph = size - pad * 2;
  const [dragging, setDragging] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const values =
    channel === "r"
      ? histogram?.r
      : channel === "g"
        ? histogram?.g
        : channel === "b"
          ? histogram?.b
          : histogram?.l;
  const max = values ? Math.max(1, ...Array.from(values)) : 1;
  const toPoint = (event: ReactPointerEvent<SVGSVGElement>): Point => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0.5, y: 0.5 };
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left - pad) / graph)),
      y: Math.min(1, Math.max(0, 1 - (event.clientY - rect.top - pad) / graph)),
    };
  };
  const toSvg = (p: Point): [number, number] => [pad + p.x * graph, pad + (1 - p.y) * graph];
  // same Fritsch–Carlson interpolant the renderer bakes into its curve LUT,
  // so the drawn curve is exactly what is applied to the image
  const spline = monotoneSpline([...points].sort((p, q) => p.x - q.x));
  const path = Array.from({ length: 129 }, (_, i) => {
    const x = i / 128;
    const y = Math.min(1, Math.max(0, spline(x)));
    const [sx, sy] = toSvg({ x, y });
    return `${i === 0 ? "M" : "L"}${sx.toFixed(2)},${sy.toFixed(2)}`;
  }).join(" ");
  const histogramPathForSvg = values ? histogramPath(values, graph, graph * 0.72, max) : "";
  const channelColor =
    channel === "r"
      ? "#ef5350"
      : channel === "g"
        ? "#66bb6a"
        : channel === "b"
          ? "#42a5f5"
          : "#e8a33d";
  const updatePoint = (index: number, p: Point, commit = false) => {
    const next = points.map((point, i) => (i === index ? p : { ...point }));
    const normalized = normalizeCurve(next);
    onChange(normalized);
    if (commit) onCommit(normalized);
  };
  const addPoint = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.target !== event.currentTarget) return;
    const p = toPoint(event);
    const next = normalizeCurve([...points, p]);
    onChange(next);
    onCommit(next);
  };
  const beginDrag = (event: ReactPointerEvent<SVGCircleElement>, index: number) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(index);
  };
  const moveDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (dragging === null) return;
    const p = toPoint(event);
    const isEndpoint = dragging === 0 || dragging === points.length - 1;
    if (
      !isEndpoint &&
      (event.clientX < (svgRef.current?.getBoundingClientRect().left ?? 0) ||
        event.clientX > (svgRef.current?.getBoundingClientRect().right ?? 0))
    ) {
      const next = points.filter((_, i) => i !== dragging);
      setDragging(null);
      onChange(normalizeCurve(next));
      onCommit(normalizeCurve(next));
      return;
    }
    updatePoint(dragging, { x: isEndpoint ? points[dragging].x : p.x, y: p.y });
  };
  const endDrag = () => {
    if (dragging !== null) {
      const next = normalizeCurve(points);
      onCommit(next);
      setDragging(null);
    }
  };
  const removePoint = (index: number) => {
    if (points.length <= 2 || index === 0 || index === points.length - 1) return;
    const next = normalizeCurve(points.filter((_, i) => i !== index));
    onChange(next);
    onCommit(next);
  };
  return (
    <div className="flex justify-center">
      <svg
        ref={svgRef}
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="touch-none rounded-sm border border-border bg-panel-2"
        role="img"
        aria-label={`${channel} tone curve; click to add, drag to move, double-click to delete`}
        onPointerDown={addPoint}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <rect
          x={pad}
          y={pad}
          width={graph}
          height={graph}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.25"
        />
        {[0.25, 0.5, 0.75].map(v => (
          <line
            key={`v${v}`}
            x1={pad + graph * v}
            y1={pad}
            x2={pad + graph * v}
            y2={pad + graph}
            stroke="currentColor"
            strokeOpacity="0.1"
          />
        ))}
        {[0.25, 0.5, 0.75].map(v => (
          <line
            key={`h${v}`}
            x1={pad}
            y1={pad + graph * v}
            x2={pad + graph}
            y2={pad + graph * v}
            stroke="currentColor"
            strokeOpacity="0.1"
          />
        ))}
        {histogramPathForSvg && (
          <polyline
            points={histogramPathForSvg
              .split(" ")
              .map(pair => {
                const [x, y] = pair.split(",").map(Number);
                return `${(pad + x).toFixed(2)},${(pad + y + graph * 0.14).toFixed(2)}`;
              })
              .join(" ")}
            fill="none"
            stroke="#aab0b7"
            strokeOpacity="0.16"
            strokeWidth="2"
          />
        )}
        <path d={path} fill="none" stroke={channelColor} strokeWidth="2" />
        {points.map((point, index) => {
          const [cx, cy] = toSvg(point);
          return (
            <circle
              key={`${point.x}-${index}`}
              cx={cx}
              cy={cy}
              r="4"
              fill={channelColor}
              stroke="#15171a"
              strokeWidth="1.5"
              onPointerDown={event => beginDrag(event, index)}
              onDoubleClick={() => removePoint(index)}
            />
          );
        })}
      </svg>
    </div>
  );
}

export function ColorWheel({
  hue,
  sat,
  onChange,
  onCommit,
  onReset,
}: {
  hue: number;
  sat: number;
  onChange: (hue: number, sat: number) => void;
  onCommit: (hue: number, sat: number) => void;
  onReset: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const point = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return { hue, sat };
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    const radius = Math.min(rect.width, rect.height) / 2;
    return {
      hue:
        (Math.atan2(dy, dx) * 180) / Math.PI + 90 < 0
          ? (Math.atan2(dy, dx) * 180) / Math.PI + 450
          : (Math.atan2(dy, dx) * 180) / Math.PI + 90,
      sat: Math.min(100, Math.max(0, (Math.hypot(dx, dy) / radius) * 100)),
    };
  };
  const update = (event: ReactPointerEvent<HTMLDivElement>, commit = false) => {
    const next = point(event);
    const fine = event.shiftKey ? 0.2 : 1;
    const h = (next.hue * fine + hue * (1 - fine) + 360) % 360;
    const s = Math.min(100, Math.max(0, next.sat * fine + sat * (1 - fine)));
    onChange(h, s);
    if (commit) onCommit(h, s);
  };
  const rad = ((hue - 90) * Math.PI) / 180;
  const puckStyle: CSSProperties = {
    left: `${50 + Math.cos(rad) * sat * 0.42}%`,
    top: `${50 + Math.sin(rad) * sat * 0.42}%`,
    borderColor: `hsl(${hue} 90% 70%)`,
  };
  return (
    <div
      ref={ref}
      className="relative mx-auto size-28 touch-none rounded-full border border-border"
      style={{ background: "conic-gradient(from 0deg, #f44, #ff0, #4f6, #4cf, #64f, #f4c, #f44)" }}
      role="slider"
      tabIndex={0}
      aria-label="Color wheel hue and saturation"
      aria-valuenow={Math.round(hue)}
      onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
        update(event);
      }}
      onPointerMove={event => {
        if (dragging) update(event);
      }}
      onPointerUp={event => {
        if (dragging) update(event, true);
        setDragging(false);
      }}
      onPointerCancel={() => setDragging(false)}
      onDoubleClick={onReset}
    >
      <div className="absolute inset-[18%] rounded-full border border-white/20 bg-panel/65" />
      <div
        className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-panel"
        style={puckStyle}
      />
    </div>
  );
}

export function SliderGroup({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`space-y-0.5 ${className}`}>{children}</div>;
}

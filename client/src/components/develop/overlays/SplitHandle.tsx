/** Draggable divider for the split before/after view. */
import { useRef } from "react";
import { clamp } from "@shared/editSchema";
import { editorSession } from "@/core/engine/session";
import { useDevelop } from "@/core/store/develop";
import { qToCss, useFrameTick } from "./project";

export function SplitHandle() {
  useFrameTick();
  const split = useDevelop(s => s.splitPos);
  const drag = useRef(false);
  const top = qToCss(split, 0);
  const bottom = qToCss(split, 1);
  if (!top || !bottom) return null;
  const x = top[0];
  const move = (clientX: number) => {
    const q = editorSession.canvasToImage(clientX, 0);
    if (q) useDevelop.getState().set("splitPos", clamp(q[0], 0, 1));
  };
  return (
    <div
      className="absolute z-10 w-4 -translate-x-1/2 cursor-ew-resize touch-none"
      style={{ left: x, top: top[1], height: bottom[1] - top[1] }}
      role="separator"
      aria-label="Before/after divider"
      onPointerDown={e => {
        e.stopPropagation();
        drag.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => drag.current && move(e.clientX)}
      onPointerUp={() => (drag.current = false)}
    >
      <div className="mx-auto h-full w-px bg-white/80 shadow-[0_0_0_1px_rgba(0,0,0,0.4)]" />
      <div className="absolute left-1/2 top-1/2 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/80 bg-black/60 text-[9px] text-white">
        ⇔
      </div>
      <span className="pointer-events-none absolute -left-12 top-2 rounded bg-black/50 px-1 text-[10px] uppercase text-white/80">Before</span>
      <span className="pointer-events-none absolute left-5 top-2 rounded bg-black/50 px-1 text-[10px] uppercase text-white/80">After</span>
    </div>
  );
}

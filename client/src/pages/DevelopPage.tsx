/**
 * Develop module: left (presets / snapshots / history), center (toolbar,
 * canvas, filmstrip) and right (histogram, AI assist and all adjustment
 * panels). Side panels are collapsible and resizable; layout persists.
 */
import { useEffect, useRef, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { Link, useLocation, useParams } from "wouter";
import {
  ClipboardCopy,
  ClipboardPaste,
  Columns2,
  Copy,
  Crop,
  Eye,
  Bandage,
  PanelLeft,
  PanelRight,
  Redo2,
  SplitSquareHorizontal,
  SquareDashed,
  TriangleAlert,
  Undo2,
  RefreshCw,
} from "lucide-react";
import { EDIT_GROUPS } from "@shared/editSchema";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useDevelop, type CompareMode } from "@/core/store/develop";
import { useLibrary } from "@/core/store/library";
import { useUi } from "@/core/store/ui";
import { DevelopCanvas } from "@/components/develop/DevelopCanvas";
import { Filmstrip } from "@/components/library/Filmstrip";
import { HistogramPanel } from "@/components/develop/panels/HistogramPanel";
import { AiAssistPanel } from "@/components/develop/panels/AiAssistPanel";
import { BasicPanel } from "@/components/develop/panels/BasicPanel";
import { ToneCurvePanel } from "@/components/develop/panels/ToneCurvePanel";
import { ColorMixerPanel } from "@/components/develop/panels/ColorMixerPanel";
import { ColorGradingPanel } from "@/components/develop/panels/ColorGradingPanel";
import { DetailPanel } from "@/components/develop/panels/DetailPanel";
import { OpticsPanel } from "@/components/develop/panels/OpticsPanel";
import { GeometryPanel } from "@/components/develop/panels/GeometryPanel";
import { MasksPanel } from "@/components/develop/panels/MasksPanel";
import { HealPanel } from "@/components/develop/panels/HealPanel";
import { InfoPanel } from "@/components/develop/panels/InfoPanel";
import { PresetsPanel } from "@/components/develop/panels/PresetsPanel";
import { SnapshotsPanel } from "@/components/develop/panels/SnapshotsPanel";
import { HistoryPanel } from "@/components/develop/panels/HistoryPanel";

function ToolButton({
  label,
  shortcut,
  active,
  onClick,
  children,
  disabled,
  testId,
}: {
  label: string;
  shortcut?: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className={cn("size-7", active && "bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary")}
          onClick={onClick}
          aria-label={label}
          aria-pressed={active}
          disabled={disabled}
          data-testid={testId}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {label}
        {shortcut && <kbd className="ml-2 font-mono text-[10px] opacity-70">{shortcut}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

function Sep() {
  return <span className="mx-1 h-4 w-px bg-border" />;
}

const ZOOMS: { label: string; v: "fit" | "fill" | number }[] = [
  { label: "Fit", v: "fit" },
  { label: "Fill", v: "fill" },
  { label: "100%", v: 1 },
  { label: "200%", v: 2 },
];

function Toolbar() {
  const zoom = useDevelop(s => s.view.zoom);
  const compare = useDevelop(s => s.compare);
  const tool = useDevelop(s => s.tool);
  const clipping = useDevelop(s => s.clipping);
  const dcs = useDevelop(s => s.displayColorSpace);
  const copied = useDevelop(s => s.copied);
  const photoId = useDevelop(s => s.photoId);
  useDevelop(s => s.historyVersion);
  const st = useDevelop.getState();
  const ui = useUi();
  const selection = useLibrary(s => s.selection);
  const p3 = typeof window !== "undefined" && window.matchMedia?.("(color-gamut: p3)").matches;
  const setCompare = (m: CompareMode) => st.set("compare", compare === m ? "off" : m);
  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border bg-panel px-2" role="toolbar" aria-label="Develop tools">
      <ToolButton label={ui.leftOpen ? "Hide left panel" : "Show left panel"} onClick={() => ui.set("leftOpen", !ui.leftOpen)} active={ui.leftOpen}>
        <PanelLeft className="size-4" />
      </ToolButton>
      <Sep />
      <div className="flex items-center rounded border border-border/70 p-0.5" role="group" aria-label="Zoom">
        {ZOOMS.map(z => (
          <button
            key={z.label}
            className={cn("rounded-sm px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground hover:text-foreground", zoom === z.v && "bg-secondary text-foreground")}
            onClick={() => st.setView({ zoom: z.v, cx: 0.5, cy: 0.5 })}
            data-testid={`zoom-${z.label}`}
          >
            {z.label}
          </button>
        ))}
        {typeof zoom === "number" && zoom !== 1 && zoom !== 2 && (
          <span className="px-1.5 font-mono text-[10.5px] text-primary">{Math.round(zoom * 100)}%</span>
        )}
      </div>
      <Sep />
      <ToolButton label="Before / after split" shortcut="Y" active={compare === "split"} onClick={() => setCompare("split")} testId="compare-split">
        <SplitSquareHorizontal className="size-4" />
      </ToolButton>
      <ToolButton label="Side by side" active={compare === "side"} onClick={() => setCompare("side")}>
        <Columns2 className="size-4" />
      </ToolButton>
      <ToolButton label="Show before" shortcut="\" active={compare === "before"} onClick={() => setCompare("before")} testId="compare-before">
        <Eye className="size-4" />
      </ToolButton>
      <ToolButton label="Clipping warnings" shortcut="J" active={clipping} onClick={() => st.set("clipping", !clipping)}>
        <TriangleAlert className="size-4" />
      </ToolButton>
      <Sep />
      <ToolButton label="Crop & straighten" shortcut="R" active={tool === "crop"} onClick={() => st.setTool("crop")} testId="tool-crop">
        <Crop className="size-4" />
      </ToolButton>
      <ToolButton label="Healing" shortcut="Q" active={tool === "heal"} onClick={() => st.setTool("heal")} testId="tool-heal">
        <Bandage className="size-4" />
      </ToolButton>
      <ToolButton
        label="Masking"
        shortcut="M"
        active={tool === "brush" || tool === "linear" || tool === "radial" || tool === "maskBrush"}
        onClick={() => st.setTool(tool === "brush" ? "none" : "brush")}
        testId="tool-mask"
      >
        <SquareDashed className="size-4" />
      </ToolButton>
      <Sep />
      <ToolButton label="Undo" shortcut="Ctrl+Z" disabled={!st.history.canUndo} onClick={() => st.undo()} testId="undo">
        <Undo2 className="size-4" />
      </ToolButton>
      <ToolButton label="Redo" shortcut="Shift+Ctrl+Z" disabled={!st.history.canRedo} onClick={() => st.redo()} testId="redo">
        <Redo2 className="size-4" />
      </ToolButton>
      <ToolButton label="Copy all settings" shortcut="Ctrl+C" onClick={() => st.copySettings([...EDIT_GROUPS])}>
        <ClipboardCopy className="size-4" />
      </ToolButton>
      <ToolButton label="Paste settings" shortcut="Ctrl+V" disabled={!copied} onClick={() => st.pasteSettings()}>
        <ClipboardPaste className="size-4" />
      </ToolButton>
      <ToolButton
        label="Sync settings to selected photos"
        disabled={!photoId || selection.filter(i => i !== photoId).length === 0}
        onClick={() => ui.openSync(selection.filter(i => i !== photoId))}
      >
        <RefreshCw className="size-4" />
      </ToolButton>
      <ToolButton label="Reset all" onClick={() => st.resetGroup("all")} testId="reset-all">
        <Copy className="size-4 rotate-180" />
      </ToolButton>
      <div className="ml-auto flex items-center gap-1">
        <button
          className={cn("rounded px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground", dcs === "display-p3" && "text-primary")}
          onClick={() => st.set("displayColorSpace", dcs === "srgb" ? "display-p3" : "srgb")}
          title={p3 ? "Toggle display colour space" : "This display reports sRGB gamut; P3 output will be clipped by the screen"}
          data-testid="toggle-p3"
        >
          {dcs === "srgb" ? "sRGB" : "P3"}
        </button>
        <ToolButton label={ui.rightOpen ? "Hide right panel" : "Show right panel"} onClick={() => ui.set("rightOpen", !ui.rightOpen)} active={ui.rightOpen}>
          <PanelRight className="size-4" />
        </ToolButton>
      </div>
    </div>
  );
}

function Resizer({ side }: { side: "left" | "right" }) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const key = side === "left" ? "leftWidth" : "rightWidth";
  const down = (e: RPointerEvent) => {
    start.current = { x: e.clientX, w: useUi.getState()[key] };
    (e.target as Element).setPointerCapture(e.pointerId);
  };
  const move = (e: RPointerEvent) => {
    if (!start.current) return;
    const dx = e.clientX - start.current.x;
    const w = Math.max(200, Math.min(480, start.current.w + (side === "left" ? dx : -dx)));
    useUi.getState().set(key, w);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${side} panel`}
      className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-primary/40"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => (start.current = null)}
    />
  );
}

function RenderStatus() {
  const info = useDevelop(s => s.renderInfo);
  const loading = useDevelop(s => s.loading);
  if (loading) return null;
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/50 px-1.5 py-0.5 font-mono text-[10px] text-white/70">
      {info.width}×{info.height} · {info.ms.toFixed(1)} ms{info.fullLoaded ? " · full-res" : ""}
    </div>
  );
}

export default function DevelopPage() {
  const params = useParams<{ id: string }>();
  const id = params.id ?? "";
  const [, navigate] = useLocation();
  const loaded = useLibrary(s => s.loaded);
  const photo = useLibrary(s => s.byId.get(id));
  const leftOpen = useUi(s => s.leftOpen);
  const rightOpen = useUi(s => s.rightOpen);
  const filmstripOpen = useUi(s => s.filmstripOpen);
  const leftWidth = useUi(s => s.leftWidth);
  const rightWidth = useUi(s => s.rightWidth);
  const photoKnown = !!photo;

  useEffect(() => {
    if (!photoKnown) return;
    useLibrary.getState().setActive(id);
    void useDevelop.getState().open(id);
  }, [id, photoKnown]);
  useEffect(() => () => useDevelop.getState().close(), []);

  if (!loaded) {
    return (
      <div className="flex h-full gap-2 p-2">
        <Skeleton className="h-full w-60" />
        <Skeleton className="h-full flex-1" />
        <Skeleton className="h-full w-72" />
      </div>
    );
  }
  if (!photo) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <p className="text-sm text-muted-foreground">This photo is not in your library (it may have been removed).</p>
        <Button asChild size="sm" variant="secondary">
          <Link href="/">Back to library</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0" data-testid="develop-page">
      {leftOpen && (
        <>
          <aside className="flex min-h-0 shrink-0 flex-col overflow-y-auto border-r border-border bg-panel" style={{ width: leftWidth }} aria-label="Presets, snapshots and history">
            <PresetsPanel />
            <SnapshotsPanel />
            <HistoryPanel />
          </aside>
          <Resizer side="left" />
        </>
      )}
      <section className="flex min-w-0 flex-1 flex-col">
        <Toolbar />
        <div className="relative min-h-0 flex-1 bg-canvas">
          <DevelopCanvas photo={photo} />
          <RenderStatus />
        </div>
        {filmstripOpen && (
          <div className="shrink-0 border-t border-border bg-panel">
            <Filmstrip openOnClick onOpen={pid => pid !== id && navigate(`/develop/${pid}`)} />
          </div>
        )}
      </section>
      {rightOpen && (
        <>
          <Resizer side="right" />
          <aside className="flex min-h-0 shrink-0 flex-col overflow-y-auto border-l border-border bg-panel" style={{ width: rightWidth }} aria-label="Adjustments">
            <HistogramPanel />
            <AiAssistPanel />
            <BasicPanel />
            <ToneCurvePanel />
            <ColorMixerPanel />
            <ColorGradingPanel />
            <DetailPanel />
            <OpticsPanel />
            <GeometryPanel />
            <MasksPanel />
            <HealPanel />
            <InfoPanel />
          </aside>
        </>
      )}
    </div>
  );
}

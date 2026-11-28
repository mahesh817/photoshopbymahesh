/**
 * Local adjustments: create masks from brush / linear / radial / luminance /
 * colour range / AI (subject, sky, background, person) components, combine
 * them with add / subtract / intersect / invert, and dial local sliders.
 */
import { useState } from "react";
import { toast } from "sonner";
import {
  Brush,
  Circle,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Minus,
  Pipette,
  RectangleHorizontal,
  Sparkles,
  SunMedium,
  Trash2,
  FlipHorizontal2,
} from "lucide-react";
import {
  LOCAL_KEYS,
  LOCAL_RANGES,
  LocalAdjustSchema,
  cloneStack,
  type AiMaskKind,
  type MaskComponent,
} from "@shared/editSchema";
import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { db, uid } from "@/core/db/db";
import { useDevelop, type Tool } from "@/core/store/develop";
import { editorSession } from "@/core/engine/session";
import { refineMask } from "@/core/ai/ml";
import { insertComponent, type NewComponent } from "../overlays/maskOps";

const LOCAL_LABELS: Record<string, string> = {
  exposure: "Exposure",
  contrast: "Contrast",
  highlights: "Highlights",
  shadows: "Shadows",
  whites: "Whites",
  blacks: "Blacks",
  temp: "Temp",
  tint: "Tint",
  saturation: "Saturation",
  clarity: "Clarity",
  dehaze: "Dehaze",
  texture: "Texture",
  hue: "Hue",
  sharpness: "Sharpness",
};
const AI_KINDS: { kind: AiMaskKind; label: string }[] = [
  { kind: "subject", label: "Subject" },
  { kind: "sky", label: "Sky" },
  { kind: "background", label: "Background" },
  { kind: "person", label: "People" },
];
const TYPE_LABEL: Record<MaskComponent["type"], string> = {
  brush: "Brush",
  linear: "Linear",
  radial: "Radial",
  luminance: "Luminance",
  color: "Colour",
  ai: "AI",
};

export function MasksPanel() {
  const masks = useDevelop(s => s.stack.local);
  const activeId = useDevelop(s => s.activeMaskId);
  const tool = useDevelop(s => s.tool);
  const maskOp = useDevelop(s => s.maskOp);
  const overlay = useDevelop(s => s.showMaskOverlay);
  const brush = useDevelop(s => s.brush);
  const [busy, setBusy] = useState<string | null>(null);
  const st = useDevelop.getState;
  const active = masks.find(m => m.id === activeId) ?? null;

  const pickTool = (t: Tool) => {
    st().setTool(t);
  };

  const addStatic = (comp: NewComponent, label: string) => {
    let ids: [string, string] = ["", ""];
    st().update(s => {
      ids = insertComponent(s, comp, label);
    });
    st().commit(`Add ${label.toLowerCase()} mask`);
    st().setActiveMask(ids[0]);
  };

  const addAi = async (kind: AiMaskKind, label: string) => {
    const photo = editorSession.photo;
    if (!photo) return;
    setBusy(kind);
    try {
      const m = await editorSession.refreshAiMask(kind);
      addStatic({ type: "ai", invert: false, kind, feather: 10 }, `${label} (AI)`);
      if (m && m.method !== "ml")
        toast.message(
          `${label} mask: on-device model unavailable, used heuristic fallback. Refine with brush if needed.`
        );
    } catch (e) {
      console.warn(e);
      toast.error(`Could not compute ${label.toLowerCase()} mask`);
    } finally {
      setBusy(null);
    }
  };

  const refineAi = async (kind: AiMaskKind, mode: "refine" | "recompute") => {
    const photo = editorSession.photo;
    if (!photo) return;
    setBusy(kind);
    try {
      if (mode === "recompute") {
        await editorSession.refreshAiMask(kind, { force: true });
      } else {
        const key = `${photo.hash}:${kind}`;
        const cached = await db.masks.get(key);
        if (cached) {
          const alpha = refineMask(cached.alpha, cached.width, cached.height, 2, 2.2);
          await db.masks.put({ ...cached, alpha, at: Date.now() });
          editorSession.renderer?.setAiMask(kind, alpha, cached.width, cached.height);
          editorSession.requestRender();
        }
      }
      toast.success(mode === "refine" ? "Edges refined" : "Mask recomputed");
    } finally {
      setBusy(null);
    }
  };

  const updateMask = (fn: (m: NonNullable<typeof active>) => void, label?: string) => {
    if (!activeId) return;
    st().update(s => {
      const m = s.local.find(x => x.id === activeId);
      if (m) fn(m);
    });
    if (label) st().commit(label);
  };

  const updateComp = (cid: string, fn: (c: MaskComponent) => void, label?: string) => {
    updateMask(m => {
      const c = m.components.find(x => x.id === cid);
      if (c) fn(c);
    }, label);
  };

  const ToolBtn = ({ t, icon, label }: { t: Tool; icon: React.ReactNode; label: string }) => (
    <button
      className={cn(
        "flex flex-1 flex-col items-center gap-0.5 rounded px-1 py-1.5 text-[10px] hover:bg-accent",
        tool === t && "bg-primary/15 text-primary"
      )}
      onClick={() => pickTool(t)}
      aria-pressed={tool === t}
      title={label}
      data-testid={`mask-tool-${t}`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <PanelSection
      id="masks"
      title="Masks"
      edited={masks.length > 0}
      onReset={() => st().apply({ ...cloneStack(st().stack), local: [] }, "Remove all masks")}
    >
      <div className="flex gap-0.5">
        <ToolBtn t="brush" icon={<Brush className="size-3.5" />} label="Brush" />
        <ToolBtn t="linear" icon={<RectangleHorizontal className="size-3.5" />} label="Linear" />
        <ToolBtn t="radial" icon={<Circle className="size-3.5" />} label="Radial" />
        <button
          className="flex flex-1 flex-col items-center gap-0.5 rounded px-1 py-1.5 text-[10px] hover:bg-accent"
          onClick={() =>
            addStatic(
              { type: "luminance", invert: false, min: 0.6, max: 1, feather: 0.1 },
              "Luminance range"
            )
          }
          title="Luminance range"
        >
          <SunMedium className="size-3.5" />
          Lum
        </button>
        <button
          className={cn(
            "flex flex-1 flex-col items-center gap-0.5 rounded px-1 py-1.5 text-[10px] hover:bg-accent",
            tool === "colorSample" && "bg-primary/15 text-primary"
          )}
          onClick={() => {
            if (!active || useDevelop.getState().maskOp === "new")
              addStatic(
                { type: "color", invert: false, samples: [], tolerance: 30 },
                "Colour range"
              );
            pickTool("colorSample");
          }}
          title="Colour range — click the image to sample"
        >
          <Pipette className="size-3.5" />
          Colour
        </button>
      </div>
      <div className="mt-1.5 grid grid-cols-4 gap-0.5">
        {AI_KINDS.map(k => (
          <button
            key={k.kind}
            className="flex items-center justify-center gap-1 rounded border border-border/70 py-1 text-[10px] hover:border-primary hover:text-primary disabled:opacity-50"
            onClick={() => void addAi(k.kind, k.label)}
            disabled={busy !== null}
            data-testid={`ai-mask-${k.kind}`}
            title={`Select ${k.label.toLowerCase()} with AI`}
          >
            {busy === k.kind ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Sparkles className="size-3 text-primary" />
            )}
            {k.label}
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1 text-[10px]">
        <span className="text-muted-foreground">Draw into</span>
        {(["new", "add", "subtract", "intersect"] as const).map(op => (
          <button
            key={op}
            className={cn(
              "rounded px-1.5 py-0.5 capitalize",
              maskOp === op
                ? "bg-primary text-primary-foreground"
                : "bg-secondary text-muted-foreground hover:text-foreground"
            )}
            onClick={() => st().set("maskOp", op)}
            disabled={op !== "new" && !active}
          >
            {op === "new" ? "New mask" : op}
          </button>
        ))}
      </div>

      {masks.length > 0 && (
        <ul className="mt-2 space-y-0.5" aria-label="Masks">
          {masks.map(m => (
            <li
              key={m.id}
              className={cn(
                "group flex h-7 cursor-pointer items-center gap-1 rounded px-1.5 text-[11px]",
                m.id === activeId ? "bg-accent" : "hover:bg-accent/60"
              )}
              onClick={() => st().setActiveMask(m.id === activeId ? null : m.id)}
            >
              <button
                className="text-muted-foreground hover:text-foreground"
                onClick={e => {
                  e.stopPropagation();
                  st().update(s => {
                    const x = s.local.find(y => y.id === m.id);
                    if (x) x.enabled = !x.enabled;
                  });
                  st().commit(m.enabled ? "Hide mask" : "Show mask");
                }}
                aria-label={m.enabled ? "Disable mask" : "Enable mask"}
              >
                {m.enabled ? <Eye className="size-3" /> : <EyeOff className="size-3" />}
              </button>
              <span
                className="flex-1 truncate"
                onDoubleClick={e => {
                  e.stopPropagation();
                  const name = window.prompt("Mask name", m.name);
                  if (name) {
                    st().update(s => {
                      const x = s.local.find(y => y.id === m.id);
                      if (x) x.name = name.slice(0, 64);
                    });
                    st().commit("Rename mask");
                  }
                }}
              >
                {m.name}
              </span>
              <span className="text-[9px] text-muted-foreground">
                {m.components.map(c => TYPE_LABEL[c.type]).join("+")}
              </span>
              <button
                className="opacity-0 group-hover:opacity-100"
                onClick={e => {
                  e.stopPropagation();
                  const copy = { ...structuredClone(m), id: uid("m_"), name: `${m.name} copy` };
                  copy.components = copy.components.map(c => ({ ...c, id: uid("c_") }));
                  st().update(s => {
                    s.local.push(copy);
                  });
                  st().commit("Duplicate mask");
                }}
                aria-label="Duplicate mask"
              >
                <Copy className="size-3" />
              </button>
              <button
                className="opacity-0 group-hover:opacity-100"
                onClick={e => {
                  e.stopPropagation();
                  st().update(s => {
                    s.local = s.local.filter(x => x.id !== m.id);
                  });
                  st().commit("Delete mask");
                  if (activeId === m.id) st().setActiveMask(null);
                }}
                aria-label="Delete mask"
              >
                <Trash2 className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {masks.length === 0 && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          No masks yet. Pick a tool above, or let AI select the subject or sky.
        </p>
      )}

      {(tool === "brush" || tool === "maskBrush") && (
        <div className="mt-2 rounded border border-border/60 p-2">
          <div className="mb-1 text-[10px] uppercase tracking-wider text-muted-foreground">
            Brush
          </div>
          <ParamSlider
            label="Size"
            value={Math.round(brush.size * 1000) / 10}
            min={0.2}
            max={50}
            def={6}
            step={0.1}
            onChange={v => st().set("brush", { ...brush, size: v / 100 })}
            onCommit={() => undefined}
            format={v => `${v.toFixed(1)}%`}
            centered={false}
          />
          <ParamSlider
            label="Feather"
            value={brush.feather}
            min={0}
            max={100}
            def={60}
            onChange={v => st().set("brush", { ...brush, feather: v })}
            onCommit={() => undefined}
            centered={false}
          />
          <ParamSlider
            label="Flow"
            value={brush.flow}
            min={1}
            max={100}
            def={80}
            onChange={v => st().set("brush", { ...brush, flow: v })}
            onCommit={() => undefined}
            centered={false}
          />
          <div className="mt-1 flex items-center justify-between text-[11px]">
            <label className="flex items-center gap-1.5">
              <Switch
                checked={brush.erase}
                onCheckedChange={v => st().set("brush", { ...brush, erase: v })}
              />{" "}
              Erase (Alt)
            </label>
            <label className="flex items-center gap-1.5">
              <Switch
                checked={brush.autoMask}
                onCheckedChange={v => st().set("brush", { ...brush, autoMask: v })}
              />{" "}
              Auto mask
            </label>
          </div>
          <p className="mt-1 text-[10px] text-muted-foreground">
            [ ] size · Shift+[ ] feather · Alt+wheel size
          </p>
        </div>
      )}

      {active && (
        <div className="mt-2 space-y-2" data-testid="active-mask">
          <div className="flex items-center justify-between text-[11px]">
            <label className="flex items-center gap-1.5">
              <Switch checked={overlay} onCheckedChange={v => st().set("showMaskOverlay", v)} />{" "}
              Overlay (O)
            </label>
            <button
              className={cn(
                "flex items-center gap-1 rounded px-1.5 py-0.5",
                active.invert ? "bg-primary/20 text-primary" : "bg-secondary"
              )}
              onClick={() => updateMask(m => void (m.invert = !m.invert), "Invert mask")}
            >
              <FlipHorizontal2 className="size-3" /> Invert
            </button>
          </div>
          <ul className="space-y-1">
            {active.components.map((c, i) => (
              <li key={c.id} className="rounded border border-border/60 p-1.5">
                <div className="flex items-center gap-1 text-[11px]">
                  <span className="font-medium">
                    {TYPE_LABEL[c.type]}
                    {c.type === "ai" ? ` · ${c.kind}` : ""}
                  </span>
                  {i > 0 && (
                    <select
                      className="ml-auto h-5 rounded bg-secondary px-1 text-[10px]"
                      value={c.op}
                      onChange={e =>
                        updateComp(
                          c.id,
                          x => void (x.op = e.target.value as MaskComponent["op"]),
                          "Mask combine mode"
                        )
                      }
                      aria-label="Combine mode"
                    >
                      <option value="add">Add</option>
                      <option value="subtract">Subtract</option>
                      <option value="intersect">Intersect</option>
                    </select>
                  )}
                  <button
                    className={cn(
                      "rounded px-1 text-[10px]",
                      i === 0 && "ml-auto",
                      c.invert ? "bg-primary/20 text-primary" : "bg-secondary"
                    )}
                    onClick={() =>
                      updateComp(c.id, x => void (x.invert = !x.invert), "Invert component")
                    }
                  >
                    Inv
                  </button>
                  <button
                    onClick={() => {
                      updateMask(
                        m => void (m.components = m.components.filter(x => x.id !== c.id)),
                        "Remove mask component"
                      );
                    }}
                    aria-label="Remove component"
                  >
                    <Minus className="size-3" />
                  </button>
                </div>
                {c.type === "radial" && (
                  <ParamSlider
                    label="Feather"
                    value={c.feather}
                    min={0}
                    max={100}
                    def={50}
                    onChange={v =>
                      updateComp(c.id, x => x.type === "radial" && void (x.feather = v))
                    }
                    onCommit={() => st().commit("Radial feather")}
                    centered={false}
                  />
                )}
                {c.type === "luminance" && (
                  <>
                    <ParamSlider
                      label="Range min"
                      value={Math.round(c.min * 100)}
                      min={0}
                      max={100}
                      def={60}
                      onChange={v =>
                        updateComp(
                          c.id,
                          x => x.type === "luminance" && void (x.min = Math.min(v / 100, x.max))
                        )
                      }
                      onCommit={() => st().commit("Luminance range")}
                      centered={false}
                    />
                    <ParamSlider
                      label="Range max"
                      value={Math.round(c.max * 100)}
                      min={0}
                      max={100}
                      def={100}
                      onChange={v =>
                        updateComp(
                          c.id,
                          x => x.type === "luminance" && void (x.max = Math.max(v / 100, x.min))
                        )
                      }
                      onCommit={() => st().commit("Luminance range")}
                      centered={false}
                    />
                    <ParamSlider
                      label="Smoothness"
                      value={Math.round(c.feather * 100)}
                      min={0}
                      max={100}
                      def={10}
                      onChange={v =>
                        updateComp(c.id, x => x.type === "luminance" && void (x.feather = v / 100))
                      }
                      onCommit={() => st().commit("Luminance smoothness")}
                      centered={false}
                    />
                  </>
                )}
                {c.type === "color" && (
                  <>
                    <div className="mt-1 flex items-center gap-1">
                      {c.samples.map((s, j) => (
                        <span
                          key={j}
                          className="size-4 rounded border border-border"
                          style={{
                            background: `rgb(${s.map(v => Math.round(Math.pow(Math.max(0, v), 1 / 2.2) * 255)).join(",")})`,
                          }}
                        />
                      ))}
                      <button
                        className={cn(
                          "ml-auto flex items-center gap-1 rounded px-1.5 text-[10px]",
                          tool === "colorSample"
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary"
                        )}
                        onClick={() => pickTool("colorSample")}
                      >
                        <Pipette className="size-3" /> Sample
                      </button>
                    </div>
                    <ParamSlider
                      label="Tolerance"
                      value={c.tolerance}
                      min={1}
                      max={100}
                      def={30}
                      onChange={v =>
                        updateComp(c.id, x => x.type === "color" && void (x.tolerance = v))
                      }
                      onCommit={() => st().commit("Colour tolerance")}
                      centered={false}
                    />
                  </>
                )}
                {c.type === "ai" && (
                  <>
                    <ParamSlider
                      label="Feather"
                      value={c.feather}
                      min={0}
                      max={100}
                      def={10}
                      onChange={v => updateComp(c.id, x => x.type === "ai" && void (x.feather = v))}
                      onCommit={() => st().commit("AI mask feather")}
                      centered={false}
                    />
                    <div className="mt-1 flex gap-1">
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-6 flex-1 text-[10px]"
                        disabled={busy !== null}
                        onClick={() => void refineAi(c.kind, "refine")}
                      >
                        Refine edges
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-6 flex-1 text-[10px]"
                        disabled={busy !== null}
                        onClick={() => void refineAi(c.kind, "recompute")}
                      >
                        Recompute
                      </Button>
                    </div>
                  </>
                )}
                {c.type === "brush" && (
                  <div className="text-[10px] text-muted-foreground">
                    {c.strokes.length} strokes
                  </div>
                )}
              </li>
            ))}
          </ul>
          <ParamSlider
            label="Amount"
            value={active.amount}
            min={0}
            max={100}
            def={100}
            onChange={v => updateMask(m => void (m.amount = v))}
            onCommit={() => st().commit("Mask amount")}
            centered={false}
          />
          <div className="border-t border-border/60 pt-1">
            {LOCAL_KEYS.map(k => {
              const r = LOCAL_RANGES[k];
              return (
                <ParamSlider
                  key={k}
                  label={LOCAL_LABELS[k] ?? k}
                  value={active.adjust[k]}
                  min={r.min}
                  max={r.max}
                  def={r.def}
                  step={r.step}
                  onChange={v => updateMask(m => void (m.adjust[k] = v))}
                  onCommit={() => st().commit(`Mask ${LOCAL_LABELS[k] ?? k}`)}
                />
              );
            })}
            <button
              className="mt-1 text-[10px] text-muted-foreground hover:text-foreground"
              onClick={() =>
                updateMask(m => void (m.adjust = LocalAdjustSchema.parse({})), "Reset mask sliders")
              }
            >
              Reset sliders
            </button>
          </div>
        </div>
      )}
    </PanelSection>
  );
}

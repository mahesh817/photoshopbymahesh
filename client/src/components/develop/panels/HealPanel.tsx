/** Healing / clone spot settings and spot list. */
import { Bandage, RefreshCw, Trash2 } from "lucide-react";
import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { cn } from "@/lib/utils";
import { useDevelop } from "@/core/store/develop";
import { suggestFor } from "../overlays/HealLayer";

export function HealPanel() {
  const tool = useDevelop(s => s.tool);
  const spots = useDevelop(s => s.stack.heal);
  const selected = useDevelop(s => s.healSelected);
  const hs = useDevelop(s => s.healSettings);
  const st = useDevelop.getState;
  const sel = spots.find(h => h.id === selected) ?? null;

  const setSetting = (patch: Partial<typeof hs>) => st().set("healSettings", { ...hs, ...patch });
  const editSel = (fn: (h: NonNullable<typeof sel>) => void) => {
    if (!sel) return;
    st().update(s => {
      const h = s.heal.find(x => x.id === sel.id);
      if (h) fn(h);
    });
  };

  return (
    <PanelSection
      id="heal"
      title="Healing"
      edited={spots.length > 0}
      onReset={() => st().apply({ ...st().stack, heal: [] }, "Remove all heal spots")}
    >
      <button
        className={cn(
          "flex w-full items-center justify-center gap-1.5 rounded border border-border py-1.5 text-[11px] hover:border-primary",
          tool === "heal" && "border-primary bg-primary/10 text-primary"
        )}
        onClick={() => st().setTool("heal")}
        aria-pressed={tool === "heal"}
        data-testid="tool-heal"
      >
        <Bandage className="size-3.5" />{" "}
        {tool === "heal" ? "Click spots on the image" : "Spot removal (Q)"}
      </button>
      <div className="mt-2 flex gap-1 text-[11px]">
        {(["heal", "clone"] as const).map(m => (
          <button
            key={m}
            className={cn(
              "flex-1 rounded py-0.5 capitalize",
              hs.mode === m ? "bg-primary text-primary-foreground" : "bg-secondary"
            )}
            onClick={() => {
              setSetting({ mode: m });
              if (sel) {
                editSel(h => void (h.mode = m));
                st().commit("Heal mode");
              }
            }}
          >
            {m}
          </button>
        ))}
      </div>
      <ParamSlider
        label="Size"
        value={Math.round((sel?.radius ?? hs.size) * 1000) / 10}
        min={0.2}
        max={20}
        def={2.5}
        step={0.1}
        format={v => `${v.toFixed(1)}%`}
        centered={false}
        onChange={v => {
          setSetting({ size: v / 100 });
          editSel(h => void (h.radius = v / 100));
        }}
        onCommit={() => sel && st().commit("Heal size")}
      />
      <ParamSlider
        label="Feather"
        value={sel?.feather ?? hs.feather}
        min={0}
        max={100}
        def={50}
        centered={false}
        onChange={v => {
          setSetting({ feather: v });
          editSel(h => void (h.feather = v));
        }}
        onCommit={() => sel && st().commit("Heal feather")}
      />
      <ParamSlider
        label="Opacity"
        value={sel?.opacity ?? hs.opacity}
        min={0}
        max={100}
        def={100}
        centered={false}
        onChange={v => {
          setSetting({ opacity: v });
          editSel(h => void (h.opacity = v));
        }}
        onCommit={() => sel && st().commit("Heal opacity")}
      />
      {spots.length > 0 && (
        <div className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
          <span className="flex-1">
            {spots.length} spot{spots.length === 1 ? "" : "s"}
            {sel ? " · 1 selected" : ""}
          </span>
          {sel && (
            <>
              <button
                className="rounded p-1 hover:bg-accent hover:text-foreground"
                title="Suggest a new source"
                aria-label="Suggest a new source"
                onClick={() => {
                  const [sx, sy] = suggestFor(
                    sel.x,
                    sel.y,
                    sel.radius * 1.3 + Math.random() * sel.radius * 0.4
                  );
                  editSel(h => {
                    h.sx = sx;
                    h.sy = sy;
                  });
                  st().commit("New heal source");
                }}
              >
                <RefreshCw className="size-3" />
              </button>
              <button
                className="rounded p-1 hover:bg-accent hover:text-foreground"
                aria-label="Delete spot"
                onClick={() => {
                  st().update(s => void (s.heal = s.heal.filter(h => h.id !== sel.id)));
                  st().commit("Remove heal spot");
                  st().set("healSelected", null);
                }}
              >
                <Trash2 className="size-3" />
              </button>
            </>
          )}
        </div>
      )}
      <p className="mt-1 text-[10px] text-muted-foreground">
        Sources are auto-suggested from matching surroundings; drag the dashed circle to pick
        another.
      </p>
    </PanelSection>
  );
}

import { useEffect, useState } from "react";
import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { useDevelop } from "@/core/store/develop";
import { HSL_CHANNELS, isDefaultGroup, type HslChannel } from "@shared/editSchema";
import { activeButtonClass, buttonClass, SliderGroup, Tabs } from "./widgets/PanelWidgets";

type HslProperty = "hue" | "sat" | "lum";
type MixerTab = "Hue" | "Saturation" | "Luminance" | "All";
const properties: readonly HslProperty[] = ["hue", "sat", "lum"];
const labels: Record<HslProperty, string> = { hue: "Hue", sat: "Saturation", lum: "Luminance" };
const tracks: Record<HslProperty, string> = {
  hue: "linear-gradient(90deg,#ef4444,#f59e0b,#eab308,#22c55e,#06b6d4,#3b82f6,#a855f7,#ef4444)",
  sat: "linear-gradient(90deg,#3b3f46,#ec4899)",
  lum: "linear-gradient(90deg,#08090a,#aeb4bd)",
};

function HslSlider({
  channel,
  index,
  property,
}: {
  channel: HslChannel;
  index: number;
  property: HslProperty;
}) {
  const value = useDevelop(s => s.stack.hsl[property][index]);
  const update = useDevelop(s => s.update);
  const commit = useDevelop(s => s.commit);
  return (
    <ParamSlider
      label={channel[0].toUpperCase() + channel.slice(1)}
      value={value}
      min={-100}
      max={100}
      def={0}
      step={1}
      track={tracks[property]}
      onChange={v =>
        update(s => {
          s.hsl[property][index] = v;
        })
      }
      onCommit={() => commit(`HSL ${labels[property]} ${channel}`)}
    />
  );
}

function useTatMode(): [HslProperty, (mode: HslProperty) => void] {
  const [mode, setMode] = useState<HslProperty>(() => {
    try {
      const stored = localStorage.getItem("luma.tatMode");
      return stored === "hue" || stored === "sat" || stored === "lum" ? stored : "sat";
    } catch {
      return "sat";
    }
  });
  const setAndBroadcast = (next: HslProperty) => {
    setMode(next);
    try {
      localStorage.setItem("luma.tatMode", next);
    } catch {
      /* storage can be unavailable in private contexts */
    }
    window.dispatchEvent(new CustomEvent("luma:tatmode", { detail: next }));
  };
  useEffect(() => {
    try {
      window.dispatchEvent(new CustomEvent("luma:tatmode", { detail: mode }));
    } catch {
      /* browser-only event */
    }
  }, [mode]);
  return [mode, setAndBroadcast];
}

export function ColorMixerPanel() {
  const stack = useDevelop(s => s.stack);
  const tool = useDevelop(s => s.tool);
  const setTool = useDevelop(s => s.setTool);
  const resetGroup = useDevelop(s => s.resetGroup);
  const [tab, setTab] = useState<MixerTab>("Saturation");
  const [tatMode, setTatMode] = useTatMode();
  const activeProperties =
    tab === "Hue"
      ? ["hue"]
      : tab === "Saturation"
        ? ["sat"]
        : tab === "Luminance"
          ? ["lum"]
          : properties;
  return (
    <PanelSection
      id="color-mixer"
      title="Color Mixer"
      edited={!isDefaultGroup(stack, "hsl")}
      onReset={() => resetGroup("hsl")}
      actions={
        <button
          type="button"
          className={tool === "tat" ? activeButtonClass : buttonClass}
          onClick={() => setTool("tat")}
          title="Drag on the image to adjust a selected HSL property"
        >
          Target
        </button>
      }
    >
      <div className="space-y-2">
        <Tabs
          items={["Hue", "Saturation", "Luminance", "All"]}
          value={tab}
          onChange={value => setTab(value as MixerTab)}
        />
        {tool === "tat" && (
          <div className="flex items-center gap-2 rounded-sm border border-primary/30 bg-primary/5 p-1">
            <span className="flex-1 text-[10px] text-primary">Targeted adjustment</span>
            <select
              className="h-5 rounded-sm border border-border bg-panel-2 px-1 text-[10px]"
              value={tatMode}
              onChange={e => setTatMode(e.target.value as HslProperty)}
              aria-label="Targeted adjustment property"
            >
              <option value="hue">Hue</option>
              <option value="sat">Saturation</option>
              <option value="lum">Luminance</option>
            </select>
          </div>
        )}
        <SliderGroup>
          {HSL_CHANNELS.flatMap((channel, index) =>
            activeProperties.map(property => (
              <HslSlider
                key={`${channel}-${property}`}
                channel={channel}
                index={index}
                property={property as HslProperty}
              />
            ))
          )}
        </SliderGroup>
      </div>
    </PanelSection>
  );
}

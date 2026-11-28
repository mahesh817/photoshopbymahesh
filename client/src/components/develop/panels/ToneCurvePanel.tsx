import { useState } from "react";
import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { useDevelop } from "@/core/store/develop";
import { IDENTITY_CURVE, isDefaultGroup, normalizeCurve } from "@shared/editSchema";
import { CurveEditor, SliderGroup, Tabs } from "./widgets/PanelWidgets";

const PARAM_RANGES = {
  highlights: { min: -100, max: 100, def: 0, step: 1 },
  lights: { min: -100, max: 100, def: 0, step: 1 },
  darks: { min: -100, max: 100, def: 0, step: 1 },
  shadows: { min: -100, max: 100, def: 0, step: 1 },
  split1: { min: 10, max: 40, def: 25, step: 1 },
  split2: { min: 40, max: 60, def: 50, step: 1 },
  split3: { min: 60, max: 90, def: 75, step: 1 },
} as const;
type ParamKey = keyof typeof PARAM_RANGES;
type Channel = "rgb" | "r" | "g" | "b";

function ParametricSlider({ field, label }: { field: ParamKey; label: string }) {
  const value = useDevelop(s => s.stack.toneCurve.parametric[field]);
  const update = useDevelop(s => s.update);
  const commit = useDevelop(s => s.commit);
  const range = PARAM_RANGES[field];
  return (
    <ParamSlider
      label={label}
      value={value}
      min={range.min}
      max={range.max}
      def={range.def}
      step={range.step}
      onChange={v =>
        update(s => {
          s.toneCurve.parametric[field] = v;
        })
      }
      onCommit={() => commit(`Tone curve ${label}`)}
    />
  );
}

export function ToneCurvePanel() {
  const stack = useDevelop(s => s.stack);
  const histogram = useDevelop(s => s.histogram);
  const update = useDevelop(s => s.update);
  const commit = useDevelop(s => s.commit);
  const resetGroup = useDevelop(s => s.resetGroup);
  const [channel, setChannel] = useToneChannel();
  const points = stack.toneCurve[channel];
  const setPoints = (next: typeof points) =>
    update(s => {
      s.toneCurve[channel] = normalizeCurve(next);
    });
  const commitPoints = (next: typeof points) => {
    update(s => {
      s.toneCurve[channel] = normalizeCurve(next);
    });
    commit("Tone curve");
  };
  return (
    <PanelSection
      id="tone-curve"
      title="Tone Curve"
      edited={!isDefaultGroup(stack, "toneCurve")}
      onReset={() => resetGroup("toneCurve")}
    >
      <div className="space-y-2">
        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Parametric</div>
        <SliderGroup>
          <ParametricSlider field="highlights" label="Highlights" />
          <ParametricSlider field="lights" label="Lights" />
          <ParametricSlider field="darks" label="Darks" />
          <ParametricSlider field="shadows" label="Shadows" />
          <ParametricSlider field="split1" label="Lights point" />
          <ParametricSlider field="split2" label="Midpoint" />
          <ParametricSlider field="split3" label="Shadows point" />
        </SliderGroup>
        <Tabs
          items={["rgb", "r", "g", "b"]}
          value={channel}
          onChange={value => setChannel(value as Channel)}
        />
        <CurveEditor
          channel={channel}
          points={points}
          histogram={histogram}
          onChange={setPoints}
          onCommit={commitPoints}
        />
        <button
          type="button"
          className="mx-auto block text-[10px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={() => {
            setPoints(IDENTITY_CURVE);
            commit("Tone curve reset");
          }}
        >
          Reset curve
        </button>
      </div>
    </PanelSection>
  );
}

function useToneChannel(): [Channel, (channel: Channel) => void] {
  return useState<Channel>("rgb");
}

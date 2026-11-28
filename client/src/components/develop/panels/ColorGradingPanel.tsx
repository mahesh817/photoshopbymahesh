import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { useDevelop } from "@/core/store/develop";
import { isDefaultGroup, type ColorGrading } from "@shared/editSchema";
import { ColorWheel, SliderGroup } from "./widgets/PanelWidgets";

type WheelName = "shadows" | "midtones" | "highlights" | "global";
const wheelNames: readonly WheelName[] = ["shadows", "midtones", "highlights", "global"];
const wheelLabels: Record<WheelName, string> = {
  shadows: "Shadows",
  midtones: "Midtones",
  highlights: "Highlights",
  global: "Global",
};

function WheelControl({ name }: { name: WheelName }) {
  const wheel = useDevelop(s => s.stack.colorGrading[name]);
  const update = useDevelop(s => s.update);
  const commit = useDevelop(s => s.commit);
  const reset = () => {
    update(s => {
      s.colorGrading[name].hue = 0;
      s.colorGrading[name].sat = 0;
      s.colorGrading[name].lum = 0;
    });
    commit(`Reset ${wheelLabels[name]}`);
  };
  return (
    <div className="rounded-sm border border-border/70 p-2">
      <div className="mb-1 text-center text-[10px] uppercase tracking-wide text-muted-foreground">
        {wheelLabels[name]}
      </div>
      <ColorWheel
        hue={wheel.hue}
        sat={wheel.sat}
        onChange={(hue, sat) =>
          update(s => {
            s.colorGrading[name].hue = hue;
            s.colorGrading[name].sat = sat;
          })
        }
        onCommit={(hue, sat) => {
          update(s => {
            s.colorGrading[name].hue = hue;
            s.colorGrading[name].sat = sat;
          });
          commit(`Color grading ${wheelLabels[name]}`);
        }}
        onReset={reset}
      />
      <div className="mt-1">
        <ParamSlider
          label="Luminance"
          value={wheel.lum}
          min={-100}
          max={100}
          def={0}
          step={1}
          onChange={v =>
            update(s => {
              s.colorGrading[name].lum = v;
            })
          }
          onCommit={() => commit(`Color grading ${wheelLabels[name]} luminance`)}
        />
      </div>
    </div>
  );
}

export function ColorGradingPanel() {
  const stack = useDevelop(s => s.stack);
  const update = useDevelop(s => s.update);
  const commit = useDevelop(s => s.commit);
  const resetGroup = useDevelop(s => s.resetGroup);
  const blending = stack.colorGrading.blending;
  const balance = stack.colorGrading.balance;
  return (
    <PanelSection
      id="color-grading"
      title="Color Grading"
      edited={!isDefaultGroup(stack, "colorGrading")}
      onReset={() => resetGroup("colorGrading")}
    >
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          {wheelNames.map(name => (
            <WheelControl key={name} name={name} />
          ))}
        </div>
        <SliderGroup>
          <ParamSlider
            label="Blending"
            value={blending}
            min={0}
            max={100}
            def={50}
            step={1}
            onChange={v =>
              update(s => {
                s.colorGrading.blending = v;
              })
            }
            onCommit={() => commit("Color grading blending")}
          />
          <ParamSlider
            label="Balance"
            value={balance}
            min={-100}
            max={100}
            def={0}
            step={1}
            onChange={v =>
              update(s => {
                s.colorGrading.balance = v;
              })
            }
            onCommit={() => commit("Color grading balance")}
          />
        </SliderGroup>
      </div>
    </PanelSection>
  );
}

export type ColorGradingShape = ColorGrading;

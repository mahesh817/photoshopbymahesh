import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { useDevelop } from "@/core/store/develop";
import { isDefaultGroup } from "@shared/editSchema";
import { SliderGroup } from "./widgets/PanelWidgets";

export function DetailPanel() {
  const stack = useDevelop(s => s.stack);
  const update = useDevelop(s => s.update);
  const commit = useDevelop(s => s.commit);
  const resetGroup = useDevelop(s => s.resetGroup);
  const sharpen = stack.detail.sharpen;
  const nr = stack.detail.nr;
  return (
    <PanelSection
      id="detail"
      title="Detail"
      edited={!isDefaultGroup(stack, "detail")}
      onReset={() => resetGroup("detail")}
    >
      <div className="space-y-3">
        <div>
          <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
            Sharpening
          </div>
          <SliderGroup>
            <ParamSlider
              label="Amount"
              value={sharpen.amount}
              min={0}
              max={150}
              def={0}
              step={1}
              onChange={v =>
                update(s => {
                  s.detail.sharpen.amount = v;
                })
              }
              onCommit={() => commit("Sharpening amount")}
            />
            <ParamSlider
              label="Radius"
              value={sharpen.radius}
              min={0.5}
              max={3}
              def={1}
              step={0.1}
              onChange={v =>
                update(s => {
                  s.detail.sharpen.radius = v;
                })
              }
              onCommit={() => commit("Sharpening radius")}
            />
            <ParamSlider
              label="Detail"
              value={sharpen.detail}
              min={0}
              max={100}
              def={25}
              step={1}
              onChange={v =>
                update(s => {
                  s.detail.sharpen.detail = v;
                })
              }
              onCommit={() => commit("Sharpening detail")}
            />
            <ParamSlider
              label="Masking"
              value={sharpen.masking}
              min={0}
              max={100}
              def={0}
              step={1}
              format={v => `${Math.round(v)}%`}
              onChange={v =>
                update(s => {
                  s.detail.sharpen.masking = v;
                })
              }
              onCommit={() => commit("Sharpening masking")}
            />
          </SliderGroup>
          <div className="mt-1 text-[10px] text-muted-foreground">
            Alt while adjusting masking previews edge protection.
          </div>
        </div>
        <div>
          <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
            Noise reduction
          </div>
          <SliderGroup>
            <ParamSlider
              label="Luminance"
              value={nr.luma}
              min={0}
              max={100}
              def={0}
              step={1}
              onChange={v =>
                update(s => {
                  s.detail.nr.luma = v;
                })
              }
              onCommit={() => commit("Noise reduction luminance")}
            />
            <ParamSlider
              label="Color"
              value={nr.chroma}
              min={0}
              max={100}
              def={0}
              step={1}
              onChange={v =>
                update(s => {
                  s.detail.nr.chroma = v;
                })
              }
              onCommit={() => commit("Noise reduction color")}
            />
            <ParamSlider
              label="Detail"
              value={nr.detail}
              min={0}
              max={100}
              def={50}
              step={1}
              onChange={v =>
                update(s => {
                  s.detail.nr.detail = v;
                })
              }
              onCommit={() => commit("Noise reduction detail")}
            />
          </SliderGroup>
        </div>
      </div>
    </PanelSection>
  );
}

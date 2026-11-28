import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { useDevelop } from "@/core/store/develop";
import { isDefaultGroup } from "@shared/editSchema";
import { SliderGroup } from "./widgets/PanelWidgets";

export function OpticsPanel() {
  const stack = useDevelop(s => s.stack);
  const update = useDevelop(s => s.update);
  const commit = useDevelop(s => s.commit);
  const resetGroup = useDevelop(s => s.resetGroup);
  const vignette = stack.optics.vignette;
  const grain = stack.optics.grain;
  const ca = stack.optics.chromaticAberration;
  return (
    <PanelSection
      id="optics"
      title="Optics & Effects"
      edited={!isDefaultGroup(stack, "optics")}
      onReset={() => resetGroup("optics")}
    >
      <div className="space-y-3">
        <div>
          <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
            Vignette
          </div>
          <SliderGroup>
            <ParamSlider
              label="Amount"
              value={vignette.amount}
              min={-100}
              max={100}
              def={0}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.vignette.amount = v;
                })
              }
              onCommit={() => commit("Vignette amount")}
            />
            <ParamSlider
              label="Midpoint"
              value={vignette.midpoint}
              min={0}
              max={100}
              def={50}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.vignette.midpoint = v;
                })
              }
              onCommit={() => commit("Vignette midpoint")}
            />
            <ParamSlider
              label="Roundness"
              value={vignette.roundness}
              min={-100}
              max={100}
              def={0}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.vignette.roundness = v;
                })
              }
              onCommit={() => commit("Vignette roundness")}
            />
            <ParamSlider
              label="Feather"
              value={vignette.feather}
              min={0}
              max={100}
              def={50}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.vignette.feather = v;
                })
              }
              onCommit={() => commit("Vignette feather")}
            />
            <ParamSlider
              label="Highlights"
              value={vignette.highlights}
              min={0}
              max={100}
              def={0}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.vignette.highlights = v;
                })
              }
              onCommit={() => commit("Vignette highlights")}
            />
          </SliderGroup>
        </div>
        <div>
          <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
            Grain
          </div>
          <SliderGroup>
            <ParamSlider
              label="Amount"
              value={grain.amount}
              min={0}
              max={100}
              def={0}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.grain.amount = v;
                })
              }
              onCommit={() => commit("Grain amount")}
            />
            <ParamSlider
              label="Size"
              value={grain.size}
              min={0}
              max={100}
              def={25}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.grain.size = v;
                })
              }
              onCommit={() => commit("Grain size")}
            />
            <ParamSlider
              label="Roughness"
              value={grain.roughness}
              min={0}
              max={100}
              def={50}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.grain.roughness = v;
                })
              }
              onCommit={() => commit("Grain roughness")}
            />
          </SliderGroup>
        </div>
        <div>
          <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
            Lens corrections
          </div>
          <SliderGroup>
            <ParamSlider
              label="Red / cyan"
              value={ca.redCyan}
              min={-100}
              max={100}
              def={0}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.chromaticAberration.redCyan = v;
                })
              }
              onCommit={() => commit("Chromatic aberration red/cyan")}
            />
            <ParamSlider
              label="Blue / yellow"
              value={ca.blueYellow}
              min={-100}
              max={100}
              def={0}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.chromaticAberration.blueYellow = v;
                })
              }
              onCommit={() => commit("Chromatic aberration blue/yellow")}
            />
            <ParamSlider
              label="Distortion"
              value={stack.optics.distortion}
              min={-100}
              max={100}
              def={0}
              step={1}
              onChange={v =>
                update(s => {
                  s.optics.distortion = v;
                })
              }
              onCommit={() => commit("Distortion")}
            />
          </SliderGroup>
        </div>
      </div>
    </PanelSection>
  );
}

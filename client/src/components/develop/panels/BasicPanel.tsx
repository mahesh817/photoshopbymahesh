import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { useDevelop } from "@/core/store/develop";
import { BASIC_RANGES, isDefaultGroup, type BasicKey } from "@shared/editSchema";
import { activeButtonClass, buttonClass, selectClass, SliderGroup } from "./widgets/PanelWidgets";

const wbPresets: Record<string, { temp: number; tint: number }> = {
  "As Shot": { temp: 0, tint: 0 },
  Auto: { temp: 0, tint: 0 },
  Daylight: { temp: 18, tint: 4 },
  Cloudy: { temp: 30, tint: 6 },
  Shade: { temp: 42, tint: 8 },
  Tungsten: { temp: -45, tint: 2 },
  Fluorescent: { temp: -18, tint: 12 },
  Flash: { temp: 12, tint: 3 },
};

function Slider({
  field,
  label,
  clipPreview = false,
  track,
}: {
  field: BasicKey;
  label: string;
  clipPreview?: boolean;
  track?: string;
}) {
  const value = useDevelop(s => s.stack.basic[field]);
  const update = useDevelop(s => s.update);
  const commit = useDevelop(s => s.commit);
  const range = BASIC_RANGES[field];
  return (
    <ParamSlider
      label={label}
      value={value}
      min={range.min}
      max={range.max}
      def={range.def}
      step={range.step}
      track={track}
      clipPreview={clipPreview}
      onChange={v =>
        update(s => {
          s.basic[field] = v;
        })
      }
      onCommit={() => commit(label)}
    />
  );
}

export function BasicPanel() {
  const stack = useDevelop(s => s.stack);
  const tool = useDevelop(s => s.tool);
  const setTool = useDevelop(s => s.setTool);
  const update = useDevelop(s => s.update);
  const commit = useDevelop(s => s.commit);
  const resetGroup = useDevelop(s => s.resetGroup);
  const histogram = useDevelop(s => s.histogram);
  const edited = !isDefaultGroup(stack, "basic");
  const presetFor = (name: string) => {
    if (name !== "Auto") return wbPresets[name];
    const h = histogram;
    if (!h || h.total === 0) return { temp: 0, tint: 0 };
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < 256; i++) {
      r += i * h.r[i];
      g += i * h.g[i];
      b += i * h.b[i];
    }
    r /= h.total;
    g /= h.total;
    b /= h.total;
    return {
      temp: Math.max(-100, Math.min(100, (b - r) * 0.55)),
      tint: Math.max(-100, Math.min(100, (g - (r + b) / 2) * 0.7)),
    };
  };
  const applyPreset = (name: string) => {
    const preset = presetFor(name);
    update(s => {
      s.basic.temp = preset.temp;
      s.basic.tint = preset.tint;
    });
    commit(`WB ${name}`);
  };
  return (
    <>
      <PanelSection id="basic" title="Basic" edited={edited} onReset={() => resetGroup("basic")}>
        <div className="space-y-3">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                White balance
              </span>
              <button
                type="button"
                className={tool === "wb" ? activeButtonClass : buttonClass}
                onClick={() => setTool("wb")}
                title="Pick white balance from image"
              >
                WB eyedropper
              </button>
            </div>
            <select
              className={selectClass}
              value=""
              onChange={e => {
                if (e.target.value) applyPreset(e.target.value);
              }}
              aria-label="White balance preset"
            >
              <option value="" disabled>
                Preset…
              </option>
              {Object.keys(wbPresets).map(name => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <SliderGroup className="mt-1">
              <Slider
                field="temp"
                label="Temperature"
                track="linear-gradient(90deg,#4d9be8,#6f7d90 50%,#efa943)"
              />
              <Slider
                field="tint"
                label="Tint"
                track="linear-gradient(90deg,#55b879,#777b82 50%,#d56e9d)"
              />
            </SliderGroup>
          </div>
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
              Tone
            </div>
            <SliderGroup>
              <Slider field="exposure" label="Exposure" clipPreview />
              <Slider field="contrast" label="Contrast" />
              <Slider field="highlights" label="Highlights" clipPreview />
              <Slider field="shadows" label="Shadows" clipPreview />
              <Slider field="whites" label="Whites" clipPreview />
              <Slider field="blacks" label="Blacks" clipPreview />
            </SliderGroup>
          </div>
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">
              Presence
            </div>
            <SliderGroup>
              <Slider field="texture" label="Texture" />
              <Slider field="clarity" label="Clarity" />
              <Slider field="dehaze" label="Dehaze" />
              <Slider field="vibrance" label="Vibrance" />
              <Slider field="saturation" label="Saturation" />
            </SliderGroup>
          </div>
        </div>
      </PanelSection>
    </>
  );
}

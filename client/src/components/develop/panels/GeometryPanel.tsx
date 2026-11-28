import { useEffect } from "react";
import { PanelSection } from "@/components/luma/PanelSection";
import { ParamSlider } from "@/components/luma/ParamSlider";
import { useDevelop } from "@/core/store/develop";
import { editorSession } from "@/core/engine/session";
import { detectHorizonAngle } from "@/core/ai/horizon";
import { defaultEditStack, isDefaultGroup } from "@shared/editSchema";
import { activeButtonClass, buttonClass, selectClass, SliderGroup } from "./widgets/PanelWidgets";

const aspects = [
  "free",
  "original",
  "1:1",
  "4:5",
  "5:4",
  "3:2",
  "2:3",
  "4:3",
  "3:4",
  "16:9",
  "9:16",
] as const;

export function GeometryPanel() {
  const stack = useDevelop(s => s.stack);
  const tool = useDevelop(s => s.tool);
  const cropAspect = useDevelop(s => s.cropAspect);
  const guides = useDevelop(s => s.guides);
  const set = useDevelop(s => s.set);
  const setTool = useDevelop(s => s.setTool);
  const update = useDevelop(s => s.update);
  const commit = useDevelop(s => s.commit);
  const resetGroup = useDevelop(s => s.resetGroup);
  const geometry = stack.geometry;
  useEffect(() => {
    if (cropAspect !== geometry.aspect) set("cropAspect", geometry.aspect);
  }, [cropAspect, geometry.aspect, set]);
  const setAspect = (value: string) => {
    update(s => {
      s.geometry.aspect = value;
    });
    set("cropAspect", value);
    commit(`Aspect ${value}`);
  };
  const rotate = (delta: number) => {
    update(s => {
      s.geometry.rotate90 = (s.geometry.rotate90 + delta + 4) % 4;
    });
    commit(delta > 0 ? "Rotate 90° right" : "Rotate 90° left");
  };
  const autoStraighten = () => {
    const pixels = editorSession.pixels(defaultEditStack(), 512);
    if (!pixels) return;
    const result = detectHorizonAngle(pixels.data, pixels.width, pixels.height);
    update(s => {
      s.geometry.angle = result.angle;
    });
    commit("Auto straighten");
  };
  const resetCrop = () => {
    update(s => {
      s.geometry.crop = { x: 0, y: 0, w: 1, h: 1 };
      s.geometry.aspect = "free";
      s.geometry.angle = 0;
    });
    set("cropAspect", "free");
    commit("Reset crop");
  };
  return (
    <PanelSection
      id="geometry"
      title="Geometry & Crop"
      edited={!isDefaultGroup(stack, "geometry")}
      onReset={() => resetGroup("geometry")}
    >
      <div className="space-y-2">
        <div className="flex gap-1">
          <button
            type="button"
            className={tool === "crop" ? activeButtonClass : buttonClass}
            onClick={() => setTool("crop")}
            title="Adjust crop bounds"
          >
            Crop
          </button>
          <select
            className={`${selectClass} flex-1`}
            value={cropAspect}
            onChange={e => setAspect(e.target.value)}
            aria-label="Crop aspect ratio"
          >
            {aspects.map(aspect => (
              <option key={aspect} value={aspect}>
                {aspect === "free" ? "Free" : aspect === "original" ? "Original" : aspect}
              </option>
            ))}
          </select>
        </div>
        <div className="flex gap-1">
          <button
            type="button"
            className={`${buttonClass} flex-1`}
            onClick={() => rotate(-1)}
            aria-label="Rotate 90 degrees left"
          >
            ↶ 90°
          </button>
          <button
            type="button"
            className={`${buttonClass} flex-1`}
            onClick={() => rotate(1)}
            aria-label="Rotate 90 degrees right"
          >
            ↷ 90°
          </button>
          <button
            type="button"
            className={`${geometry.flipH ? activeButtonClass : buttonClass} flex-1`}
            onClick={() => {
              update(s => {
                s.geometry.flipH = !s.geometry.flipH;
              });
              commit("Flip horizontal");
            }}
            aria-label="Flip horizontal"
          >
            Flip H
          </button>
          <button
            type="button"
            className={`${geometry.flipV ? activeButtonClass : buttonClass} flex-1`}
            onClick={() => {
              update(s => {
                s.geometry.flipV = !s.geometry.flipV;
              });
              commit("Flip vertical");
            }}
            aria-label="Flip vertical"
          >
            Flip V
          </button>
        </div>
        <SliderGroup>
          <ParamSlider
            label="Straighten"
            value={geometry.angle}
            min={-45}
            max={45}
            def={0}
            step={0.1}
            format={v => `${v > 0 ? "+" : ""}${v.toFixed(1)}°`}
            onChange={v =>
              update(s => {
                s.geometry.angle = v;
              })
            }
            onCommit={() => commit("Straighten angle")}
          />
          <ParamSlider
            label="Perspective V"
            value={geometry.perspective.vertical}
            min={-100}
            max={100}
            def={0}
            step={1}
            onChange={v =>
              update(s => {
                s.geometry.perspective.vertical = v;
              })
            }
            onCommit={() => commit("Perspective vertical")}
          />
          <ParamSlider
            label="Perspective H"
            value={geometry.perspective.horizontal}
            min={-100}
            max={100}
            def={0}
            step={1}
            onChange={v =>
              update(s => {
                s.geometry.perspective.horizontal = v;
              })
            }
            onCommit={() => commit("Perspective horizontal")}
          />
          <ParamSlider
            label="Perspective rotate"
            value={geometry.perspective.rotate}
            min={-10}
            max={10}
            def={0}
            step={0.1}
            onChange={v =>
              update(s => {
                s.geometry.perspective.rotate = v;
              })
            }
            onCommit={() => commit("Perspective rotate")}
          />
          <ParamSlider
            label="Perspective scale"
            value={geometry.perspective.scale}
            min={50}
            max={150}
            def={100}
            step={1}
            format={v => `${Math.round(v)}%`}
            onChange={v =>
              update(s => {
                s.geometry.perspective.scale = v;
              })
            }
            onCommit={() => commit("Perspective scale")}
          />
        </SliderGroup>
        <div className="flex items-center gap-1">
          <button type="button" className={`${buttonClass} flex-1`} onClick={autoStraighten}>
            Auto straighten
          </button>
          <button type="button" className={`${buttonClass} flex-1`} onClick={resetCrop}>
            Reset crop
          </button>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-[88px] text-[11px] text-muted-foreground">Guides</span>
          <select
            className={`${selectClass} flex-1`}
            value={guides}
            onChange={e => set("guides", e.target.value as typeof guides)}
            aria-label="Composition guides"
          >
            <option value="thirds">Rule of thirds</option>
            <option value="grid">Grid</option>
            <option value="golden">Golden ratio</option>
            <option value="diagonal">Diagonal</option>
            <option value="none">None</option>
          </select>
        </div>
      </div>
    </PanelSection>
  );
}

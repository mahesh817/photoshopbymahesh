import { describe, expect, it } from "vitest";
import { defaultEditStack, EditStackSchema } from "@shared/editSchema";
import { applyPreset } from "./applyPreset";
import { BUILTIN_PRESETS } from "./builtins";
import { cubeTo2DTexture, parseCubeLut } from "./cube";
import { importLightroomXmp } from "./xmp";
import type { Preset } from "./types";

const preset = (values: Preset["values"], mode: Preset["mode"] = "relative", groups: Preset["groups"] = ["basic"]): Preset => ({
  id: "test:look",
  name: "Test Look",
  category: "User",
  tags: [],
  description: "A test look.",
  groups,
  mode,
  values,
  sceneAffinity: {},
  lightingAffinity: {},
  builtIn: false,
  createdAt: 0,
});

describe("preset interpolation and semantics", () => {
  it("supports zero, midpoint, full, and clamped extrapolated amounts", () => {
    const base = defaultEditStack();
    const p = preset({ basic: { exposure: 1, contrast: 40 } });
    expect(applyPreset(base, p, 0).basic.exposure).toBe(0);
    expect(applyPreset(base, p, 0.5).basic.exposure).toBeCloseTo(0.5);
    expect(applyPreset(base, p, 1).basic.exposure).toBeCloseTo(1);
    expect(applyPreset(base, p, 2).basic.exposure).toBeCloseTo(2);
    expect(applyPreset(base, preset({ basic: { exposure: 5 } }), 2).basic.exposure).toBe(5);
  });

  it("adds relative values and replaces absolute values", () => {
    const base = EditStackSchema.parse({ version: 2, basic: { exposure: 0.4, contrast: 12 } });
    const relative = preset({ basic: { exposure: 0.2, contrast: 8 } });
    expect(applyPreset(base, relative, 1).basic.exposure).toBeCloseTo(0.6);
    expect(applyPreset(base, relative, 1).basic.contrast).toBe(20);
    const absolute = preset({ basic: { exposure: -0.7 } }, "absolute");
    expect(applyPreset(base, absolute, 1).basic.exposure).toBeCloseTo(-0.7);
    expect(applyPreset(base, absolute, 1).basic.contrast).toBe(12);
  });

  it("composes a relative curve on top of the base curve", () => {
    const base = defaultEditStack();
    const curve = [{ x: 0, y: 0.2 }, { x: 1, y: 0.8 }];
    const result = applyPreset(base, preset({ toneCurve: { rgb: curve } }, "relative", ["toneCurve"]), 1);
    expect(result.toneCurve.rgb[0].y).toBeCloseTo(0.2);
    expect(result.toneCurve.rgb.at(-1)?.y).toBeCloseTo(0.8);
    expect(result.toneCurve.rgb.length).toBeGreaterThanOrEqual(2);
  });
});

describe("built-in catalog", () => {
  it("contains at least 56 presets and four in every requested category", () => {
    expect(BUILTIN_PRESETS.length).toBeGreaterThanOrEqual(56);
    for (const category of ["Portrait", "Landscape", "Street", "Film", "B&W", "Moody", "Bright & Airy", "Cinematic", "Food", "Night", "Travel", "Product"] as const) {
      expect(BUILTIN_PRESETS.filter(p => p.category === category).length).toBeGreaterThanOrEqual(4);
    }
  });

  it("applies every built-in to a default stack without invalid numbers", () => {
    const base = defaultEditStack();
    for (const builtIn of BUILTIN_PRESETS) {
      const applied = applyPreset(base, builtIn, 1);
      expect(EditStackSchema.safeParse(applied).success, builtIn.id).toBe(true);
      expect(applied.basic.exposure).not.toBeNaN();
    }
    const bw = BUILTIN_PRESETS.find(p => p.category === "B&W");
    expect(bw).toBeDefined();
    expect(applyPreset(base, bw!, 1).hsl.sat.every((value: number) => value === -100)).toBe(true);
  });
});

describe("Lightroom XMP import", () => {
  it("maps attributes, elements, curves, and reports non-default unknown fields", () => {
    const xml = `<x:xmpmeta xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description crs:Name="Copper Room" crs:Exposure2012="+0.50" crs:Contrast2012="12" crs:Texture="0" crs:UnknownCreativeKnob="7" crs:Version="15.0" crs:ConvertToGrayscale="True"><crs:IncrementalTemperature>-8</crs:IncrementalTemperature><crs:Clarity2012>18</crs:Clarity2012><crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 10</rdf:li><rdf:li>128, 140</rdf:li><rdf:li>255, 245</rdf:li></rdf:Seq></crs:ToneCurvePV2012></rdf:Description></x:xmpmeta>`;
    const imported = importLightroomXmp(xml, "room.xmp");
    expect(imported.preset.name).toBe("Copper Room");
    expect(imported.preset.values.basic?.exposure).toBe(0.5);
    expect(imported.preset.values.basic?.temp).toBe(-8);
    expect(imported.preset.values.basic?.clarity).toBe(18);
    expect(imported.preset.values.hsl?.sat).toEqual([-100, -100, -100, -100, -100, -100, -100, -100]);
    expect(imported.preset.values.toneCurve?.rgb).toHaveLength(3);
    expect(imported.mapped).toContain("Exposure2012");
    expect(imported.unmapped).toContain("UnknownCreativeKnob");
    expect(imported.unmapped).not.toContain("Version");
  });
});

describe(".cube LUT parsing", () => {
  it("parses a size-two identity LUT, domain, and atlas pixels", () => {
    const text = `TITLE "Identity Mini"\nLUT_3D_SIZE 2\nDOMAIN_MIN -1 0 0.1\nDOMAIN_MAX 2 1 0.9\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1`;
    const lut = parseCubeLut(text);
    expect(lut.title).toBe("Identity Mini");
    expect(lut.size).toBe(2);
    expect(lut.domainMin).toEqual([-1, 0, 0.1]);
    expect(lut.data).toHaveLength(24);
    const texture = cubeTo2DTexture(lut);
    expect(texture.width).toBe(4);
    expect(texture.height).toBe(2);
    expect(Array.from(texture.pixels.slice(0, 4))).toEqual([0, 0, 0, 255]);
  });

  it("rejects 1D and wrong-count LUTs", () => {
    expect(() => parseCubeLut("LUT_1D_SIZE 16\n0 0 0")).toThrow(/1D LUTs/);
    expect(() => parseCubeLut("LUT_3D_SIZE 2\n0 0 0")).toThrow(/Wrong LUT entry count/);
  });
});

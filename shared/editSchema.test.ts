import { describe, expect, it } from "vitest";
import {
  defaultEditStack,
  diffStacks,
  lerpStacks,
  mergeGroups,
  migrateEditStack,
  type EditGroup,
} from "./editSchema";

describe("edit stack schema", () => {
  it("migrates v1 fields and repairs garbage or partial inputs to valid v2", () => {
    const migrated = migrateEditStack({
      version: 1,
      optics: { vignette: -40, grain: 25, chromaticAberration: 10 },
      geometry: { rotate: 90 },
    });
    expect(migrated.version).toBe(2);
    expect(migrated.optics.vignette.amount).toBe(-40);
    expect(migrated.optics.grain.amount).toBe(25);
    expect(migrated.optics.chromaticAberration.redCyan).toBe(10);
    expect(migrated.geometry.rotate90).toBe(1);

    const garbage = migrateEditStack("not an edit stack");
    expect(garbage.version).toBe(2);
    expect(garbage.basic.exposure).toBe(0);

    const partial = migrateEditStack({ version: 2, basic: { exposure: 99 } });
    expect(partial.version).toBe(2);
    expect(partial.basic.exposure).toBe(5);
    expect(partial.toneCurve.rgb).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]);
  });

  it("clamps numeric values at schema boundaries", () => {
    const stack = migrateEditStack({
      version: 2,
      basic: { exposure: 100, contrast: -999 },
      hsl: { hue: [999, -999] },
      colorGrading: { shadows: { hue: 999, sat: -5, lum: 999 } },
      geometry: { crop: { w: 0, h: 10 }, angle: -999 },
    });
    expect(stack.basic.exposure).toBe(5);
    expect(stack.basic.contrast).toBe(-100);
    expect(stack.hsl.hue).toEqual([100, -100, 0, 0, 0, 0, 0, 0]);
    expect(stack.colorGrading.shadows).toMatchObject({ hue: 360, sat: 0, lum: 100 });
    expect(stack.geometry.crop).toMatchObject({ w: 0.01, h: 1 });
    expect(stack.geometry.angle).toBe(-45);
  });

  it("does not share mask or curve arrays between default stacks", () => {
    const a = defaultEditStack();
    const b = defaultEditStack();
    a.local.push({
      id: "mask-a",
      name: "A",
      enabled: true,
      invert: false,
      amount: 100,
      components: [],
      adjust: { ...a.local[0]?.adjust },
    } as never);
    a.toneCurve.rgb[0].x = 0.25;
    expect(b.local).toHaveLength(0);
    expect(b.toneCurve.rgb[0]).toEqual({ x: 0, y: 0 });
  });

  it("lerps requested numeric groups and filters unrequested groups", () => {
    const a = defaultEditStack();
    const b = defaultEditStack();
    b.basic.exposure = 2;
    b.basic.contrast = 80;
    b.geometry.angle = 20;
    const onlyBasic: readonly EditGroup[] = ["basic"];
    expect(lerpStacks(a, b, 0, onlyBasic).basic.exposure).toBe(0);
    expect(lerpStacks(a, b, 1, onlyBasic).basic.exposure).toBe(2);
    expect(lerpStacks(a, b, 0.5, onlyBasic).basic.exposure).toBe(1);
    expect(lerpStacks(a, b, 0.5, onlyBasic).basic.contrast).toBe(40);
    expect(lerpStacks(a, b, 1, onlyBasic).geometry.angle).toBe(0);
  });

  it("selects discrete groups at the midpoint and deep-copies them", () => {
    const a = defaultEditStack();
    const b = defaultEditStack();
    b.geometry.angle = 15;
    b.local = [];
    expect(lerpStacks(a, b, 0.49, ["geometry"]).geometry.angle).toBe(0);
    const atOne = lerpStacks(a, b, 1, ["geometry"]);
    expect(atOne.geometry.angle).toBe(15);
    atOne.geometry.crop.x = 0.4;
    expect(b.geometry.crop.x).toBe(0);
  });

  it("merges only selected groups and reports compact diffs", () => {
    const dst = defaultEditStack();
    const src = defaultEditStack();
    src.basic.exposure = 1.5;
    src.geometry.angle = 12;
    const merged = mergeGroups(dst, src, ["basic"]);
    expect(merged.basic.exposure).toBe(1.5);
    expect(merged.geometry.angle).toBe(0);

    const diff = diffStacks(dst, merged);
    expect(diff).toEqual(expect.arrayContaining([{ path: "basic.exposure", from: 0, to: 1.5 }]));
    const withMeta = { ...merged, meta: { ...merged.meta, aiEdited: true } };
    expect(diffStacks(merged, withMeta)).toEqual([]);
  });
});

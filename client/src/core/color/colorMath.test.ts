import { describe, expect, it } from "vitest";
import { OUTPUT_FRAG } from "../shaders/sources";
import {
  autoFill,
  cropToSource,
  geoParams,
  linearToSrgb,
  sourceToCrop,
  srgbToLinear,
  wbMultipliers,
  type GeoParams,
} from "./colorMath";
import { defaultEditStack } from "@shared/editSchema";

function closeTo(actual: number, expected: number, precision = 6): void {
  expect(actual).toBeCloseTo(expected, precision);
}

describe("color transfer and geometry math", () => {
  it("round-trips representative sRGB values through linear light", () => {
    for (const value of [0, 0.001, 0.018, 0.04045, 0.18, 0.5, 0.735, 1]) {
      closeTo(linearToSrgb(srgbToLinear(value)), value, 6);
    }
  });

  it("keeps the shader sRGB-to-P3 matrix numerically invertible", () => {
    const matrixSource = OUTPUT_FRAG.match(/const mat3 SRGB_TO_P3 = mat3\(([^)]+)\)/s)?.[1];
    expect(matrixSource).toBeDefined();
    const values = matrixSource!
      .split(",")
      .map(value => Number.parseFloat(value.trim()))
      .filter(value => Number.isFinite(value));
    expect(values).toHaveLength(9);

    // GLSL mat3 literals are column-major. Convert to row-major for this test.
    const m = [
      [values[0], values[3], values[6]],
      [values[1], values[4], values[7]],
      [values[2], values[5], values[8]],
    ];
    const det =
      m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
      m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
      m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    expect(Math.abs(det)).toBeGreaterThan(0.5);

    const inv = [
      [
        (m[1][1] * m[2][2] - m[1][2] * m[2][1]) / det,
        (m[0][2] * m[2][1] - m[0][1] * m[2][2]) / det,
        (m[0][1] * m[1][2] - m[0][2] * m[1][1]) / det,
      ],
      [
        (m[1][2] * m[2][0] - m[1][0] * m[2][2]) / det,
        (m[0][0] * m[2][2] - m[0][2] * m[2][0]) / det,
        (m[0][2] * m[1][0] - m[0][0] * m[1][2]) / det,
      ],
      [
        (m[1][0] * m[2][1] - m[1][1] * m[2][0]) / det,
        (m[0][1] * m[2][0] - m[0][0] * m[2][1]) / det,
        (m[0][0] * m[1][1] - m[0][1] * m[1][0]) / det,
      ],
    ];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const product = m[row].reduce((sum, value, i) => sum + value * inv[i][col], 0);
        closeTo(product, row === col ? 1 : 0, 5);
      }
    }
  });

  it("returns neutral white-balance multipliers at defaults", () => {
    expect(wbMultipliers(0, 0)).toEqual([1, 1, 1]);
  });

  it("round-trips crop and source coordinates with geometry transforms", () => {
    const stack = defaultEditStack();
    stack.geometry.crop = { x: 0.1, y: 0.05, w: 0.8, h: 0.9 };
    stack.geometry.angle = 7;
    stack.geometry.perspective.rotate = -2;
    stack.geometry.perspective.vertical = 8;
    stack.geometry.perspective.horizontal = -6;
    const p = geoParams(stack.geometry, 4000, 3000);
    for (const [qx, qy] of [
      [0.2, 0.2],
      [0.5, 0.5],
      [0.8, 0.7],
    ]) {
      const source = cropToSource(p, qx, qy);
      const crop = sourceToCrop(p, source[0], source[1]);
      closeTo(crop[0], qx, 4);
      closeTo(crop[1], qy, 4);
    }
  });

  it("auto-fills transformed frame borders for a keystone grid", () => {
    const base: GeoParams = {
      srcW: 2400,
      srcH: 1600,
      ow: 2400,
      oh: 1600,
      rot: 0,
      flipH: false,
      flipV: false,
      crop: { x: 0, y: 0, w: 1, h: 1 },
      cos: 1,
      sin: 0,
      scale: 1,
      kv: 0,
      kh: 0,
      kd: 0,
    };
    for (const kv of [-0.2, 0, 0.2]) {
      for (const kh of [-0.2, 0, 0.2]) {
        const p = autoFill({ ...base, kv, kh, kd: 0.08 });
        for (let i = 0; i <= 8; i++) {
          const t = i / 8;
          for (const [x, y] of [
            [t, 0],
            [t, 1],
            [0, t],
            [1, t],
          ]) {
            const [sx, sy] = cropToSource(p, x, y);
            expect(sx).toBeGreaterThanOrEqual(-1e-4);
            expect(sx).toBeLessThanOrEqual(1.0001);
            expect(sy).toBeGreaterThanOrEqual(-1e-4);
            expect(sy).toBeLessThanOrEqual(1.0001);
          }
        }
      }
    }
  });
});

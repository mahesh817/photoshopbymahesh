import { describe, expect, it } from "vitest";
import { defaultEditStack, EditStackSchema } from "@shared/editSchema";
import { autoEnhance } from "./autoEnhance";
import { computeImageStats } from "./stats";
import { classifySceneRules } from "./scene";
import { rankPresets } from "./recommend";
import { styleMatch } from "./styleMatch";
import { colorSignature, dHash, groupBursts, scoreFrame } from "./culling";
import { emptyTasteModel, getSliderBias, updateTaste } from "./taste";
import { detectHorizonAngle } from "./horizon";
import type { Preset } from "../presets/types";

function solid(w: number, h: number, rgb: [number, number, number]): Uint8ClampedArray { const px = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { px[i * 4] = rgb[0]; px[i * 4 + 1] = rgb[1]; px[i * 4 + 2] = rgb[2]; px[i * 4 + 3] = 255; } return px; }
function gradient(w: number, h: number, lo: number, hi: number): Uint8ClampedArray { const px = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = Math.round(lo + (hi - lo) * x / Math.max(1, w - 1)); const i = (y * w + x) * 4; px[i] = v; px[i + 1] = v; px[i + 2] = v; px[i + 3] = 255; } return px; }
function checker(w: number, h: number, blur = false): Uint8ClampedArray { const px = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = blur ? 128 : ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? 235 : 20); const i = (y * w + x) * 4; px[i] = v; px[i + 1] = v; px[i + 2] = v; px[i + 3] = 255; } return px; }
function preset(id: string, category: Preset["category"], name: string): Preset { return { id, name, category, tags: [name], description: name, groups: ["basic"], mode: "relative", values: {}, sceneAffinity: { night: category === "Night" ? 1 : 0 }, lightingAffinity: { "low-light": category === "Night" ? 1 : 0 }, builtIn: true, createdAt: 0 }; }

const s = (px: Uint8ClampedArray, w: number, h: number) => computeImageStats(px, w, h);

describe("LumaAI AI core", () => {
  it("computes percentiles, clipping and linear WB signs", () => {
    const g = s(gradient(64, 32, 0, 255), 64, 32);
    expect(g.p1).toBeLessThan(g.p50); expect(g.p99).toBeGreaterThan(g.p50); expect(g.clipLow).toBeGreaterThan(0); expect(g.clipHigh).toBeGreaterThan(0);
    const warm = s(solid(32, 32, [220, 165, 110]), 32, 32); expect(warm.wbEstimate.raw.temp).toBeLessThan(0); expect(warm.grayWorld.r).toBeGreaterThan(warm.grayWorld.b);
  });
  it("brightens dark images and protects schema ranges", () => {
    const dark = s(solid(32, 32, [30, 30, 30]), 32, 32), bright = s(solid(32, 32, [248, 248, 248]), 32, 32), base = defaultEditStack();
    const up = autoEnhance(dark, base), down = autoEnhance(bright, base);
    expect(up.stack.basic.exposure).toBeGreaterThan(0); expect(down.stack.basic.exposure).toBeLessThan(0); expect(() => EditStackSchema.parse(up.stack)).not.toThrow(); expect(up.groups.length).toBeGreaterThan(0);
  });
  it("classifies dark scenes as night/low-light", () => { const result = classifySceneRules(s(solid(32, 32, [18, 20, 25]), 32, 32), { iso: 3200 }); expect(result.topScene).toBe("night"); expect(result.topLighting).toBe("low-light"); });
  it("ranks and diversifies presets", () => { const stats = s(solid(32, 32, [20, 20, 24]), 32, 32), scene = classifySceneRules(stats), all = [preset("n", "Night", "Night"), preset("n2", "Night", "Night 2"), preset("n3", "Night", "Night 3"), preset("bw", "B&W", "B&W")]; const ranked = rankPresets(all, scene, stats); expect(ranked[0].preset.category).toBe("Night"); expect(ranked.slice(0, 3).filter(x => x.preset.category === "Night").length).toBeLessThanOrEqual(2); });
  it("moves style-match exposure toward a brighter reference", () => { const target = s(solid(32, 32, [45, 45, 45]), 32, 32), reference = s(solid(32, 32, [165, 165, 165]), 32, 32), result = styleMatch(target, reference, defaultEditStack()); expect(result.stack.basic.exposure).toBeGreaterThan(0); expect(result.stack.toneCurve.rgb.length).toBeGreaterThanOrEqual(2); });
  it("scores sharp checkerboard above a flat blurred frame and groups bursts", () => { const sharpPx = checker(64, 64), blurPx = checker(64, 64, true), sharp = scoreFrame(sharpPx, 64, 64), blur = scoreFrame(blurPx, 64, 64); expect(sharp.sharpness).toBeGreaterThan(blur.sharpness); const a = { id: "a", time: 0, hash: dHash(sharpPx, 64, 64), signature: colorSignature(sharpPx, 64, 64) }, b = { id: "b", time: 400, hash: a.hash, signature: a.signature }, c = { id: "c", time: 5000, hash: dHash(blurPx, 64, 64), signature: colorSignature(blurPx, 64, 64) }; expect(groupBursts([a, b, c])).toEqual([["a", "b"], ["c"]]); });
  it("learns slider taste with shrinkage", () => { let model = emptyTasteModel(); for (let i = 0; i < 8; i++) model = updateTaste(model, { t: i + 1, kind: "modify", source: "auto-enhance", deltas: { "basic.exposure": 0.4 } }); expect(getSliderBias(model)["basic.exposure"]).toBeGreaterThan(0.2); });
  it("detects a small tilted horizontal line", () => { const w = 120, h = 80, px = solid(w, h, [20, 20, 20]), angle = 5 * Math.PI / 180; for (let x = 5; x < w - 5; x++) { const y = Math.round(40 + Math.tan(angle) * (x - w / 2)); if (y >= 0 && y < h) { const i = (y * w + x) * 4; px[i] = 240; px[i + 1] = 240; px[i + 2] = 240; } } const result = detectHorizonAngle(px, w, h); expect(Math.abs(result.angle)).toBeGreaterThan(2); expect(Math.abs(result.angle)).toBeLessThan(10); });
});

describe("diversify", () => {
  it("returns at most topN items with at most two per category first", async () => {
    const { diversify } = await import("./recommend");
    const mk = (id: string, category: string, score: number) =>
      ({ preset: { id, name: id, category } as unknown as Preset, score, reason: "" }) as unknown as Parameters<typeof diversify>[0][number];
    const ranked = [
      mk("a1", "a", 9), mk("a2", "a", 8), mk("a3", "a", 7), mk("b1", "b", 6),
      mk("c1", "c", 5), mk("d1", "d", 4), mk("e1", "e", 3), mk("f1", "f", 2), mk("g1", "g", 1),
    ];
    const out = diversify(ranked, 6);
    expect(out).toHaveLength(6);
    expect(out.map(r => r.preset.id)).toEqual(["a1", "a2", "b1", "c1", "d1", "e1"]);
    expect(diversify(ranked.slice(0, 2), 6)).toHaveLength(2);
  });
});

describe("skin cluster scene cue", () => {
  const W = 192, H = 128;
  const paint = (fill: (x: number, y: number) => [number, number, number]) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const [r, g, b] = fill(x, y), i = (y * W + x) * 4;
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
    }
    return computeImageStats(d, W, H);
  };
  const skin: [number, number, number] = [214, 160, 130];
  const bg: [number, number, number] = [92, 88, 84];
  it("finds a compact face-like blob and favours portrait", () => {
    const s = paint((x, y) => (Math.hypot(x - 96, y - 56) < 26 ? skin : bg));
    expect(s.skinBox).not.toBeNull();
    const r = classifySceneRules(s);
    expect(r.scene.portrait).toBeGreaterThan(r.scene.landscape);
  });
  it("ignores a thin horizontal band of skin-coloured sky", () => {
    const s = paint((_x, y) => (y > 30 && y < 38 ? skin : bg));
    const r = classifySceneRules(s);
    expect(r.scene.portrait).toBeLessThan(r.scene.landscape);
  });
});

import { describe, expect, it } from "vitest";
import { AiSuggestionSchema, applySuggestion, extractJson, validateSuggestion } from "./aiContract";
import { defaultEditStack } from "./editSchema";

describe("AI suggestion contract", () => {
  it("extracts JSON from fenced and prose-wrapped model output", () => {
    expect(extractJson('```json\n{"summary":"lift shadows"}\n```')).toEqual({
      summary: "lift shadows",
    });
    expect(extractJson('Here is the edit: {"confidence":0.8} Thanks.')).toEqual({
      confidence: 0.8,
    });
  });

  it("rejects malformed suggestion payloads", () => {
    const result = validateSuggestion({ confidence: "certain" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("confidence");
  });

  it("clamps applied values, marks AI edits, and protects skin controls", () => {
    const base = defaultEditStack();
    const suggestion = AiSuggestionSchema.parse({
      basic: { exposure: 99, saturation: 99, tint: 99 },
      hsl: { hue: { orange: 99 } },
      colorGrading: { midtones: { sat: 99 } },
    });
    const applied = applySuggestion(base, suggestion);
    expect(applied.basic.exposure).toBe(5);
    expect(applied.meta).toMatchObject({ source: "ai-suggestion", aiEdited: true });
    expect(applied.hsl.hue[1]).toBe(12);
    expect(applied.colorGrading.midtones.sat).toBe(25);
    expect(applied.basic.saturation).toBe(45);
    expect(applied.basic.tint).toBe(35);
  });
});

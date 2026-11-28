import { describe, expect, it } from "vitest";
import { takeToken } from "./proxy";

describe("AI proxy rate limiter", () => {
  it("allows the burst and refuses the next token when not refilled", () => {
    const key = `vitest-${Date.now()}-${Math.random()}`;
    const now = 1_700_000_000_000;
    for (let i = 0; i < 8; i++) expect(takeToken(key, now)).toBe(true);
    expect(takeToken(key, now)).toBe(false);
    expect(takeToken(key, now + 1_000)).toBe(false);
    expect(takeToken(key, now + 11_000)).toBe(true);
  });
});

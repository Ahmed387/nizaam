import { describe, expect, it } from "vitest";
import { parseOptionHints } from "./optionHints";

describe("«شرح الاختيارات» switch (owner 2026-12-08)", () => {
  it("is on when nothing was saved, off only when the owner turned it off", () => {
    expect(parseOptionHints(undefined)).toBe(true);
    expect(parseOptionHints(null)).toBe(true);
    expect(parseOptionHints({ enabled: true })).toBe(true);
    expect(parseOptionHints({ enabled: false })).toBe(false);
    expect(parseOptionHints(false)).toBe(false);
    expect(parseOptionHints("off")).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { backdateMissing, backdateTexts, dayLabel, isOldDay, setBackdateState } from "./backdateDrawer";

describe("«دخلت الدرج الآن؟» لمستند بتاريخ قديم (0381)", () => {
  it("only a day before today is old", () => {
    expect(isOldDay("2026-12-12", "2026-12-13")).toBe(true);
    expect(isOldDay("2026-12-13", "2026-12-13")).toBe(false);
    expect(isOldDay("2026-12-12T00:00:00Z", "2026-12-13")).toBe(true);
    expect(isOldDay("", "2026-12-13")).toBe(false);
    expect(isOldDay(null, "2026-12-13")).toBe(false);
  });
  it("the question names the day and the amount, per direction", () => {
    expect(dayLabel("2026-12-12")).toBe("السبت 12/12");
    const out = backdateTexts("out", 9000, "2026-12-12");
    expect(out.q).toContain("السبت 12/12");
    expect(out.q).toContain("9,000");
    expect(out.q).toContain("خرجت");
    expect(backdateTexts("in", 0, "2026-12-12").q).toContain("دخلت الفلوس الدرج");
  });
  it("saving waits for an answer only while the question is shown", () => {
    setBackdateState(false, null); expect(backdateMissing()).toBe(false);
    setBackdateState(true, null); expect(backdateMissing()).toBe(true);
    setBackdateState(true, false); expect(backdateMissing()).toBe(false);
    setBackdateState(false, null);
  });
});

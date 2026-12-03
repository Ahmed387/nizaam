import { describe, it, expect, beforeEach } from "vitest";
import { mustOpenShift, shiftGateFree, rememberedOpen, rememberOpen } from "./shiftGate";

const no = { isOwner: false, isAdmin: false, isSuperAdmin: false, isViewer: false };
describe("الوردية قبل أي حاجة (owner «ب» 2026-12-03)", () => {
  it("every employee of the branch, not the owner / general manager / partners", () => {
    expect(mustOpenShift(no)).toBe(true);                         // cashier, branch manager, warehouse
    expect(mustOpenShift({ ...no, isOwner: true })).toBe(false);
    expect(mustOpenShift({ ...no, isAdmin: true })).toBe(false);
    expect(mustOpenShift({ ...no, isViewer: true })).toBe(false); // partners / monitoring
  });
  it("only the shift pages stay open before the shift", () => {
    expect(shiftGateFree("/branch/b1/shifts/open")).toBe(true);
    expect(shiftGateFree("/branch/b1/shifts/close")).toBe(true);
    expect(shiftGateFree("/branch/b1/inventory")).toBe(false);
    expect(shiftGateFree("/branch/b1/sales/new")).toBe(false);
  });
  beforeEach(() => sessionStorage.clear());
  it("an open shift is remembered 3 minutes, and forgotten on close", () => {
    rememberOpen("u", "b", true, 1000);
    expect(rememberedOpen("u", "b", 1000 + 60_000)).toBe(true);
    expect(rememberedOpen("u", "b", 1000 + 4 * 60_000)).toBe(false);
    rememberOpen("u", "b", false);
    expect(rememberedOpen("u", "b", 1001)).toBe(false);
  });
});

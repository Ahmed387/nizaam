import { describe, it, expect } from "vitest";
import { canSeeCost } from "./costVisibility";

const as = (roles: string[], isAdmin = false) => ({ isAdmin, hasRole: (r: string) => roles.includes(r) });

describe("who sees the purchase price (same rule as the sale screen)", () => {
  it("owner / admin, branch manager and accountant see it", () => {
    expect(canSeeCost(as(["owner"], true))).toBe(true);
    expect(canSeeCost(as(["branch_manager"]))).toBe(true);
    expect(canSeeCost(as(["accountant"]))).toBe(true);
  });
  it("a cashier or a warehouse worker does not", () => {
    expect(canSeeCost(as(["cashier"]))).toBe(false);
    expect(canSeeCost(as(["warehouse"]))).toBe(false);
    expect(canSeeCost(as([]))).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { personRole, personRule } from "./shiftPeople";
import { branchesNeedingShift, fetchExemptBranches, clearExemptCache } from "./shiftGate";

describe("مين بيفتح وردية (0381)", () => {
  it("role text: the job title first, else the role", () => {
    expect(personRole({ user_id: "u", name: "x", job: "مدير فرع", role: "cashier", opens: true })).toBe("مدير فرع");
    expect(personRole({ user_id: "u", name: "x", job: "", role: "cashier", opens: true })).toBe("كاشير");
    expect(personRule(true)).toContain("يفتح وردية");
    expect(personRule(false)).toContain("بدون وردية");
  });
  it("the gate skips the branches set to «بدون وردية»", async () => {
    expect(branchesNeedingShift(["a", "b"], ["b"])).toEqual(["a"]);
    expect(branchesNeedingShift(["a"], ["a"])).toEqual([]);
    clearExemptCache();
    expect(await fetchExemptBranches("u1", async () => ["b"], 1000)).toEqual(["b"]);
    expect(await fetchExemptBranches("u1", async () => ["zzz"], 2000)).toEqual(["b"]);       // cached
    expect(await fetchExemptBranches("u2", async () => { throw new Error("x"); }, 3000)).toEqual([]);   // a failed read = opens a shift
  });
});

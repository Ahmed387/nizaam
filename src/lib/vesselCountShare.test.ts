import { describe, expect, it } from "vitest";
import { sharedMoves, splitShares, splitPartsToSend, isSharedCount } from "./vesselCountSplit";

const nums = [
  { id: "s1", holder: "محمود", number: "0092", active: true, balance: 100, shared: true, whole: 100 - 2.5,
    others: [{ branch_id: "sk", branch: "سكة", balance: 15185.5 }, { branch_id: "ab", branch: "عبدالمنعم", balance: -17997 }] },
  { id: "s2", holder: "احمد", number: "8055", active: true, balance: 0, shared: true, whole: 0,
    others: [{ branch_id: "sk", branch: "سكة", balance: -440 }, { branch_id: "ab", branch: "عبدالمنعم", balance: 2 }] },
  { id: "d1", holder: "خاص", number: "1111", active: true, balance: 50, shared: false, whole: null, others: [] },
];
const branches = [{ id: "sh", name: "شلبى" }, { id: "sk", name: "سكة" }, { id: "ab", name: "عبدالمنعم" }];

describe("shared wallet count (0357)", () => {
  it("each other branch's part on the WRITTEN shared numbers moves to the counting branch", () => {
    expect(sharedMoves(nums, { s1: "10", s2: "0" })).toEqual([
      { branch_id: "sk", branch: "سكة", part: 14745.5 },
      { branch_id: "ab", branch: "عبدالمنعم", part: -17995 },
    ]);
    expect(sharedMoves(nums, { s1: "10" })).toEqual([
      { branch_id: "sk", branch: "سكة", part: 15185.5 },
      { branch_id: "ab", branch: "عبدالمنعم", part: -17997 },
    ]);
    expect(sharedMoves(nums, { d1: "0" })).toEqual([]);
  });
  it("a count is shared only when a shared number is written", () => {
    expect(isSharedCount(nums, { s2: "0" })).toBe(true);
    expect(isSharedCount(nums, { d1: "0" })).toBe(false);
  });
  it("«بالتساوي»: every branch the same, the counting branch takes the rounding", () => {
    const r = splitShares({ diff: -1000, home: "sh", branches, mode: "equal", moves: [] });
    expect(r.rows.map((x) => [x.branch_id, x.share])).toEqual([["sh", -333.34], ["sk", -333.33], ["ab", -333.33]]);
    expect(r.problem).toBeNull();
  });
  it("«فرع واحد»: all of it on the chosen branch", () => {
    const r = splitShares({ diff: -1000, home: "sh", branches, mode: "one", one: "ab", moves: [] });
    expect(r.rows.find((x) => x.branch_id === "ab")?.share).toBe(-1000);
    expect(r.rows.find((x) => x.branch_id === "sh")?.share).toBe(0);
    expect(splitShares({ diff: -1000, home: "sh", branches, mode: "one", moves: [] }).problem).toBe("اختر الفرع الذي يتحمل الفرق");
  });
  it("«أجزاء أكتبها»: the typed parts must add up to the difference", () => {
    const ok = splitShares({ diff: -1000, home: "sh", branches, mode: "parts", typed: { sh: "600", sk: "400" }, moves: [] });
    expect(ok.rows.map((x) => x.share)).toEqual([-600, -400, 0]);
    expect(ok.problem).toBeNull();
    const bad = splitShares({ diff: -1000, home: "sh", branches, mode: "parts", typed: { sh: "600" }, moves: [] });
    expect(bad.problem).toBe("مجموع الأجزاء 600.00 — يجب أن يساوي الفرق 1,000.00 (يتبقى 400.00)");
    expect(splitPartsToSend(ok.rows)).toEqual([{ branch_id: "sh", amount: -600 }, { branch_id: "sk", amount: -400 }, { branch_id: "ab", amount: 0 }]);
  });
  it("«كل فرع فرقه»: each branch's part goes to zero there, the counting branch takes the rest", () => {
    const moves = [{ branch_id: "sk", branch: "سكة", part: 14745.5 }, { branch_id: "ab", branch: "عبدالمنعم", part: -17995 }];
    const r = splitShares({ diff: -148882.66, home: "sh", branches, mode: "own", moves });
    expect(r.rows.map((x) => [x.branch_id, x.share])).toEqual([["sh", -152132.16], ["sk", -14745.5], ["ab", 17995]]);
  });
  it("what each branch's till does: its part goes, its share comes from the counting branch", () => {
    const moves = [{ branch_id: "sk", branch: "سكة", part: 14745.5 }];
    const r = splitShares({ diff: -900, home: "sh", branches, mode: "equal", moves });
    const sk = r.rows.find((x) => x.branch_id === "sk")!;
    expect(sk.part).toBe(14745.5);
    expect(sk.move).toBe(-14445.5); // سكة gives شلبى its part minus the 300 it bears
  });
});

describe("shared count takes the other branches' money without a number (0360, owner «(أ)»)", () => {
  const un = [{ branch_id: "sk", branch: "سكة", amount: 196265 }, { branch_id: "ab", branch: "عبدالمنعم", amount: 44779.08 }, { branch_id: "zz", branch: "تجربة", amount: 10 }];
  it("each branch's part = its shared numbers + its unnumbered money", () => {
    expect(sharedMoves(nums, { s1: "10", s2: "0" }, un)).toEqual([
      { branch_id: "zz", branch: "تجربة", part: 10, unassigned: 10 },
      { branch_id: "sk", branch: "سكة", part: 211010.5, unassigned: 196265 },
      { branch_id: "ab", branch: "عبدالمنعم", part: 26784.08, unassigned: 44779.08 },
    ]);
  });
  it("no shared number written → no move, whatever the unnumbered money", () => {
    expect(sharedMoves(nums, { d1: "0" }, un)).toEqual([]);
  });
});

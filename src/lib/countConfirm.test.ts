import { describe, expect, it } from "vitest";
import { confirmIsDone, confirmIsOpen, confirmStateLabel, ownerChoices, roundResultText, type ConfirmRound } from "./countConfirm";

const round = (p: Partial<ConfirmRound>): ConfirmRound => ({
  id: "c" + (p.round ?? 1), item_id: "i1", product_code: "852", product_name: "شاشة", unit: null, round: 1, since: "2026-12-16T10:00:00Z",
  first_count: 8, reason: null, requested_by_name: null, requested_at: "2026-12-18T10:00:00Z", confirm_count: null, counted_by_name: null,
  counted_at: null, moves: null, moves_detail: null, as_of_first: null, expected: null, result: "pending", decided_qty: null, decided_note: null,
  line_now: 8, ...p,
});

describe("تأكيد بعد الحركة (0411)", () => {
  it("open and done states", () => {
    expect(confirmIsOpen("pending")).toBe(true);
    expect(confirmIsOpen("owner")).toBe(true);
    expect(confirmIsOpen("matched")).toBe(false);
    expect(confirmIsDone("decided")).toBe(true);
    expect(confirmIsDone("recount")).toBe(false);
    expect(confirmStateLabel("pending", 2)).toContain("مرة 2");
    expect(confirmStateLabel(null)).toBe("");
  });

  it("round words", () => {
    expect(roundResultText({ result: "recount", round: 1, decided_qty: null })).toContain("رجع للعدّ");
    expect(roundResultText({ result: "recount", round: 2, decided_qty: null })).toContain("المالك");
    expect(roundResultText({ result: "decided", round: 2, decided_qty: 17 })).toContain("17");
  });

  it("owner choices: first count + each round turned back to the first count, equal figures merged", () => {
    const rounds = [
      round({ round: 1, confirm_count: 8, moves: -7, as_of_first: 15, result: "recount" }),
      round({ round: 2, confirm_count: 10, moves: -7, as_of_first: 17, result: "owner" }),
      round({ round: 3, confirm_count: 10, moves: -7, as_of_first: 17, result: "pending" }),
      round({ round: 4, item_id: "other", confirm_count: 1, as_of_first: 1 }),
    ];
    const c = ownerChoices(rounds, "i1");
    expect(c.map((x) => x.qty)).toEqual([8, 15, 17]);
    expect(c[2].label).toContain("يساوي 17");
    expect(c[2].label).toContain("عدّ التأكيد 3");
  });

  it("owner choices skip uncounted, cancelled and negative rounds", () => {
    const rounds = [
      round({ round: 1, confirm_count: 0, moves: 0, as_of_first: 8, result: "matched" }),
      round({ round: 2, confirm_count: null, result: "pending" }),
      round({ round: 3, confirm_count: 1, moves: 5, as_of_first: -4, result: "owner" }),
    ];
    const c = ownerChoices(rounds, "i1");
    expect(c).toHaveLength(1);
    expect(c[0].label).toContain("ويتفق معه عدّ التأكيد 1");
    expect(ownerChoices([], "i1")).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { lineTransferEffects, lineTransferLabel, lineTransferProblem, otherCountNote, type LineTransferPreview } from "./countLineTransfer";

const p: LineTransferPreview = {
  direction: "in", difference: 4, max_qty: 4, sender_now: 71, sender_on_day: 71, unit_cost: 3825,
  other_name: "معرض سكة تلة", other_count: true, other_line: { system: 71, actual: 1 },
};
const f = { otherBranch: "b2", qty: 2, date: "2026-12-15", reason: "أُخذت ولم تُسجَّل", today: "2026-12-17" };

describe("count line transfer", () => {
  it("names the action by the sign of the difference", () => {
    expect(lineTransferLabel(4)).toBe("تحويل من فرع");
    expect(lineTransferLabel(-3)).toBe("تحويل لفرع");
  });

  it("is ready when everything is filled within the limits", () => {
    expect(lineTransferProblem(f, p)).toBeNull();
  });

  it("blocks in the order the window is filled", () => {
    expect(lineTransferProblem({ ...f, otherBranch: "" }, p)).toBe("اختر الفرع");
    expect(lineTransferProblem(f, null)).toMatch(/جارٍ/);
    expect(lineTransferProblem({ ...f, date: "2026-12-18" }, p)).toMatch(/المستقبل/);
    expect(lineTransferProblem({ ...f, qty: 0 }, p)).toBe("اكتب الكمية");
    expect(lineTransferProblem({ ...f, qty: 1.5 }, p)).toBe("اكتب الكمية");
    expect(lineTransferProblem({ ...f, qty: 5 }, p)).toMatch(/أكبر من الفرق \(4\)/);
    expect(lineTransferProblem({ ...f, reason: "  " }, p)).toBe("اكتب السبب");
  });

  it("refuses more than the sender had on the day", () => {
    const short = { ...p, max_qty: 1, sender_on_day: 1 };
    expect(lineTransferProblem(f, short)).toMatch(/«معرض سكة تلة» لا يكفي — المتاح 1/);
    expect(lineTransferProblem(f, { ...short, direction: "out", difference: -4 })).toMatch(/هذا الفرع لا يكفي/);
  });

  const money = (n: number) => n.toLocaleString("en-US");
  it("shows both counts after the transfer", () => {
    const rows = lineTransferEffects(p, 2, "معرض عبدالمنعم", money);
    expect(rows[0]).toEqual({ label: "رصيد «معرض سكة تلة» في المخزن", before: "71", after: "69" });
    expect(rows[1]).toEqual({ label: "فرق جرد «معرض عبدالمنعم»", before: "+4", after: "+2" });
    expect(rows[2]).toEqual({ label: "فرق جرد «معرض سكة تلة»", before: "-70", after: "-68" });
    expect(rows[3]).toEqual({ label: "قيمة التحويل", before: "2 × 3,825", after: "7,650" });
    expect(otherCountNote(p)).toMatch(/أيضًا/);
  });

  it("a shortage line sends from this branch; no open count on the other side", () => {
    const q = { ...p, other_count: false, other_line: null, direction: "out" as const, difference: -3, sender_now: 5 };
    const rows = lineTransferEffects(q, 3, "شلبى", money);
    expect(rows[0]).toEqual({ label: "رصيد «شلبى» في المخزن", before: "5", after: "2" });
    expect(rows[1].after).toBe("0");
    expect(rows).toHaveLength(3);
    expect(otherCountNote(q)).toMatch(/ليس له جرد مفتوح/);
  });
});

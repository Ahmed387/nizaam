import { describe, expect, it } from "vitest";
import { movedEmployeeText, normMoved, provisionalNet, provisionalSplit, reopenDoneText, reopenWarning, waitedText, type ProvisionalCount } from "./countProvisional";

const p: ProvisionalCount = { id: "s1", branch_id: "b1", branch: "سكة تلة", provisional_at: "2026-12-10T10:00:00Z", approved_at: "2026-12-10T10:00:00Z", items: 38, shortage: 188068.55, surplus: 184210.3, sold_after: 0 };

describe("provisional count settlement", () => {
  it("net on the profit = surplus − shortage", () => {
    expect(provisionalNet(p)).toBe(-3858.25);
    expect(provisionalNet({ shortage: 0, surplus: 6280.1 })).toBe(6280.1);
  });
  it("says how long it has waited", () => {
    const at = (iso: string) => waitedText("2026-12-10T10:00:00Z", new Date(iso));
    expect(at("2026-12-10T10:00:30Z")).toBe("الآن");
    expect(at("2026-12-10T10:25:00Z")).toBe("منذ 25 دقيقة");
    expect(at("2026-12-10T12:10:00Z")).toBe("منذ ساعتين");
    expect(at("2026-12-11T10:10:00Z")).toBe("منذ يوم");
    expect(at("2026-12-13T12:00:00Z")).toBe("منذ 3 يومًا");
  });
  it("«تعديل الجرد» warns only when items were sold after the settlement", () => {
    expect(reopenWarning(p)).not.toContain("بالسالب");
    expect(reopenWarning({ ...p, sold_after: 2 })).toContain("2 صنف منها بِيع منه بعد التسوية");
  });
  it("after «تعديل الجرد» the items below zero are named", () => {
    expect(reopenDoneText({ session: "s1", items: 38, reverted_value: 1, negative: [] })).toBe("رجعت التسوية (38 صنف) وفُتح الجرد للتعديل");
    expect(reopenDoneText({ session: "s1", items: 38, reverted_value: 1, negative: [{ product_id: "x", name: "شاشة 32", quantity: -1 }] })).toContain("شاشة 32 (-1)");
  });
});

describe("على مَن يقع الفرق (0379) في التسوية المؤقتة", () => {
  // the production trial on شلبى (rolled back): prior for the branch, one item an advance, one a penalty, one the year
  const p = { shortage: 289594.37, surplus: 88800, moved: normMoved({ prior_short: 198282.17, prior_surplus: 88800,
    employees: [{ name: "ا/محمد طه", mode: "advance", amount: 63156, doc: "SJ-0001", monthly: 1000 }, { name: "محمد قاسم", mode: "penalty", amount: 17584.64, doc: "SJ-0002", monthly: null }] }) };
  it("only the year's own items stay on this year's profit", () => {
    expect(provisionalNet(p)).toBe(-10571.56);
    const s = provisionalSplit(p);
    expect(s.prior).toBe(-109482.17);
    expect(s.moved).toBe(true);
    expect(s.employees).toHaveLength(2);
  });
  it("an old answer without «moved» is all on the year", () => {
    expect(provisionalNet({ shortage: 100, surplus: 40 })).toBe(-60);
    expect(provisionalSplit({ shortage: 100, surplus: 40, moved: normMoved(null) }).moved).toBe(false);
  });
  it("says each employee's document", () => {
    const money = (n: number) => n.toLocaleString("en-US");
    expect(movedEmployeeText(p.moved.employees[0], money)).toBe("ا/محمد طه — سلفة SJ-0001: 63,156 (1,000 شهريًا)");
    expect(movedEmployeeText(p.moved.employees[1], money)).toBe("محمد قاسم — جزاء SJ-0002: 17,584.64 مرة واحدة");
  });
  it("«تعديل الجرد» warns that the documents are cancelled", () => {
    const w = reopenWarning({ id: "s", branch_id: "b", branch: "شلبى", provisional_at: "", approved_at: null, items: 3, shortage: 1, surplus: 0, sold_after: 0, moved: p.moved });
    expect(w).toContain("وتُلغى سندات عجز الجرد على الموظفين (SJ-0001، SJ-0002)");
  });
});

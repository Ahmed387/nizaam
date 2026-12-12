import { describe, expect, it } from "vitest";
import { provisionalNet, reopenDoneText, reopenWarning, waitedText, type ProvisionalCount } from "./countProvisional";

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

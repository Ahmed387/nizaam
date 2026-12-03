import { describe, expect, it } from "vitest";
import { limitBind } from "@/components/treasury/AccountLimits";
import { parseBasis, usageFor } from "./vesselAvailable";

// رقم محمود علاء: الحد اليومي 60,000 — الموبايل فيه 150,000 — نصيب عبدالمنعم 50,000
const u = { id: "a", payment_method: "vodafone", holder_name: "م", account_number: "0", is_active: true,
  daily_limit: 60000, monthly_limit: null, sent_today: 0, sent_month: 0, balance: 150000 };

describe("«المتاح للإرسال» من الإعدادات", () => {
  it("الاختيار المحفوظ، وأي قيمة غريبة = الحد فقط", () => {
    expect(parseBasis("branch")).toBe("branch");
    expect(parseBasis("company")).toBe("company");
    expect(parseBasis({ basis: "branch" })).toBe("branch");
    expect(parseBasis(undefined)).toBe("limit");
    expect(parseBasis("x")).toBe("limit");
  });

  it("الحد فقط = 60,000 حتى لو الرقم لسه ما اتوزعش (رصيده صفر)", () => {
    expect(limitBind(usageFor(u, "limit", 0)!).left).toBe(60000);
    expect(limitBind(usageFor({ ...u, balance: 0 }, "limit", 0)!).left).toBe(60000);
  });

  it("رصيد الرقم كله = الأقل بين الحد و150,000", () => {
    expect(limitBind(usageFor(u, "company", 50000)!)).toMatchObject({ left: 60000, by: "day" });
    expect(limitBind(usageFor({ ...u, balance: 0 }, "company", 0)!)).toMatchObject({ left: 0, note: "رصيد الرقم في كل الفروع صفر — لا يمكن الإرسال منه" });
  });

  it("نصيب الفرع = 50,000", () => {
    expect(limitBind(usageFor(u, "branch", 50000)!)).toMatchObject({ left: 50000, by: "balance", note: "رصيد الرقم في هذا الفرع هو الحاكم (50,000)" });
  });
});

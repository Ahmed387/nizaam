import { describe, expect, it } from "vitest";
import { pickReason } from "./cancelReasons";

describe("pickReason", () => {
  it("fills an empty box", () => expect(pickReason("", "تسجيل مكرر")).toBe("تسجيل مكرر"));
  it("swaps the reason already chosen and keeps the details", () => {
    expect(pickReason("خطأ في المبلغ — اتكتب 1,000 بدل 100", "حساب خطأ")).toBe("حساب خطأ — اتكتب 1,000 بدل 100");
    expect(pickReason("خطأ في المبلغ", "تاريخ خطأ")).toBe("تاريخ خطأ");
  });
  it("puts the reason before words typed by hand", () => expect(pickReason("العميل اتصل", "تراجع العميل")).toBe("تراجع العميل — العميل اتصل"));
});

import { REJECT_REASONS } from "./cancelReasons";
describe("pickReason with another list", () => {
  it("swaps a leading reject reason", () => {
    expect(pickReason("طلب مكرر — من أمس", "بيانات ناقصة", REJECT_REASONS)).toBe("بيانات ناقصة — من أمس");
    expect(pickReason("", "لم تصل الفلوس", REJECT_REASONS)).toBe("لم تصل الفلوس");
  });
});

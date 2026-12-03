import { describe, it, expect } from "vitest";
import { hiddenFrom, accountShown, NO_HIDDEN } from "./voucherAccountHide";

describe("تصنيفات لا يظهر فيها اسم الحساب (owner 2026-12-03)", () => {
  const cats = [{ id: "c1", name: "11- نقل و مواصلات" }, { id: "c2", name: "مدفوعات موردين" }];
  const h = hiddenFrom(["c1"], cats);
  it("a voucher of a chosen category shows no account name (by id or by the till row's category name)", () => {
    expect(accountShown("تاكسي لمحمد", h, "c1")).toBeNull();
    expect(accountShown("تاكسي لمحمد", h, null, "11- نقل و مواصلات")).toBeNull();
  });
  it("other categories keep it", () => {
    expect(accountShown("مورد عام", h, "c2", "مدفوعات موردين")).toBe("مورد عام");
    expect(accountShown("مورد عام", NO_HIDDEN, "c1")).toBe("مورد عام");
  });
});

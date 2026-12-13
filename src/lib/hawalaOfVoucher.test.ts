import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { hawalaShape, hawalaVoucherLine } from "./hawalaOfVoucher";

describe("hawala of a voucher (owner 2026-12-13, choice أ)", () => {
  const t = { id: "t1", transfer_number: "HW00029", amount: "25000", branch_id: "b1", from_voucher_id: "r1", to_voucher_id: "p1" };
  it("lists both vouchers, the receipt (from) first, whatever order they came in", () => {
    const h = hawalaShape(t, [
      { id: "p1", voucher_number: "PV-9802", type: "payment", party_name: "مورد عام" },
      { id: "r1", voucher_number: "RV-8042", type: "receipt", party_name: "جارى" },
    ]);
    expect(h.number).toBe("HW00029");
    expect(h.amount).toBe(25000);
    expect(h.vouchers.map((v) => v.number)).toEqual(["RV-8042", "PV-9802"]);
  });
  it("names each voucher by its kind and account", () => {
    expect(hawalaVoucherLine({ id: "r1", number: "RV-8042", type: "receipt", party: "جارى" })).toBe("سند قبض RV-8042 — جارى");
    expect(hawalaVoucherLine({ id: "p1", number: "PV-9802", type: "payment", party: null })).toBe("سند صرف PV-9802");
  });
});

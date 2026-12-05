import { describe, expect, it } from "vitest";
import { voucherEditRoute } from "./voucherEditRoute";

const links = (m: Record<string, any>) => async (ids: (string | null | undefined)[]) => new Map(ids.filter(Boolean).map((id) => [id as string, m[id as string]]).filter(([, v]) => v) as [string, any][]);

describe("where «تعديل السند» goes", () => {
  it("a manual voucher opens its own form", async () => {
    expect(await voucherEditRoute({ source: "manual", branch_id: "b", treasury_id: "t" }, links({}))).toEqual({ kind: "manual" });
  });
  it("RV-7853 (payment of IN48396) opens the invoice", async () => {
    const r = await voucherEditRoute({ source: "system", branch_id: "b1", treasury_id: "t1" },
      links({ t1: { src_type: "sale", src_id: "inv1", src_number: "IN48396" } }));
    expect(r).toEqual({ kind: "source", path: "/branch/b1/sales/inv1", message: expect.stringContaining("IN48396") });
  });
  it("a system voucher with no document (transfer / count) is not edited by hand", async () => {
    expect((await voucherEditRoute({ source: "system", branch_id: "b", treasury_id: "t2" }, links({}))).kind).toBe("blocked");
  });
  it("a «حوالة» voucher never moves alone", async () => {
    expect((await voucherEditRoute({ source: "manual", payment_method: "hawala", branch_id: "b", treasury_id: "t" }, links({}))).kind).toBe("blocked");
  });
});

import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
const chain: any = new Proxy(function () {}, {
  get: (_t, k) => k === "then" ? (res: any) => res({ data: null, error: null }) : chain,
  apply: () => chain,
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => chain, rpc: () => chain, storage: { from: () => chain }, auth: { getUser: async () => ({ data: { user: null } }) }, channel: () => chain, removeChannel: () => {} } }));
const AUTH = ({ user: { id: "u" }, profile: { name: "x" }, branches: [{ id: "b", name: "فرع" }], roles: ["owner"], isOwner: true, hasPermission: () => true });
vi.mock("@/contexts/AuthContext", async (o) => ({ ...(await o() as any), useAuth: () => AUTH, useAuthMaybe: () => AUTH }));
vi.mock("@/lib/vouchers", async (o) => ({ ...(await o() as any), fetchVoucherCategories: async () => [{ id: "c", name: "مدفوعات لعملاء", type: "payment", is_active: true }] }));
import { VoucherDialog } from "@/components/VoucherDialog";

// owner 2026-12-17: PV-9691 (vodafone) opened in «تعديل» as «نقدي» — the fee sync of the picker wrote its empty first value back
describe("voucher edit window", () => {
  it("opens with the saved vessel and its numbers", async () => {
    const v: any = { id: "v1", voucher_number: "PV-9691", type: "payment", status: "active", category_id: "c", amount: 900, fee_amount: 0, payment_method: "vodafone",
      transferred_to: "01003140824", transferred_from: "01066565891", party_type: "customer", party_id: "p", party_name: "محمد", voucher_date: "2026-12-09", branch_id: "b", treasury_id: "t" };
    render(<VoucherDialog open onOpenChange={() => {}} branchId="b" type="payment" editingVoucher={v} />);
    await new Promise((r) => setTimeout(r, 800));
    const txt = document.body.textContent ?? "";
    expect(/المستلِم|حسابنا/.test(txt)).toBe(true);
    const vals = Array.from(document.querySelectorAll("input")).map((i) => (i as HTMLInputElement).value);
    expect(vals.join(" ")).toContain("01003140824");
  });
});

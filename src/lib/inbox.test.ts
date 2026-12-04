import { describe, it, expect } from "vitest";
import { inboxVisible, firstCat, inboxTotal, outStatus, type InboxWho } from "./inbox";

const who = (o: Partial<InboxWho> = {}, keys: string[] = []): InboxWho => ({
  isOwner: false, isAdmin: false, isBranchManager: false, can: (k) => keys.includes(k), stockBranches: [], moneyBranches: [], ...o,
});

describe("صندوق الوارد — each person sees only his remit", () => {
  it("the owner decides every kind", () => {
    const v = inboxVisible(who({ isOwner: true, isAdmin: true, stockBranches: ["b"], moneyBranches: ["b"], sendGoodsBranches: ["b"], sendMoneyBranches: ["b"] },
      ["admin_approvals_requests.view", "admin_approvals_discounts.view", "admin_approvals_advances.view"]));
    expect(Object.values(v).every(Boolean)).toBe(true);
  });
  it("a warehouse man with the receive switch sees only «استلام بضاعة»", () => {
    const v = inboxVisible(who({ stockBranches: ["shalaby"] }));
    expect(Object.entries(v).filter(([, on]) => on).map(([k]) => k)).toEqual(["stock_in"]);
  });
  it("a cashier with no receive switch sees nothing", () => {
    expect(Object.values(inboxVisible(who())).some(Boolean)).toBe(false);
  });
  it("a branch manager decides discounts and payment voids of his branch, not documents or below cost", () => {
    const v = inboxVisible(who({ isBranchManager: true }));
    expect(v.discounts && v.voids).toBe(true);
    expect(v.docs || v.below_cost || v.shift_diffs).toBe(false);
  });
});

describe("«طلبات من الفروع» (0321)", () => {
  it("whoever may send goods or money from a branch answers what other branches ask of it", () => {
    expect(inboxVisible(who({ sendGoodsBranches: ["shalaby"] })).branch_requests).toBe(true);
    expect(inboxVisible(who({ sendMoneyBranches: ["sekka"] })).branch_requests).toBe(true);
    expect(inboxVisible(who({ stockBranches: ["sekka"] })).branch_requests).toBe(false);
  });
});

describe("opening kind and the red number", () => {
  const v = inboxVisible(who({ isOwner: true, stockBranches: ["b"] }, ["admin_approvals_requests.view"]));
  it("opens on the first kind with something waiting", () => {
    expect(firstCat(v, { docs: 0, stock_in: 2 })).toBe("stock_in");
    expect(firstCat(v, {})).toBe("docs");
  });
  it("counts only the kinds he sees", () => {
    expect(inboxTotal(v, { docs: 10, stock_in: 2, advances: 5 })).toBe(12);
  });
});

describe("«الصادر» states", () => {
  it("transfers", () => {
    expect(outStatus("stock", { status: "pending" })).toBe("pending");
    expect(outStatus("stock", { status: "confirmed" })).toBe("approved");
    expect(outStatus("money", { acknowledged_at: null })).toBe("pending");
    expect(outStatus("money", { rejected_at: "x" })).toBe("rejected");
  });
  it("requests", () => {
    expect(outStatus("approval", { status: "pending" })).toBe("pending");
    expect(outStatus("discount", { status: "expired" })).toBe("rejected");
    expect(outStatus("advance", { status: "pending_admin" })).toBe("pending");
    expect(outStatus("advance", { status: "approved" })).toBe("approved");
  });
});

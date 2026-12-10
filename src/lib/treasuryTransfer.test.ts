import { describe, expect, it } from "vitest";
import { receiveSplit } from "./treasuryTransfer";

describe("money transfer between branches (0140)", () => {
  it("full receipt: nothing goes back", () => {
    expect(receiveSplit(50000, 50000)).toEqual({ received: 50000, returned: 0, error: null, needsNote: false });
  });
  it("partial: the difference goes back and needs a reason", () => {
    expect(receiveSplit(50000, 48000).returned).toBe(2000);
    expect(receiveSplit(50000, 48000).error).toBe("اكتب سبب الفرق");
    expect(receiveSplit(50000, 48000, "ناقص 2000").error).toBeNull();
  });
  it("refusal = receive 0, all back", () => {
    expect(receiveSplit(1000, 0, "خطأ").returned).toBe(1000);
  });
  it("more than was sent is refused", () => {
    expect(receiveSplit(1000, 1200).error).not.toBeNull();
  });
});

import { moneyTransferState, needsOwnerApproval, receiverCanAct, senderCanChange } from "./treasuryTransfer";
describe("money transfer states (0285)", () => {
  it("waiting for the owner: the sender may change it, the receiver may not act", () => {
    const r = { approval_status: "waiting" };
    expect(moneyTransferState(r)).toBe("waiting");
    expect(senderCanChange(r)).toBe(true);
    expect(receiverCanAct(r)).toBe(false);
  });
  it("cancelled wins over everything", () => {
    expect(moneyTransferState({ cancelled_at: "x", approval_status: "approved" })).toBe("cancelled");
    expect(senderCanChange({ cancelled_at: "x" })).toBe(false);
  });
  it("received: nobody changes it", () => {
    const r = { approval_status: "approved", acknowledged_at: "x" };
    expect(moneyTransferState(r)).toBe("confirmed");
    expect(senderCanChange(r)).toBe(false);
    expect(receiverCanAct(r)).toBe(false);
  });
  it("refused by the owner", () => expect(moneyTransferState({ approval_status: "refused" })).toBe("refused"));
  it("approval limit", () => {
    expect(needsOwnerApproval(1500, 1000, false)).toBe(true);
    expect(needsOwnerApproval(1500, 1000, true)).toBe(false);
    expect(needsOwnerApproval(1500, 0, false)).toBe(false);
    expect(needsOwnerApproval(1000, 1000, false)).toBe(false);
  });
});

import { sameAccountTransfer } from "./treasuryTransfer";
describe("تحويل لفرع على نفس رقم الحساب (0317)", () => {
  it("the same number on both sides, whatever the spacing", () => {
    expect(sameAccountTransfer("01066565891", "01066565891")).toBe(true);
    expect(sameAccountTransfer("0106 656 5891", "01066565891")).toBe(true);
    expect(sameAccountTransfer("01066565891", "01032890092")).toBe(false);
    expect(sameAccountTransfer("", "")).toBe(false);
    expect(sameAccountTransfer(null, "01066565891")).toBe(false);
  });
});

import { canCancelTransfer, transferEditMode, transferEditDiff, graceLeft } from "./treasuryTransfer";
describe("تعديل / إلغاء التحويل بعد الاستلام (0359)", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const got = (minsAgo: number) => ({ acknowledged_at: new Date(now.getTime() - minsAgo * 60000).toISOString() });
  it("before receipt: the sender edits directly", () => {
    expect(transferEditMode({}, { isOwner: false, graceHours: 2, now })).toBe("direct");
    expect(transferEditMode({ approval_status: "waiting" }, { isOwner: false, graceHours: 2, now })).toBe("direct");
  });
  it("after receipt, inside the grace: a request", () => {
    expect(transferEditMode(got(30), { isOwner: false, graceHours: 2, now })).toBe("request");
    expect(graceLeft(got(30), 2, now)).toBe(90);
  });
  it("after the grace: owner only", () => {
    expect(transferEditMode(got(121), { isOwner: false, graceHours: 2, now })).toBe("owner_only");
    expect(graceLeft(got(121), 2, now)).toBe(0);
  });
  it("the owner always edits directly", () => {
    expect(transferEditMode(got(5000), { isOwner: true, graceHours: 2, now })).toBe("direct");
  });
  it("cancelled / rejected / refused: nothing", () => {
    for (const r of [{ cancelled_at: "x" }, { rejected_at: "x" }, { approval_status: "refused" }])
      expect(transferEditMode(r, { isOwner: true, graceHours: 2, now })).toBe("none");
  });
  it("cancel after receipt is the owner's", () => {
    expect(canCancelTransfer(got(5), false)).toBe(false);
    expect(canCancelTransfer(got(5), true)).toBe(true);
    expect(canCancelTransfer({}, false)).toBe(true);
    expect(canCancelTransfer({ cancelled_at: "x" }, true)).toBe(false);
  });
  it("before → after lines, only what changed", () => {
    const d = transferEditDiff(
      { amount: 20000, fee: 0, method: "cash", to_branch: "a", note: "x", date: "2026-12-09" },
      { amount: 18000, fee: 0, method: "cash", to_branch: "b", note: "x", date: "2026-12-09" },
      { branchName: (id) => ({ a: "شلبى", b: "سكة" } as Record<string, string>)[id] ?? id, vesselName: (m) => m },
    );
    expect(d).toEqual([
      { label: "المبلغ", before: "20,000.00", after: "18,000.00" },
      { label: "إلى فرع", before: "شلبى", after: "سكة" },
    ]);
  });
});

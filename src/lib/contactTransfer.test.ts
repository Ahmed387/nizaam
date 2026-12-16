import { describe, expect, it } from "vitest";
import { defaultSide, sidesOf, transferEffect, transferProblem } from "./contactTransfer";

const ok = { fromId: "a", toId: "b", amount: "1000", date: "2026-12-05", time: "" };

describe("contact transfer", () => {
  it("offers both sides only to an account that is customer and supplier", () => {
    expect(sidesOf("customer")).toEqual(["customer"]);
    expect(sidesOf("supplier")).toEqual(["supplier"]);
    expect(sidesOf("both")).toEqual(["customer", "supplier"]);
  });

  it("defaults to «a customer paid a supplier»", () => {
    expect(defaultSide("both", "from")).toBe("customer");
    expect(defaultSide("both", "to")).toBe("supplier");
    expect(defaultSide("supplier", "from")).toBe("supplier");
    expect(defaultSide("customer", "to")).toBe("customer");
  });

  it("refuses a missing account, the same account twice, no amount and a future moment", () => {
    expect(transferProblem({ ...ok, fromId: null }, "2026-12-05", "15:00")).toMatch("المُحوِّل");
    expect(transferProblem({ ...ok, toId: "a" }, "2026-12-05", "15:00")).toMatch("مختلفين");
    expect(transferProblem({ ...ok, amount: "0" }, "2026-12-05", "15:00")).toMatch("المبلغ");
    expect(transferProblem({ ...ok, date: "2026-12-06" }, "2026-12-05", "15:00")).toMatch("لم يأتِ");
    expect(transferProblem({ ...ok, time: "16:00" }, "2026-12-05", "15:00")).toMatch("الساعة");
    expect(transferProblem({ ...ok, date: "2025-12-31" }, "2026-12-05", "15:00")).toMatch("2026");
  });

  it("accepts Arabic digits and a past hour", () => {
    expect(transferProblem({ ...ok, amount: "١٬٠٠٠".replace("٬", ""), time: "14:30" }, "2026-12-05", "15:00")).toBeNull();
  });

  it("customer who owes 5,000 pays a supplier we owe 20,000: both drop by the amount", () => {
    // screen net: − = مدين (he owes us), + = دائن (we owe him)
    const e = transferEffect(-5000, 20000, 3000);
    expect(e.fromAfter).toBe(-2000); // he now owes 2,000
    expect(e.toAfter).toBe(17000);   // we now owe 17,000
  });
});

describe("payment method of the transfer (owner 2026-12-05)", () => {
  it("the method is required; the numbers are optional", () => {
    const d = { fromId: "a", toId: "b", amount: "100", date: "2026-12-05", time: "" };
    expect(transferProblem({ ...d, method: "" }, "2026-12-05", "17:00")).toMatch("طريقة الدفع");
    expect(transferProblem({ ...d, method: "vodafone" }, "2026-12-05", "17:00")).toBeNull();
    expect(transferProblem({ ...d, method: "cash" }, "2026-12-05", "17:00")).toBeNull();
  });
});


import { hawalaState, hawalaInView, HAWALA_STATE_LABEL } from "./contactTransfer";
describe("تابة «حوالات بين الحسابات» (owner «تمام ونفذ» 2026-12-10)", () => {
  it("state of a hawala", () => {
    expect(hawalaState({ status: "active", approval_status: "approved" })).toBe("done");
    expect(hawalaState({ status: "active", approval_status: null })).toBe("done");
    expect(hawalaState({ status: "active", approval_status: "pending" })).toBe("waiting");
    expect(hawalaState({ status: "active", approval_status: "rejected" })).toBe("rejected");
    expect(hawalaState({ status: "cancelled", approval_status: "approved" })).toBe("cancelled");
    expect(HAWALA_STATE_LABEL.done).toBe("تمت");
  });
  it("«الحركات الملغاة» = cancelled or refused; «النشطة» = the rest", () => {
    expect(hawalaInView({ status: "cancelled" }, "cancelled")).toBe(true);
    expect(hawalaInView({ status: "active", approval_status: "rejected" }, "cancelled")).toBe(true);
    expect(hawalaInView({ status: "active", approval_status: "pending" }, "active")).toBe(true);
    expect(hawalaInView({ status: "cancelled" }, "active")).toBe(false);
  });
});

import { branchChoices, branchProblem, requestBranch } from "./contactTransfer";
describe("one hawala screen — the branch of each account (owner 2026-12-13)", () => {
  const nets = [{ id: "s", name: "سكة تلة", net: 25000 }, { id: "sh", name: "شلبى", net: -3000 }, { id: "a", name: "عبدالمنعم", net: 0 }];
  it("several branches with a balance → all of them, to pick from", () => {
    expect(branchChoices(nets, "s").map((b) => b.id)).toEqual(["s", "sh"]);
  });
  it("one branch with a balance → that one only", () => {
    expect(branchChoices([{ id: "s", name: "سكة", net: 0 }, { id: "a", name: "ع", net: 50 }], "s").map((b) => b.id)).toEqual(["a"]);
  });
  it("no balance anywhere → his home branch", () => {
    expect(branchChoices([{ id: "s", name: "سكة", net: 0 }, { id: "a", name: "ع", net: 0 }], "a")).toEqual([{ id: "a", name: "ع", net: 0 }]);
  });
  it("a branch we may not read (net null) does not drop the account: his home branch stays a choice (2026-12-16)", () => {
    const n = [{ id: "s", name: "سكة", net: null }, { id: "sh", name: "شلبى", net: 0 }];
    expect(branchChoices(n, "s")).toEqual([{ id: "s", name: "سكة", net: null }]);
    expect(branchChoices([{ id: "s", name: "سكة", net: null }, { id: "sh", name: "شلبى", net: 500 }], "s").map((b) => b.id)).toEqual(["sh", "s"]);
    expect(branchChoices([{ id: "s", name: "سكة", net: null }, { id: "sh", name: "شلبى", net: 0 }], "sh")).toEqual([{ id: "sh", name: "شلبى", net: 0 }]);
  });
  it("the request is ours when one of the two branches is ours; else the owner's from the payer's branch", () => {
    expect(requestBranch("s", "s", "sh", false)).toBe("s");
    expect(requestBranch("s", "sh", "s", false)).toBe("s");
    expect(requestBranch("s", "sh", "a", true)).toBe("sh");
    expect(requestBranch("s", "sh", "a", false)).toBeNull();
  });
  it("a chosen-for-him branch must be confirmed before saving", () => {
    const base = { fromId: "f", toId: "t", fromBr: "s", toBr: "s", fromOk: true, toOk: false, current: "s", currentName: "سكة", isOwner: false };
    expect(branchProblem(base)).toBe("أكّد فرع الحساب المستلِم");
    expect(branchProblem({ ...base, toOk: true })).toBeNull();
    expect(branchProblem({ ...base, toBr: null })).toBe("اختر فرع الحساب المستلِم");
    expect(branchProblem({ ...base, fromBr: "sh", toBr: "a", toOk: true })).toMatch(/لازم يكون فرعك/);
  });
});

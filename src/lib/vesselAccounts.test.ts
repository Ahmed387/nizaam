import { describe, it, expect } from "vitest";
import { accountKey, accountOfNumber, activeAccountsOf, allowedNow, usedPct, vesselAccountError, receiveAllowedNow, limitValue, limitRowsToSave, type VesselAccount } from "./vesselAccounts";

const acc = (p: Partial<VesselAccount>): VesselAccount => ({
  id: p.id ?? "1", payment_method: p.payment_method ?? "vodafone", employee_id: null,
  holder_name: p.holder_name ?? "أحمد", account_number: p.account_number ?? "01012345678", is_active: p.is_active ?? true,
});

describe("vessel accounts", () => {
  it("normalises numbers like the server", () => {
    expect(accountKey("010 1234-5678")).toBe("01012345678");
    expect(accountKey("٠١٠١٢٣٤٥٦٧٨")).toBe("01012345678");
    expect(accountKey("EG12 ABC")).toBe("eg12abc");
    expect(accountKey(null)).toBe("");
  });
  it("lists only the active accounts of one vessel", () => {
    const l = [acc({ id: "1" }), acc({ id: "2", is_active: false }), acc({ id: "3", payment_method: "instapay" })];
    expect(activeAccountsOf("vodafone", l).map((a) => a.id)).toEqual(["1"]);
    expect(accountOfNumber("vodafone", "٠١٠-١٢٣٤٥٦٧٨", l)?.id).toBe("1");
  });
  it("0339: a branch never lists a number dedicated to another branch; shared numbers show everywhere", () => {
    const l = [acc({ id: "shared" }), { ...acc({ id: "shalaby" }), branch_id: "B-shalaby" }, { ...acc({ id: "sekka" }), branch_id: "B-sekka" }];
    expect(activeAccountsOf("vodafone", l, "B-shalaby").map((a) => a.id)).toEqual(["shared", "shalaby"]);
    expect(activeAccountsOf("vodafone", l, "B-sekka").map((a) => a.id)).toEqual(["shared", "sekka"]);
    expect(activeAccountsOf("vodafone", l).map((a) => a.id)).toEqual(["shared", "shalaby", "sekka"]); // no branch: every number
  });
  it("requires one of the vessel's accounts when it has some", () => {
    const l = [acc({})];
    expect(vesselAccountError({ method: "vodafone", transfer_to_account: "01012345678" }, l)).toBeNull();
    expect(vesselAccountError({ method: "vodafone", transfer_from_account: "010 1234 5678" }, l)).toBeNull();
    expect(vesselAccountError({ method: "vodafone", transfer_to_account: "0109" }, l)).not.toBeNull();
    expect(vesselAccountError({ method: "instapay", transfer_to_account: "x" }, l)).toBeNull();
  });
  it("works out what can still be sent", () => {
    expect(allowedNow({ daily_limit: 60000, monthly_limit: 200000, sent_today: 50000, sent_month: 100000 })).toBe(10000);
    expect(allowedNow({ daily_limit: 60000, monthly_limit: 200000, sent_today: 0, sent_month: 195000 })).toBe(5000);
    expect(allowedNow({ daily_limit: 100, monthly_limit: null, sent_today: 150, sent_month: 0 })).toBe(0);
    expect(allowedNow({ daily_limit: null, monthly_limit: null, sent_today: 5, sent_month: 5 })).toBeNull();
    expect(usedPct(30000, 60000)).toBe(50);
    expect(usedPct(90000, 60000)).toBe(100);
    expect(usedPct(5, null)).toBeNull();
  });
});

describe("0329 receiving limits and the owner's editor", () => {
  const u = (o: Record<string, unknown> = {}) => ({ id: "a1", payment_method: "vodafone", holder_name: "رقم الفرع", account_number: "010", is_active: true,
    daily_limit: 60000, monthly_limit: 200000, sent_today: 0, sent_month: 0, balance: null,
    daily_receive_limit: null, monthly_receive_limit: null, received_today: 0, received_month: 0, sent_before: 0, received_before: 0, ...o }) as any;

  it("what can still be received: the smaller of the two limits, none = no limit", () => {
    expect(receiveAllowedNow(u())).toBeNull();
    expect(receiveAllowedNow(u({ daily_receive_limit: 10000, monthly_receive_limit: 50000, received_today: 2500, received_month: 45000 }))).toBe(5000);
    expect(receiveAllowedNow(u({ monthly_receive_limit: 5000, received_month: 35602 }))).toBe(0);
  });

  it("typed values: empty limit = no limit, empty «before» = 0, Arabic digits and commas read, minus refused", () => {
    expect(limitValue("daily_limit", "")).toBeNull();
    expect(limitValue("sent_before", " ")).toBe(0);
    expect(limitValue("monthly_receive_limit", "٢٠٠,٠٠٠")).toBe(200000);
    expect(limitValue("received_before", "-5")).toBe("bad");
    expect(limitValue("daily_limit", "abc")).toBe("bad");
  });

  it("only changed numbers are sent, with only the changed fields", () => {
    const list = [u(), u({ id: "a2", holder_name: "رقم المالك" })];
    const { rows, problems } = limitRowsToSave(list, { a1: { daily_limit: "60000", monthly_receive_limit: "300000", received_before: "4500" }, a2: { daily_limit: "60,000" } });
    expect(problems).toEqual([]);
    expect(rows).toEqual([{ id: "a1", monthly_receive_limit: 300000, received_before: 4500 }]);
  });

  it("a daily limit above the monthly one is a problem; clearing a limit sends null", () => {
    const { rows, problems } = limitRowsToSave([u()], { a1: { daily_receive_limit: "9000", monthly_receive_limit: "5000", monthly_limit: "" } });
    expect(problems.join()).toMatch(/حد الاستلام اليومي أكبر من الشهري/);
    expect(rows[0]).toMatchObject({ monthly_limit: null });
  });
});

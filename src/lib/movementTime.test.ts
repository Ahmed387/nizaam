import { describe, it, expect } from "vitest";
import { cairoNowTime, moveTimeProblem, moveTimeText, moveTimeValue } from "./movementTime";
import { cairoDayTime, countMoveOf, countNumberOfVoucher, moveDiffLines } from "./vesselCount";

describe("0328 movement time", () => {
  it("shows a moment's hour in Cairo", () => {
    expect(moveTimeValue("2026-12-03T14:00:00Z")).toBe("16:00");
    expect(moveTimeText("2026-12-03T14:00:00Z")).toMatch(/م/);
    expect(moveTimeText(null)).toBe("");
  });
  it("refuses an hour that has not come yet today, accepts any hour of an old day", () => {
    expect(moveTimeProblem("2026-12-05", "10:00", "2026-12-05", "09:30")).toBe("هذه الساعة لم تأتِ بعد");
    expect(moveTimeProblem("2026-12-05", "09:00", "2026-12-05", "09:30")).toBeNull();
    expect(moveTimeProblem("2026-12-03", "23:00", "2026-12-05", "09:30")).toBeNull();
    expect(moveTimeProblem("2026-12-03", "", "2026-12-05", "09:30")).toBeNull();
    expect(cairoNowTime(new Date("2026-12-05T07:15:00Z"))).toBe("09:15");
  });
});

describe("0328 count edit place", () => {
  const old = { method: "vodafone", at: "2026-12-01T21:59:59Z", date: "2026-12-01" }; // 1/12 23:59:59 Cairo
  it("reads the count's own day and hour", () => {
    expect(cairoDayTime(old.at)).toEqual({ day: "2026-12-01", time: "23:59" });
  });
  it("same vessel, day and hour → nothing moves (the old «في النظام» stays)", () => {
    expect(countMoveOf(old, { method: "vodafone", day: "2026-12-01", time: "23:59" })).toBeNull();
  });
  it("another day / hour / vessel → the new place", () => {
    expect(countMoveOf(old, { method: "vodafone", day: "2026-12-03", time: "16:00" })).toEqual({ method: null, date: "2026-12-03", time: "16:00" });
    expect(countMoveOf(old, { method: "bank", day: "2026-12-01", time: "23:59" })).toEqual({ method: "bank", date: "2026-12-01", time: "23:59" });
  });
  it("«قبل ← بعد» names the vessel and the counting moment", () => {
    const lines = moveDiffLines({ label: "فودافون كاش", at: old.at, date: old.date }, { label: "فودافون كاش", day: "2026-12-03", time: "16:00" }, (d) => d);
    expect(lines).toEqual([{ label: "وقت العدّ", before: "2026-12-01 — 23:59", after: "2026-12-03 — 16:00" }]);
  });
  it("finds the count of a count's voucher only", () => {
    expect(countNumberOfVoucher({ reference_number: "VC00006", transferred_to: "تسوية الوعاء" })).toBe("VC00006");
    expect(countNumberOfVoucher({ reference_number: "VC00006", party_name: "احمد" })).toBeNull();
    expect(countNumberOfVoucher({ reference_number: "12345", party_name: "تسوية الوعاء" })).toBeNull();
  });
});

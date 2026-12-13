import { describe, expect, it } from "vitest";
import { complianceOf, employeeSheet, hourRateOf, hoursText, lateMinutesOf, lateText } from "./attendanceSheet";

// December 2026: the 1st is a Tuesday; Fridays 4, 11, 18, 25 are her day off (work_days = every day but Friday = 5)
const nour = { id: "e1", name: "د/نور ناصر", base_salary: 4000, pay_type: "monthly", work_start: "09:00", work_days: [0, 1, 2, 3, 4, 6], late_grace_minutes: 0 };
const at = (d: number, status: string, inT = "09:00", outT = "17:00", hours?: number) => ({ employee_id: "e1", date: `2026-12-${String(d).padStart(2, "0")}`, status, hours: hours ?? null,
  check_in: status === "absent" ? null : `2026-12-${String(d).padStart(2, "0")}T${inT}:00`, check_out: status === "absent" ? null : `2026-12-${String(d).padStart(2, "0")}T${outT}:00` });
const att = [at(1, "present", "09:00", "17:05"), at(2, "late", "09:10", "17:00"), at(3, "present"), at(5, "present"), at(6, "absent"),
  at(7, "present"), at(8, "late", "09:20", "17:00"), at(9, "present"), at(10, "half_day", "09:02", "13:10"), at(12, "present"), at(13, "present", "09:05", "17:00")];
const adj = [{ employee_id: "e1", entry_date: "2026-12-05", kind: "bonus", amount: 200, reason: "التزام", status: "active" },
  { employee_id: "e1", entry_date: "2026-12-06", kind: "penalty", amount: 50, reason: "ملغي", status: "cancelled" }];

describe("كشف الحضور (owner 2026-12-13)", () => {
  const { days, totals } = employeeSheet(nour, "2026-12", att, adj, { today: "2026-12-13" });
  it("work days up to today without her Fridays: 11", () => {
    expect(totals.workDays).toBe(11);
    expect(days[3].kind).toBe("off");          // Friday 4/12
    expect(days[3].offReason).toBe("إجازته الأسبوعية");
    expect(days[13].kind).toBe("future");       // 14/12
  });
  it("attended 9.5 (half day = ½), absent 1, attendance 86% and absence 9%", () => {
    expect(totals.attended).toBe(9.5);
    expect(totals.absent).toBe(1);
    expect(totals.attendPct).toBe(86);
    expect(totals.absentPct).toBe(9);
  });
  it("real hours from check-in to check-out, the hour price and the day value", () => {
    expect(hourRateOf(nour)).toBe(16.67);
    expect(days[0].minutes).toBe(485);          // 9:00 → 17:05
    expect(days[0].value).toBe(134.75);
    expect(days[9].minutes).toBe(248);          // half day 9:02 → 13:10
    expect(hoursText(totals.minutes)).toBe("75:38");   // 485+470+480+480+480+460+480+248+480+475
  });
  it("minutes late after the shift start (outside the grace)", () => {
    expect(days[1].lateMinutes).toBe(10);
    expect(days[7].lateMinutes).toBe(20);
    expect(totals.lateMinutes).toBe(37);        // 10 + 20 + 2 (10/12) + 5 (13/12)
    expect(lateMinutesOf("2026-12-02T09:04:00", { work_start: "09:00", late_grace_minutes: 5 })).toBe(0);
    expect(lateText(35)).toBe("35 د");
    expect(lateText(65)).toBe("1:05 س");
  });
  it("a bonus on its own day; a cancelled penalty is not counted", () => {
    expect(days[4].bonus).toBe(200);
    expect(days[4].notes).toEqual(["+200 التزام"]);
    expect(days[5].penalty).toBe(0);
    expect(totals.bonus).toBe(200);
    expect(totals.penalty).toBe(0);
  });
  it("a past work day with nothing recorded is «مش متسجل», not absence", () => {
    const w = { ...nour, id: "e3", pay_type: "daily", daily_wage: 250, base_salary: 0 };
    const rows = [1, 2, 3, 5, 6, 7].map((d) => ({ ...at(d, "present"), employee_id: "e3" }));
    const s = employeeSheet(w, "2026-12", rows, [], { today: "2026-12-13" }).totals;
    expect(s.missing).toBe(5);
    expect(s.absent).toBe(0);
    expect(s.attendPct).toBe(55);
    expect(s.hourRate).toBe(31.25);
  });
  it("a branch closed day is not a work day; leave is neither attended nor absent", () => {
    const s = employeeSheet(nour, "2026-12", [...att, at(14, "leave")], [], { today: "2026-12-14", branchOff: (d) => (d === "2026-12-12" ? "إغلاق استثنائي" : null) }).totals;
    expect(s.workDays).toBe(11);                 // + 14 − 12
    expect(s.leave).toBe(1);
    expect(s.attended).toBe(8.5);
  });
  it("«الالتزام» of the log follows the same rule", () => {
    expect(complianceOf(nour, att, "2026-12-13")).toEqual({ attended: 9.5, workDays: 11, pct: 86 });
  });
});

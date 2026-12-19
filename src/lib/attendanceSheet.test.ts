import { describe, expect, it } from "vitest";
import { complianceOf, employeeSheet, hourRateOf, hoursText, lateMinutesOf, lateText } from "./attendanceSheet";

// December 2026: the 1st is a Tuesday; Fridays 4, 11, 18, 25 are her day off (work_days = every day but Friday = 5)
const nour = { id: "e1", name: "د/نور ناصر", base_salary: 4000, pay_type: "monthly", work_start: "09:00", work_days: [0, 1, 2, 3, 4, 6], late_grace_minutes: 0 };
const at = (d: number, status: string, inT = "09:00", outT = "17:00", hours?: number) => ({ employee_id: "e1", date: `2026-12-${String(d).padStart(2, "0")}`, status, hours: hours ?? null,
  check_in: status === "absent" ? null : `2026-12-${String(d).padStart(2, "0")}T${inT}:00+02:00`, check_out: status === "absent" ? null : `2026-12-${String(d).padStart(2, "0")}T${outT}:00+02:00` });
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
    expect(days[0].value).toBe(133.36);         // a normal day at most (8 × 16.67) — 2026-12-13 review
    expect(days[0].extraMinutes).toBe(5);       // the 5 minutes beyond the day are «إضافي»
    expect(days[9].minutes).toBe(248);          // half day 9:02 → 13:10
    expect(hoursText(totals.minutes)).toBe("75:38");   // 485+470+480+480+480+460+480+248+480+475
  });
  it("minutes late after the shift start (outside the grace)", () => {
    expect(days[1].lateMinutes).toBe(10);
    expect(days[7].lateMinutes).toBe(20);
    expect(totals.lateMinutes).toBe(37);        // 10 + 20 + 2 (10/12) + 5 (13/12)
    expect(lateMinutesOf("2026-12-02T09:04:00+02:00", { work_start: "09:00", late_grace_minutes: 5 })).toBe(0);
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
    expect(complianceOf(nour, att, "2026-12-13")).toMatchObject({ attended: 9.5, workDays: 11, pct: 86, suspectDays: 0 });
    expect(complianceOf(nour, att, "2026-12-13").minutes).toBe(4538); // the log's month hours = the sheet's count
  });

  it("2026-12-13 review — د/نور ناصر's real December", () => {
    const e = { id: "n", name: "نور", base_salary: 4000, pay_type: "monthly", work_start: "11:00:00", work_days: [0, 1, 2, 3, 4, 6], late_grace_minutes: 15 };
    const z = (d: string, t: string) => new Date(`${d}T${t}+02:00`).toISOString();
    const att = [
      ...["01", "02", "03"].map((d) => ({ employee_id: "n", date: `2026-12-${d}`, status: "present", check_in: null, check_out: null })),
      { employee_id: "n", date: "2026-12-04", status: "leave", check_in: z("2026-12-04", "22:08"), check_out: z("2026-12-05", "00:42") },
      { employee_id: "n", date: "2026-12-05", status: "present", check_in: z("2026-12-05", "12:25"), check_out: z("2026-12-06", "12:39") },
      { employee_id: "n", date: "2026-12-06", status: "present", check_in: z("2026-12-06", "12:39"), check_out: z("2026-12-06", "23:53") },
      { employee_id: "n", date: "2026-12-07", status: "present", check_in: z("2026-12-07", "13:11"), check_out: z("2026-12-07", "17:01") },
      { employee_id: "n", date: "2026-12-08", status: "present", check_in: z("2026-12-08", "13:28"), check_out: z("2026-12-09", "00:14") },
      { employee_id: "n", date: "2026-12-09", status: "present", check_in: z("2026-12-09", "11:52"), check_out: z("2026-12-09", "22:24") },
      { employee_id: "n", date: "2026-12-10", status: "present", check_in: z("2026-12-10", "12:28"), check_out: z("2026-12-11", "19:20") },
    ];
    const r = employeeSheet(e as any, "2026-12", att as any, [], { today: "2026-12-13", settings: { month_days: 30, day_hours: 8 } });
    const d = (n: number) => r.days[n - 1];
    expect(d(1).value).toBe(133.36);                       // «حضر» with no times = a full day
    expect(d(1).minutes).toBeNull();
    expect(d(1).noTimes).toBe(true);
    expect([d(4).lateMinutes, d(4).value, d(4).minutes]).toEqual([0, null, null]);   // Friday «إجازة»: nothing
    expect(d(5).suspect).toBe(true);                       // 24:14 = a forgotten check-out
    expect(d(5).rawMinutes).toBe(1454);
    expect([d(5).minutes, d(5).value]).toEqual([480, 133.36]);
    expect(d(10).suspect).toBe(true);                      // 30:52
    expect(d(8).extraMinutes).toBe(166);                   // 10:46 → 2:46 beyond the day
    expect(d(8).value).toBe(133.36);
    expect(r.totals.lateMinutes).toBe(603);                // 10:03, not 21:11
    expect(r.totals.suspectDays).toBe(2);
    expect(r.totals.attended).toBe(9);
  });
});


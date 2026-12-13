import { describe, expect, it } from "vitest";
import { amPm, defaultTimes, isoToHhmm, spanMinutes, spanText, timedPatch, timesToIso } from "./attendanceTimes";

const e = { work_start: "09:00:00", work_end: "17:00:00", late_grace_minutes: 10 };
describe("«من … إلى …» في حضور اليوم", () => {
  it("«حضر» starts from his schedule; half day = half; hourly = 4 hours", () => {
    expect(defaultTimes(e, "present")).toEqual({ from: "09:00", to: "17:00" });
    expect(defaultTimes(e, "half_day")).toEqual({ from: "09:00", to: "13:00" });
    expect(defaultTimes(e, "hourly")).toEqual({ from: "09:00", to: "13:00" });
    expect(defaultTimes({}, "present")).toEqual({ from: "09:00", to: "17:00" });
    expect(defaultTimes(e, "half_day", "10:00")).toEqual({ from: "10:00", to: "14:00" });   // keeps the arrival already typed
  });
  it("hours from arrival to leaving; leaving before arriving = the next day", () => {
    expect(spanMinutes("09:40", "17:00")).toBe(440);
    expect(spanMinutes("22:00", "02:00")).toBe(240);
    expect(spanText("09:40", "17:00")).toBe("7:20 ساعة");
    expect(spanText("09:00", "17:00")).toBe("8 ساعات");
    expect(amPm("09:40")).toBe("9:40 ص");
    expect(amPm("17:00")).toBe("5:00 م");
  });
  it("stored as Cairo moments of that day (winter +2)", () => {
    const t = timesToIso("2026-12-13", "09:40", "17:00");
    expect(t.check_in).toBe("2026-12-13T07:40:00.000Z");
    expect(t.check_out).toBe("2026-12-13T15:00:00.000Z");
    expect(isoToHhmm(t.check_in)).toBe("09:40");
    expect(timesToIso("2026-12-13", "22:00", "02:00").check_out).toBe("2026-12-14T00:00:00.000Z");
  });
  it("after start + grace = «حضر متأخر» by itself; hourly saves its hours", () => {
    expect(timedPatch(e, "2026-12-13", "present", "09:40", "17:00").status).toBe("late");
    expect(timedPatch(e, "2026-12-13", "present", "09:05", "17:00").status).toBe("present");   // inside the grace
    expect(timedPatch(e, "2026-12-13", "half_day", "10:00", "14:00").status).toBe("half_day");
    expect(timedPatch(e, "2026-12-13", "hourly", "10:00", "13:30").hours).toBe(3.5);
  });
});

import { describe, expect, it } from "vitest";
import { alertRepeatMinutes, defaultSchedule, longAlertOn } from "./branchSchedule";

describe("long-open shift alert settings (0351)", () => {
  it("repeat minutes: default 15, kept between 5 and 1440", () => {
    expect(alertRepeatMinutes(undefined)).toBe(15);
    expect(alertRepeatMinutes({ long_alert_repeat_minutes: 30 })).toBe(30);
    expect(alertRepeatMinutes({ long_alert_repeat_minutes: 2 })).toBe(5);
    expect(alertRepeatMinutes({ long_alert_repeat_minutes: 5000 })).toBe(1440);
  });
  it("on unless switched off", () => {
    expect(longAlertOn(undefined)).toBe(true);
    expect(longAlertOn(defaultSchedule("b"))).toBe(true);
    expect(longAlertOn({ long_alert_enabled: false })).toBe(false);
  });
});

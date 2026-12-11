import { describe, expect, it } from "vitest";
import { deviceLabel, minutesToPresenceClose, pickQuestion, PRESENCE_QUESTIONS, presenceStage, settingsProblem } from "./shiftWatch";

const S = { presence_enabled: true, presence_every_minutes: 60, presence_reply_minutes: 3, presence_close_minutes: 3 };
const at = (min: number) => min * 60000;

describe("«هل أنت موجود؟» stages", () => {
  it("asks after an hour, rings after 3 more minutes, closes after 3 more", () => {
    expect(presenceStage(0, at(59), S)).toBe("ok");
    expect(presenceStage(0, at(60), S)).toBe("ask");
    expect(presenceStage(0, at(63), S)).toBe("warn");
    expect(presenceStage(0, at(66), S)).toBe("closing");
    expect(minutesToPresenceClose(0, at(64), S)).toBe(2);
  });
  it("is off when the owner switched it off", () => {
    expect(presenceStage(0, at(500), { ...S, presence_enabled: false })).toBe("off");
  });
});

describe("questions", () => {
  it("keep the right answer after shuffling", () => {
    for (let i = 0; i < 50; i++) {
      const q = pickQuestion();
      const base = PRESENCE_QUESTIONS.find((b) => b.q === q.q)!;
      expect(q.options[q.answer]).toBe(base.options[base.answer]);
      expect([...q.options].sort()).toEqual([...base.options].sort());
    }
  });
});

describe("settings", () => {
  const ok = { auto_close_hours: 16, long_alert_repeat_minutes: 15, alert_lead_minutes: 60, presence_every_minutes: 60, presence_reply_minutes: 3, presence_close_minutes: 3, geo_lat: null, geo_lng: null, geo_radius_m: 200 };
  it("accept sane values and refuse broken ones", () => {
    expect(settingsProblem(ok)).toBeNull();
    expect(settingsProblem({ ...ok, auto_close_hours: 0 })).toMatch(/القفل التلقائي/);
    expect(settingsProblem({ ...ok, geo_lat: 27.1 })).toMatch(/معًا/);
    expect(settingsProblem({ ...ok, geo_lat: 27.1, geo_lng: 31.2 })).toBeNull();
  });
});

describe("device label", () => {
  it("names the system and the browser", () => {
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36")).toBe("ويندوز — كروم");
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36")).toBe("أندرويد — كروم");
  });
});

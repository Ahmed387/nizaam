import { describe, it, expect } from "vitest";
import { deviceKind, deviceLabel, deviceToken, resetDeviceToken, deviceLockText, usedText, DEVICE_KEY } from "./devices";

const UA = {
  win: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
  tabAndroid: "Mozilla/5.0 (Linux; Android 13; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1",
  chromebook: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
};

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };

describe("devices (0325)", () => {
  it("a computer or a laptop is «كمبيوتر»; a phone or a tablet is «موبايل»", () => {
    expect(deviceKind({ userAgent: UA.win })).toBe("pc");
    expect(deviceKind({ userAgent: UA.mac, maxTouchPoints: 0 })).toBe("pc");
    expect(deviceKind({ userAgent: UA.chromebook })).toBe("pc");
    expect(deviceKind({ userAgent: UA.android })).toBe("mobile");
    expect(deviceKind({ userAgent: UA.tabAndroid })).toBe("mobile");
    expect(deviceKind({ userAgent: UA.iphone })).toBe("mobile");
    // an iPad says «Macintosh» but has a touch screen
    expect(deviceKind({ userAgent: UA.mac, maxTouchPoints: 5 })).toBe("mobile");
    expect(deviceKind({ userAgent: UA.win, userAgentData: { mobile: true } })).toBe("mobile");
  });
  it("names the device so the owner knows which one it is", () => {
    expect(deviceLabel(UA.win)).toBe("ويندوز — كروم");
    expect(deviceLabel(UA.iphone)).toBe("آيفون — سفاري");
    expect(deviceLabel(UA.android)).toBe("أندرويد — كروم");
    expect(deviceLabel(null)).toBe("جهاز");
  });
  it("the browser keeps one secret; asking again makes a new one", () => {
    const s = mem();
    const a = deviceToken(s);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(deviceToken(s)).toBe(a);
    const b = resetDeviceToken(s);
    expect(b).not.toBe(a);
    expect(deviceToken(s)).toBe(b);
    s.m.set(DEVICE_KEY, "broken");
    expect(deviceToken(s)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("the locked screen says why", () => {
    expect(deviceLockText({ state: "pending", kind: "mobile" }).title).toContain("بانتظار موافقة");
    expect(deviceLockText({ state: "blocked", reason: "owner_first" }).title).toContain("يجب أن يفتح صاحب الشركة");
    expect(deviceLockText({ state: "blocked", reason: "full", kind: "pc", limit: 2 }).body).toContain("الكمبيوتر");
    expect(deviceLockText({ state: "blocked", reason: "rejected" }).canAskAgain).toBe(true);
    expect(usedText(2, 3)).toBe("2 من 3");
    expect(usedText(4, null)).toBe("4 — بلا حد");
  });
});

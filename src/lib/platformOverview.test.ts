import { describe, it, expect } from "vitest";
import { attentionItems, lastLoginText, monthChangePct, monthLabel, subscriptionStatusText, type OverviewTenant } from "./platformOverview";

const NOW = new Date("2026-12-17T10:00:00Z");
const base: OverviewTenant = {
  id: "t1", name: "شركة", slug: "s", is_suspended: false, is_test: false, created_at: "2026-01-01T00:00:00Z",
  plan: "أساسية", cycle: "monthly", ends_on: "2027-01-30", unlimited: false, days_left: 44, status: "active",
  last_login: "2026-12-17T08:00:00Z", users: 2, max_users: 5, branches: 1, max_branches: 3,
  tg_owner: true, tg_group: true, tg_failed: 0, eta_error: null, setup: { steps: [], done: 6, total: 6 },
};

describe("platform overview", () => {
  it("a healthy company needs nothing", () => {
    expect(attentionItems([base], NOW)).toEqual([]);
  });
  it("lists expired / expiring first, then login and Telegram problems", () => {
    const items = attentionItems([
      { ...base, id: "a", name: "أ", tg_owner: false },
      { ...base, id: "b", name: "ب", days_left: -3 },
      { ...base, id: "c", name: "ج", days_left: 2, last_login: "2026-12-01T00:00:00Z", tg_failed: 4 },
    ], NOW);
    expect(items[0]).toMatchObject({ tenantId: "b", kind: "expired", severity: "high" });
    expect(items[1]).toMatchObject({ tenantId: "c", kind: "expiring" });
    expect(items.map((i) => i.kind)).toEqual(expect.arrayContaining(["no_login", "tg_failed", "tg_missing"]));
    expect(items[items.length - 1].severity).toBe("low");
  });
  it("skips test and suspended companies, flags limits and stuck setup", () => {
    expect(attentionItems([{ ...base, is_test: true, days_left: -1 }, { ...base, is_suspended: true, tg_owner: false }], NOW)).toEqual([]);
    const k = attentionItems([{ ...base, users: 5, setup: { steps: [], done: 2, total: 6 } }], NOW).map((i) => i.kind);
    expect(k).toEqual(["near_limit", "setup_stuck"]);
  });
  it("a new company with no login yet waits 3 days before a warning", () => {
    expect(attentionItems([{ ...base, last_login: null, created_at: "2026-12-16T00:00:00Z" }], NOW)).toEqual([]);
    expect(attentionItems([{ ...base, last_login: null, created_at: "2026-12-10T00:00:00Z" }], NOW)[0].kind).toBe("no_login");
  });
  it("words", () => {
    expect(lastLoginText("2026-12-17T01:00:00Z", NOW)).toBe("اليوم");
    expect(lastLoginText("2026-12-16T05:00:00Z", NOW)).toBe("أمس");
    expect(lastLoginText("2026-12-07T10:00:00Z", NOW)).toBe("منذ 10 يوم");
    expect(lastLoginText(null, NOW)).toBe("لم يدخل أحد بعد");
    expect(monthChangePct(150, 100)).toBe(50);
    expect(monthChangePct(10, 0)).toBeNull();
    expect(monthLabel("2026-03")).toBe("مارس");
    expect(subscriptionStatusText({ status: "active", unlimited: false, days_left: 3 })).toBe("متبقٍ 3 يوم");
    expect(subscriptionStatusText({ status: "none", unlimited: false, days_left: null })).toBe("بدون اشتراك");
  });
});

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { AccountLimitRow, LimitSummaryLine, limitSummary, limitTone } from "./AccountLimits";
import type { AccountUsage } from "@/lib/vesselAccounts";

const u = (o: Partial<AccountUsage> = {}): AccountUsage => ({
  id: "a", payment_method: "vodafone", holder_name: "احمد ناصر", account_number: "0101", is_active: true,
  daily_limit: 60000, monthly_limit: 200000, sent_today: 45000, sent_month: 120000, balance: 4210, ...o,
});

describe("حدود الحسابات", () => {
  it("الألوان: أخضر حتى 70%، أصفر من 70%، أحمر من 90%", () => {
    expect(limitTone(60)).toBe("ok"); expect(limitTone(75)).toBe("warn"); expect(limitTone(95)).toBe("bad"); expect(limitTone(null)).toBe("none");
  });
  it("الملخص: المتاح مجموع الأصغر من الحدّين، ويعدّ من قرّب ومن خلّص", () => {
    const s = limitSummary([u(), u({ sent_today: 59000 }), u({ sent_today: 60000 })]);
    expect(s.accounts).toBe(3);
    expect(s.available).toBe(15000 + 1000 + 0);
    expect(s.near).toBe(2); expect(s.full).toBe(1);
  });
  it("حسابات من غير ليميت: لا متاح محسوب", () => {
    expect(limitSummary([u({ daily_limit: null, monthly_limit: null })]).available).toBeNull();
  });
  it("الصف يعرض النسبتين والمتاح الآن", () => {
    render(<AccountLimitRow holder="احمد ناصر" number="0101" balance={4210} usage={u()} />);
    expect(screen.getByText("75%")).toBeTruthy(); expect(screen.getByText("60%")).toBeTruthy();
    expect(screen.getByTestId("allowed-now").textContent).toContain("15,000");
  });
  it("سطر الملخص لا يظهر من غير ليميت", () => {
    const { container } = render(<LimitSummaryLine list={[u({ daily_limit: null, monthly_limit: null })]} />);
    expect(container.textContent).toBe("");
  });
});

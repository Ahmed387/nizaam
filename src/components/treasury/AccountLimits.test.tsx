import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { opsLine, AccountLimitRow, AccountLimitTable, LimitSummaryLine, limitSummary, limitTone } from "./AccountLimits";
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

describe("جدول الحسابات المختصر (الوعاء مقفول)", () => {
  it("صف لكل رقم له ليميت: النهارده والشهر ده والمتاح، والموقوف يتعلّم", () => {
    render(<AccountLimitTable rows={[
      { key: "1", holder: "احمد", number: "0101", usage: u() },
      { key: "2", holder: "منى", usage: u({ sent_today: 60000 }), active: false },
      { key: "3", holder: "من غير ليميت", usage: u({ daily_limit: null, monthly_limit: null }) },
    ]} />);
    expect(screen.getAllByRole("row")).toHaveLength(3); // رأس + صفّين (اللي من غير ليميت مش ظاهر)
    expect(screen.getByText("موقوف")).toBeTruthy();
    expect(screen.getByText("75%")).toBeTruthy();
  });
  it("مفيش ولا رقم له ليميت: مفيش جدول", () => {
    const { container } = render(<AccountLimitTable rows={[{ key: "1", holder: "x", usage: u({ daily_limit: null, monthly_limit: null }) }]} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("عدد العمليات وآخر عملية", () => {
  it("بيتكتب بالعربي وبتوقيت القاهرة، ويختفي لو السيرفر لسه مابعتهوش", () => {
    expect(opsLine(u())).toBeNull();
    expect(opsLine(u({ sent_count_today: 0, last_sent_at: null }))).toBe("مفيش عمليات إرسال النهارده");
    expect(opsLine(u({ sent_count_today: 1 }))).toBe("عملية إرسال واحدة النهارده");
    expect(opsLine(u({ sent_count_today: 6, last_sent_at: "2026-12-02T09:20:00Z" }))).toContain("6 عمليات إرسال النهارده · آخر عملية");
  });
  it("الكارت المفتوح يعرضه", () => {
    render(<AccountLimitRow holder="احمد" balance={1} usage={u({ sent_count_today: 3 })} />);
    expect(screen.getByTestId("ops-line").textContent).toContain("3 عمليات");
  });
});

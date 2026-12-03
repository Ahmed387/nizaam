import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { opsLine, AccountLimitRow, AccountLimitTable, LimitSummaryLine, byAvailable, limitBind, limitSummary, limitTone } from "./AccountLimits";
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
    // شريط بس زي صورة المالك: النسبة والأرقام في التلميح، مش مكتوبة جنبه
    expect(screen.queryByText("75%")).toBeNull();
    expect(screen.getAllByRole("progressbar")[0].getAttribute("title")).toContain("45,000");
    expect(screen.getAllByRole("progressbar")[0].getAttribute("title")).toContain("75%");
  });
  it("مترتّب بالمتاح من الأكبر، والموقوف في الآخر، والمتاح ملوّن بالحد اللي حاكمه", () => {
    render(<AccountLimitTable rows={[
      { key: "4488", holder: "أحمد ناصر", number: "01017144488", usage: u() },                          // 15,000 (اليوم 75%)
      { key: "8055", holder: "أحمد ناصر", number: "01000008055", usage: u({ sent_today: 57000, sent_month: 80000 }) }, // 3,000 (اليوم 95%)
      { key: "0092", holder: "محمود علاء", number: "01000000092", usage: u({ sent_today: 0, sent_month: 15000 }) },    // 60,000
      { key: "stop", holder: "موقوف", usage: u({ sent_today: 0, sent_month: 0 }), active: false },
    ]} />);
    const order = screen.getAllByTestId(/^limit-row-/).map((r) => r.getAttribute("data-testid"));
    expect(order).toEqual(["limit-row-0092", "limit-row-4488", "limit-row-8055", "limit-row-stop"]);
    const left = screen.getAllByTestId("limit-left").map((x) => [x.textContent, x.className.includes("text-destructive") ? "red" : x.className.includes("text-warning") ? "yellow" : "plain"]);
    expect(left.slice(0, 3)).toEqual([["60,000 ج.م", "plain"], ["15,000 ج.م", "yellow"], ["3,000 ج.م", "red"]]);
    expect(screen.getAllByTestId("limit-row-4488")[0].textContent).toContain("4488..");
  });
  it("مفيش ولا رقم له ليميت: مفيش جدول", () => {
    const { container } = render(<AccountLimitTable rows={[{ key: "1", holder: "x", usage: u({ daily_limit: null, monthly_limit: null }) }]} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("الحد اللي حاكم المتاح", () => {
  it("اليوم: لا ملاحظة؛ الشهر: «الحد الشهري هو الحاكم»؛ الخلصان: يعود غدًا / أول الشهر", () => {
    expect(limitBind(u())).toMatchObject({ left: 15000, pct: 75, tone: "warn", note: null });
    expect(limitBind(u({ sent_today: 20000, sent_month: 190000 }))).toMatchObject({ left: 10000, pct: 95, tone: "bad", note: "الحد الشهري هو الحاكم" });
    expect(limitBind(u({ sent_today: 60000 }))).toMatchObject({ left: 0, tone: "bad", note: "استُنفد حد اليوم — يعود غدًا" });
    expect(limitBind(u({ sent_today: 10000, sent_month: 200000 }))).toMatchObject({ left: 0, note: "استُنفد حد الشهر — يعود أول الشهر القادم" });
    expect(limitBind(u({ daily_limit: null, monthly_limit: null }))).toMatchObject({ left: null, tone: "none" });
    expect(limitBind(u({ daily_limit: null, sent_month: 50000 }))).toMatchObject({ left: 150000, note: null });
  });
  it("الترتيب: من غير حد أولاً، ثم الأكبر متاحًا، والموقوف آخرًا", () => {
    const rows = [{ k: "a", usage: u() }, { k: "b", usage: u({ daily_limit: null, monthly_limit: null }) }, { k: "c", usage: u({ sent_today: 0 }), active: false }, { k: "d", usage: u({ sent_today: 0 }) }];
    expect(byAvailable(rows).map((r) => r.k)).toEqual(["b", "d", "a", "c"]);
  });
});

describe("عدد العمليات وآخر عملية", () => {
  it("يُكتب بالعربية وبتوقيت القاهرة، ويختفي إذا لم يرسله الخادم بعد", () => {
    expect(opsLine(u())).toBeNull();
    expect(opsLine(u({ sent_count_today: 0, last_sent_at: null }))).toBe("لا توجد عمليات إرسال اليوم");
    expect(opsLine(u({ sent_count_today: 1 }))).toBe("عملية إرسال واحدة اليوم");
    expect(opsLine(u({ sent_count_today: 6, last_sent_at: "2026-12-02T09:20:00Z" }))).toContain("6 عمليات إرسال اليوم · آخر عملية");
  });
  it("الكارت المفتوح يعرضه", () => {
    render(<AccountLimitRow holder="احمد" balance={1} usage={u({ sent_count_today: 3 })} />);
    expect(screen.getByTestId("ops-line").textContent).toContain("3 عمليات");
  });
});

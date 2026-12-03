import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { opsLine, branchUsage, AccountLimitRow, AccountLimitTable, LimitSummaryLine, byAvailable, limitBind, limitSummary, limitTone, renewals, vesselIcon } from "./AccountLimits";
import type { AccountUsage } from "@/lib/vesselAccounts";
import { formatEGP } from "@/lib/format";

const u = (o: Partial<AccountUsage> = {}): AccountUsage => ({
  id: "a", payment_method: "vodafone", holder_name: "احمد ناصر", account_number: "0101", is_active: true,
  daily_limit: 60000, monthly_limit: 200000, sent_today: 45000, sent_month: 120000, balance: 100000, ...o,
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
    expect(screen.getAllByTestId("limit-row-4488")[0].textContent).toContain("01017144488");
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
    expect(limitBind(u({ daily_limit: null, monthly_limit: null, balance: null as any }))).toMatchObject({ left: null, tone: "none" });
    expect(limitBind(u({ daily_limit: null, sent_month: 50000, balance: 500000 }))).toMatchObject({ left: 150000, note: null });
  });
  it("الترتيب: الأكبر متاحًا أولاً، والموقوف آخرًا", () => {
    const rows = [{ k: "a", usage: u() }, { k: "b", usage: u({ daily_limit: null, monthly_limit: null, balance: 90000 }) }, { k: "c", usage: u({ sent_today: 0 }), active: false }, { k: "d", usage: u({ sent_today: 0 }) }];
    expect(byAvailable(rows).map((r) => r.k)).toEqual(["b", "d", "a", "c"]);
  });
  it("المتاح لا يزيد عن رصيد الرقم (المالك: «ايوة»)", () => {
    expect(limitBind(u({ balance: 900, sent_today: 57000, sent_month: 80000 }))).toMatchObject({ left: 900, by: "balance", tone: "bad", note: "رصيد الرقم في هذا الفرع هو الحاكم (900)" });
    expect(limitBind(u({ balance: 12500 }))).toMatchObject({ left: 12500, by: "balance", tone: "warn" });
    expect(limitBind(u({ balance: 0 }))).toMatchObject({ left: 0, by: "balance", tone: "bad", note: "رصيد الرقم في هذا الفرع صفر — لا يمكن الإرسال منه" });
    expect(limitBind(u({ balance: -300 }))).toMatchObject({ left: 0 });
    expect(limitBind(u({ balance: 20000 }))).toMatchObject({ left: 15000, by: "day", note: null });
    expect(limitBind(u({ daily_limit: null, monthly_limit: null, balance: 5000 }))).toMatchObject({ left: 5000, by: "balance" });
  });
});

describe("التجديد والأيقونة والحالة", () => {
  it("اليوم عند منتصف الليل والشهر أول الشهر — بتوقيت القاهرة", () => {
    // 2026-12-03 07:50 القاهرة = 05:50 UTC
    expect(renewals(new Date("2026-12-03T05:50:00Z"))).toEqual({ day: "يتجدد الليلة 12:00 ص (بعد 16 ساعة)", month: "يتجدد أول يناير (بعد 29 يومًا)" });
    // 23:30 القاهرة آخر يوم في الشهر
    expect(renewals(new Date("2026-11-30T21:30:00Z"))).toEqual({ day: "يتجدد الليلة 12:00 ص (بعد 30 دقيقة)", month: "يتجدد أول ديسمبر (بعد يوم)" });
    expect(renewals(new Date("2026-02-27T10:00:00Z")).month).toBe("يتجدد أول مارس (بعد يومين)");
  });
  it("أيقونة حسب نوع الوعاء", () => {
    expect(vesselIcon("vodafone").displayName ?? vesselIcon("vodafone").name).not.toBe(vesselIcon("bank").displayName ?? vesselIcon("bank").name);
    expect(vesselIcon("vodafone_cash")).toBe(vesselIcon("wallet"));
    expect(vesselIcon("instapay")).not.toBe(vesselIcon("vodafone"));
  });
  it("كارت الرقم: الحالة والتجديد ودخل وخرج الفترة والعمولة", () => {
    render(<AccountLimitRow holder="أحمد ناصر" number="01017144488" balance={12500} usage={u({ balance: 12500 })} active
      period={{ income: 38000, expense: 45000, fee: 75, feeCount: 3 }} now={new Date("2026-12-03T05:50:00Z")} />);
    expect(screen.getByTestId("account-state").textContent).toContain("شغّال");
    expect(screen.getByTestId("renew-day").textContent).toContain("يتجدد الليلة 12:00 ص");
    expect(screen.getByTestId("renew-month").textContent).toContain("أول يناير");
    expect(screen.getByTestId("account-period").textContent).toContain("38,000");
    expect(screen.getByTestId("account-period").textContent).toContain("3 عمليات");
    expect(screen.getByTestId("allowed-now").textContent).toContain("12,500");
    expect(screen.getByTestId("allowed-why").textContent).toBe("الحد يسمح بـ 15,000، لكن رصيد الرقم في هذا الفرع 12,500 فقط — فالمتاح الفعلي 12,500");
  });
  it("الموقوف يظهر «موقوف»", () => {
    render(<AccountLimitRow holder="منى" balance={0} usage={u()} active={false} />);
    expect(screen.getByTestId("account-state").textContent).toContain("موقوف");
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

  it("المتاح على نصيب الفرع مش الرقم كله (المالك «الاختيار (أ)»)", () => {
    // محمود علاء: الموبايل عليه 150,000 — نصيب عبدالمنعم 50,000، الليمت اليومي 60,000
    const whole = u({ daily_limit: 60000, sent_today: 0, monthly_limit: null, sent_month: 0, balance: 150000 });
    expect(limitBind(whole)).toMatchObject({ left: 60000, by: "day" });
    expect(limitBind(branchUsage(whole, 50000)!)).toMatchObject({ left: 50000, by: "balance", note: "رصيد الرقم في هذا الفرع هو الحاكم (50,000)" });
    expect(branchUsage(undefined, 5)).toBeUndefined();
    render(<AccountLimitRow holder="ا/محمود علاء" number="01032890092" balance={50000} companyBalance={150000} usage={branchUsage(whole, 50000)} />);
    expect(screen.getByTestId("company-balance").textContent).toBe("في كل الفروع: " + formatEGP(150000));
    expect(screen.getByTestId("allowed-why").textContent).toBe("الحد يسمح بـ 60,000، لكن رصيد الرقم في هذا الفرع 50,000 فقط — فالمتاح الفعلي 50,000");
  });
});

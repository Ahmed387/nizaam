import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ScrollArrow, arrowFor } from "@/components/ScrollArrow";

describe("زر السهم", () => {
  it("لا يظهر في صفحة قصيرة", () => { expect(arrowFor(0, 700, 600)).toBeNull(); });
  it("سهم لأسفل حين يبقى الكثير تحت", () => { expect(arrowFor(0, 3000, 600)).toBe("down"); });
  it("بعد قطع شوط طويل ثم الاقتراب من النهاية يصير سهم لأعلى", () => { expect(arrowFor(2350, 3000, 600)).toBe("up"); });
  it("قرب البداية وقرب النهاية معًا لا يظهر شيء", () => { expect(arrowFor(100, 900, 600)).toBeNull(); });

  it("ينقل إلى آخر الصفحة بنقرة", async () => {
    const el = document.documentElement;
    Object.defineProperty(el, "scrollHeight", { configurable: true, value: 4000 });
    Object.defineProperty(el, "clientHeight", { configurable: true, value: 600 });
    const calls: any[] = [];
    (window as any).scrollTo = (o: any) => calls.push(o);
    render(<ScrollArrow />);
    const btn = await screen.findByTestId("scroll-arrow");
    await act(async () => { fireEvent.click(btn); });
    expect(calls[0]).toMatchObject({ top: 4000 });
    expect(btn.getAttribute("data-no-print")).toBe("");
  });
});

describe("hiding the arrow from the settings", () => {
  it("is shown by default and hidden once the preference is off", async () => {
    const { readScrollArrowEnabled, SCROLL_ARROW_KEY } = await import("./ScrollArrow");
    localStorage.removeItem(SCROLL_ARROW_KEY);
    expect(readScrollArrowEnabled()).toBe(true);
    localStorage.setItem(SCROLL_ARROW_KEY, "off");
    expect(readScrollArrowEnabled()).toBe(false);
    localStorage.removeItem(SCROLL_ARROW_KEY);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { DataTable } from "@/components/DataTable";
import { DEFAULT_VIEW, isDefaultView, parseView, viewCss } from "@/lib/tableView";

class RO { observe() {} unobserve() {} disconnect() {} }
(globalThis as any).ResizeObserver = (globalThis as any).ResizeObserver ?? RO;

describe("tableView", () => {
  it("جدول لم يُغيَّر لا يضيف أي CSS", () => {
    expect(isDefaultView(DEFAULT_VIEW)).toBe(true);
    expect(viewCss("u1", DEFAULT_VIEW)).toBe("");
  });
  it("يقرأ الصيغة القديمة {mode, compact} ويحوّل compact إلى «مضغوط»", () => {
    expect(parseView({ mode: "fixed", compact: true })).toMatchObject({ mode: "fixed", density: "tight" });
    expect(parseView(null)).toEqual(DEFAULT_VIEW);
    expect(parseView({ mode: "bad", density: "x", lines: 3 })).toEqual(DEFAULT_VIEW);
  });
  it("التثبيت والتنسيق: الترويسة والإجماليات والإجراءات والأشرطة والقراءة", () => {
    const css = viewCss("u2", { ...DEFAULT_VIEW, stickyHead: true, stickyFoot: true, stickyActions: true, bars: true, tabular: true, reading: true }, { actions: [6] });
    expect(css).toMatch(/thead > tr > th \{ position: sticky/);
    expect(css).toMatch(/tfoot > tr/);
    expect(css).toMatch(/max-height: 75vh/);
    expect(css).toMatch(/nth-child\(6\)/);
    expect(css).toMatch(/data-cr-bar/);
    expect(css).toMatch(/tabular-nums/);
    expect(css).toMatch(/1\.0625rem/);
    expect(viewCss("u2", DEFAULT_VIEW, { actions: [6] })).toBe("");
  });
  it("كل خيار يولّد قاعدته على الجدول المعني فقط", () => {
    const css = viewCss("u1", { ...DEFAULT_VIEW, mode: "wrap", density: "loose", lines: "all", zebra: true, hover: true });
    expect(css).toContain('[data-cr="u1"]');
    expect(css).toMatch(/padding-top: 0\.85rem/);
    expect(css).toMatch(/nth-child\(even\)/);
    expect(css).toMatch(/:hover/);
    expect(css).toMatch(/white-space: normal/);
    expect(viewCss("u1", { ...DEFAULT_VIEW, density: "tight" })).toMatch(/0\.2rem/);
    expect(viewCss("u1", { ...DEFAULT_VIEW, lines: "none" })).toMatch(/transparent/);
  });
});

const COLS = [
  { key: "no", header: "رقم" }, { key: "name", header: "العميل" }, { key: "amount", header: "المبلغ", numeric: true },
];
const ROWS = [{ id: "1", no: "A1", name: "أحمد", amount: 10 }, { id: "2", no: "A2", name: "منى", amount: 20 }];

beforeEach(() => { window.localStorage.clear(); });

describe("زر «الأعمدة والصفوف»", () => {
  const open = async () => {
    const view = render(<DataTable columns={COLS as any} rows={ROWS as any} getRowKey={(r: any) => r.id} />);
    const btn = await screen.findByTestId("cols-button");
    await act(async () => { fireEvent.click(btn); });
    return view;
  };
  it("يحمل الاسم الجديد ويفتح على تبويب الأعمدة", async () => {
    await open();
    expect(screen.getByTestId("cols-button").getAttribute("aria-label")).toBe("الأعمدة والصفوف");
    expect(screen.getByTestId("cols-tab-columns").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("cols-search")).toBeTruthy();
    expect(screen.getByTestId("col-switch-العميل")).toBeTruthy();
  });
  it("تبويب الصفوف يحفظ الكثافة وتظليل الصفوف لهذا الجدول", async () => {
    await open();
    await act(async () => { fireEvent.click(screen.getByTestId("cols-tab-rows")); });
    await act(async () => { fireEvent.click(screen.getByTestId("cols-density-tight")); });
    await act(async () => { fireEvent.click(screen.getByTestId("cols-zebra")); });
    const saved = Object.entries(window.localStorage).find(([k]) => k.startsWith("colm:v1:"));
    expect(saved && JSON.parse(saved[1])).toMatchObject({ density: "tight", zebra: true });
    await act(async () => { fireEvent.click(screen.getByTestId("cols-reset-all")); });
    expect(Object.keys(window.localStorage).some((k) => k.startsWith("colm:v1:"))).toBe(false);
  });
});

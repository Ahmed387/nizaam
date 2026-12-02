import { useState } from "react";
import { describe, expect, it } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { useRowGestures, useRowMarks, stateOf } from "@/components/table/rowTools";
import { DEFAULT_VIEW, viewCss, type TableView } from "@/lib/tableView";

const ROWS = [
  ["A1", "2026-12-01", "نشط"], ["A2", "2026-12-01", "ملغي"], ["A3", "2026-11-30", "متأخر"], ["A4", "2026-11-30", "نشط"],
];
function T({ v }: { v: TableView }) {
  const [t, setT] = useState<HTMLTableElement | null>(null);
  useRowMarks(t, v, { status: 4, date: 3 });
  useRowGestures(t, v);
  return (
    <table ref={setT}>
      <thead><tr><th /><th>الرقم</th><th>التاريخ</th><th>الحالة</th></tr></thead>
      <tbody>{ROWS.map((r) => <tr key={r[0]}><td><input type="checkbox" aria-label={r[0]} /></td><td>{r[0]}</td><td>{r[1]}</td><td>{r[2]}</td></tr>)}</tbody>
    </table>
  );
}
const trs = (c: HTMLElement) => Array.from(c.querySelectorAll("tbody > tr"));

describe("أدوات الصفوف", () => {
  it("يقرأ الحالة من نص الخلية", () => {
    expect(stateOf("ملغي")).toBe("cancelled");
    expect(stateOf("سند ملغي")).toBe("cancelled");
    expect(stateOf("متأخر")).toBe("late");
    expect(stateOf("نشط")).toBeNull();
  });
  it("يضع خط الفصل عند تغيّر التاريخ ولون الحالة، ويرفعهما عند الإيقاف", async () => {
    const { container, rerender } = render(<T v={{ ...DEFAULT_VIEW, split: true, state: true }} />);
    await act(async () => {});
    const rows = trs(container);
    expect(rows.map((r) => r.hasAttribute("data-cr-split"))).toEqual([false, false, true, false]);
    expect(rows[1].getAttribute("data-cr-state")).toBe("cancelled");
    expect(rows[2].getAttribute("data-cr-state")).toBe("late");
    rerender(<T v={DEFAULT_VIEW} />);
    await act(async () => {});
    expect(container.querySelectorAll("[data-cr-split],[data-cr-state]").length).toBe(0);
  });
  it("إخفاء الملغي والملغي فقط يعتمدان على علامة الحالة", async () => {
    const { container } = render(<T v={{ ...DEFAULT_VIEW, cancelled: "hide" }} />);
    await act(async () => {});
    expect(trs(container)[1].getAttribute("data-cr-state")).toBe("cancelled");
    expect(viewCss("u", { ...DEFAULT_VIEW, cancelled: "hide" })).toMatch(/data-cr-state="cancelled"\] \{ display: none/);
    expect(viewCss("u", { ...DEFAULT_VIEW, cancelled: "only" })).toMatch(/:not\(\[data-cr-state="cancelled"\]\)/);
  });
  it("«المحدد فقط» يعلّم الصفوف المحددة", async () => {
    const { container, getByLabelText } = render(<T v={{ ...DEFAULT_VIEW, selOnly: true }} />);
    await act(async () => { fireEvent.click(getByLabelText("A2")); await new Promise((r) => setTimeout(r, 60)); });
    expect(trs(container).map((r) => r.hasAttribute("data-cr-sel"))).toEqual([false, true, false, false]);
  });
  it("Shift + نقرة يحدّد كل ما بين المربعين", async () => {
    const { getByLabelText } = render(<T v={{ ...DEFAULT_VIEW, shiftRange: true }} />);
    await act(async () => { fireEvent.click(getByLabelText("A1")); });
    await act(async () => { fireEvent.click(getByLabelText("A4"), { shiftKey: true }); await new Promise((r) => setTimeout(r, 10)); });
    expect(["A1", "A2", "A3", "A4"].map((n) => (getByLabelText(n) as HTMLInputElement).checked)).toEqual([true, true, true, true]);
  });
  it("نقرتان على الصف تفتحان نصّه كاملاً، ونقرتان ثانيتان تغلقانه", async () => {
    const { container } = render(<T v={{ ...DEFAULT_VIEW, dbl: true }} />);
    const cell = trs(container)[0].children[1];
    await act(async () => { fireEvent.dblClick(cell); });
    expect(trs(container)[0].hasAttribute("data-cr-open")).toBe(true);
    await act(async () => { fireEvent.dblClick(cell); });
    expect(trs(container)[0].hasAttribute("data-cr-open")).toBe(false);
  });
  it("أشرطة البيانات: أكبر مبلغ شريطه 100% والباقي بالنسبة", async () => {
    function B() {
      const [tb, setTb] = useState<HTMLTableElement | null>(null);
      useRowMarks(tb, { ...DEFAULT_VIEW, bars: true }, { bars: 2 });
      return <table ref={setTb}><tbody>{[["a", "1,000"], ["b", "250"], ["c", "0"]].map((r) => <tr key={r[0]}><td>{r[0]}</td><td>{r[1]}</td></tr>)}</tbody></table>;
    }
    const { container, unmount } = render(<B />);
    await act(async () => {});
    const cells = Array.from(container.querySelectorAll("tbody > tr > td:nth-child(2)")) as HTMLElement[];
    expect(cells[0].style.getPropertyValue("--crbar")).toBe("100%");
    expect(cells[1].style.getPropertyValue("--crbar")).toBe("25%");
    expect(cells[2].hasAttribute("data-cr-bar")).toBe(false);
    unmount();
  });
  it("الأسهم تنقل بين الصفوف والمسافة تحدّد", async () => {
    const { container } = render(<T v={{ ...DEFAULT_VIEW, keys: true }} />);
    await act(async () => {});
    const rows = trs(container) as HTMLElement[];
    rows[0].focus();
    await act(async () => { fireEvent.keyDown(rows[0], { key: "ArrowDown" }); });
    expect(document.activeElement).toBe(rows[1]);
    await act(async () => { fireEvent.keyDown(rows[1], { key: " " }); });
    expect((rows[1].querySelector("input") as HTMLInputElement).checked).toBe(true);
  });
});

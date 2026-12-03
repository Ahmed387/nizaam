import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { DataTable } from "@/components/DataTable";
import { findFoldGroups, moveKey } from "@/components/table/tableFeatures";
import { applyLayout, currentLayout, deleteLayout, loadLayouts, saveLayout } from "@/lib/tableLayouts";
import { pagesFor, pageBox, printableTable } from "@/components/table/PrintPreview";

class RO { observe() {} unobserve() {} disconnect() {} }
(globalThis as any).ResizeObserver = (globalThis as any).ResizeObserver ?? RO;

beforeEach(() => { window.localStorage.clear(); });

const heads = (c: HTMLElement) => Array.from(c.querySelectorAll("thead tr:last-child th")).map((th) => (th as HTMLElement).dataset.xfCol);
const openMenu = async () => { await act(async () => { fireEvent.click(await screen.findByTestId("cols-button")); }); };

describe("١. ترتيب الأعمدة", () => {
  it("moveKey يقفز فوق المخفي وينقل المجموعة المطوية كوحدة", () => {
    expect(moveKey(["a", "b", "c"], "c", -1)).toEqual(["a", "c", "b"]);
    expect(moveKey(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    // b مخفي: نقل c للأمام يتخطاه
    expect(moveKey(["a", "b", "c"], "c", -1, [["a"], ["c"]])).toEqual(["c", "a", "b"]);
    // مجموعة [p1, p2] مطوية: a للخلف يقع بعدها كلها، b للأمام يقع قبلها كلها
    const units = [["a"], ["p1", "p2"], ["b"]];
    expect(moveKey(["a", "p1", "p2", "b"], "a", 1, units)).toEqual(["p1", "p2", "a", "b"]);
    expect(moveKey(["a", "p1", "p2", "b"], "b", -1, units)).toEqual(["a", "b", "p1", "p2"]);
  });
  it("▲ في قائمة الأعمدة ينقل العمود ويُحفظ، و«أعد الترتيب» يرجعه", async () => {
    const cols = [{ key: "no", header: "رقم" }, { key: "name", header: "العميل" }, { key: "amount", header: "المبلغ", numeric: true }];
    const rows = [{ id: "1", no: "A1", name: "أحمد", amount: 10 }, { id: "2", no: "A2", name: "منى", amount: 20 }];
    const { container } = render(<DataTable columns={cols as any} rows={rows as any} getRowKey={(r: any) => r.id} />);
    await openMenu();
    await act(async () => { fireEvent.click(screen.getByTestId("col-up-المبلغ")); });
    expect(heads(container)).toEqual(["no", "amount", "name"]);
    expect(Object.entries(localStorage).some(([k, v]) => k.startsWith("colo:v1:") && v.includes("amount"))).toBe(true);
    await act(async () => { fireEvent.click(screen.getByTestId("cols-reset-order")); });
    expect(heads(container)).toEqual(["no", "name", "amount"]);
  });
});

describe("٢. طي مجموعات الأعمدة", () => {
  const cols = [
    { key: "no", header: "رقم" },
    { key: "__b_cash", header: "نقدي", numeric: true },
    { key: "__b_instapay", header: "انستاباي", numeric: true },
    { key: "__b_wallet", header: "محفظة", numeric: true },
    { key: "__b_bank", header: "بنكي", numeric: true },
    { key: "total", header: "الإجمالي", numeric: true },
  ];
  it("يتعرّف على أعمدة طرق الدفع المتجاورة وعلى المجموعات المعلّمة", () => {
    expect(findFoldGroups(cols)).toEqual([{ id: "pay", label: "طرق الدفع", members: ["__b_cash", "__b_instapay", "__b_wallet", "__b_bank"] }]);
    expect(findFoldGroups([{ key: "a", header: "نقدي" }, { key: "b", header: "الإجمالي" }])).toEqual([]);
    expect(findFoldGroups([{ key: "x", header: "س", group: "الضريبة" }, { key: "y", header: "ص", group: "الضريبة" }])[0]).toMatchObject({ id: "g:الضريبة", members: ["x", "y"] });
  });
  it("الطي يجعلها عموداً واحداً «طرق الدفع» يعرض ما فيه قيمة، والفتح يرجعها", async () => {
    const rows = [{ id: "1", no: "IN1", __b_cash: 20000, __b_instapay: 3800, __b_wallet: 0, __b_bank: 0, total: 23800 }];
    const { container } = render(<DataTable columns={cols as any} rows={rows as any} getRowKey={(r: any) => r.id} />);
    await openMenu();
    await act(async () => { fireEvent.click(screen.getByTestId("cols-fold-pay")); });
    expect(heads(container)).toEqual(["no", "__fold_pay", "total"]);
    const cell = container.querySelector("[data-fold-cell]") as HTMLElement;
    const shown = Array.from(cell.querySelectorAll("[data-gm]")).filter((n) => !n.hasAttribute("data-gm-empty")).map((n) => n.textContent?.replace(/\s+/g, " ").trim());
    expect(shown).toEqual(["نقدي 20000", "انستاباي 3800"]);
    // يفتح من السهم في عنوانه
    await act(async () => { fireEvent.click(container.querySelector("[data-fold-toggle]") as HTMLElement); });
    expect(heads(container)).toEqual(["no", "__b_cash", "__b_instapay", "__b_wallet", "__b_bank", "total"]);
  });
});

describe("٣. التخطيطات المحفوظة", () => {
  it("حفظ / تطبيق / حذف كنسخة من مفاتيح الجدول", () => {
    const keys = ["colh:v1:/x:t", "colm:v1:/x:t"];
    localStorage.setItem("colh:v1:/x:t", JSON.stringify(["المبلغ"]));
    saveLayout("coll:v1:/x:t", "  مراجعة  آخر اليوم ", keys);
    expect(loadLayouts("coll:v1:/x:t").map((l) => l.name)).toEqual(["مراجعة آخر اليوم"]);
    expect(currentLayout(loadLayouts("coll:v1:/x:t"), keys)).toBe("مراجعة آخر اليوم");
    localStorage.removeItem("colh:v1:/x:t");
    localStorage.setItem("colm:v1:/x:t", "{\"zebra\":true}");
    expect(currentLayout(loadLayouts("coll:v1:/x:t"), keys)).toBe(null);
    const changed = applyLayout(loadLayouts("coll:v1:/x:t")[0], keys);
    expect(changed.sort()).toEqual(keys.sort());
    expect(localStorage.getItem("colh:v1:/x:t")).toBe(JSON.stringify(["المبلغ"]));
    expect(localStorage.getItem("colm:v1:/x:t")).toBe(null);
    expect(deleteLayout("coll:v1:/x:t", "مراجعة آخر اليوم")).toEqual([]);
  });
  it("من القائمة: احفظ ثم غيّر ثم طبّق فيرجع العمود المخفي والترتيب", async () => {
    const cols = [{ key: "no", header: "رقم" }, { key: "name", header: "العميل" }, { key: "amount", header: "المبلغ", numeric: true }];
    const rows = [{ id: "1", no: "A1", name: "أحمد", amount: 10 }, { id: "2", no: "A2", name: "منى", amount: 20 }];
    const { container } = render(<DataTable columns={cols as any} rows={rows as any} getRowKey={(r: any) => r.id} />);
    await openMenu();
    await act(async () => { fireEvent.click(screen.getByTestId("col-up-المبلغ")); });
    await act(async () => { fireEvent.click(screen.getByTestId("col-switch-العميل")); });
    await act(async () => { fireEvent.click(screen.getByTestId("cols-tab-layouts")); });
    await act(async () => { fireEvent.change(screen.getByTestId("cols-layout-name"), { target: { value: "مختصر المبالغ" } }); });
    await act(async () => { fireEvent.click(screen.getByTestId("cols-layout-save")); });
    // نرجع كل شيء كما كان
    await act(async () => { fireEvent.click(screen.getByTestId("cols-tab-columns")); });
    await act(async () => { fireEvent.click(screen.getByTestId("col-switch-العميل")); });
    await act(async () => { fireEvent.click(screen.getByTestId("cols-reset-order")); });
    expect(heads(container)).toEqual(["no", "name", "amount"]);
    // تطبيق التخطيط
    await act(async () => { fireEvent.click(screen.getByTestId("cols-tab-layouts")); });
    await act(async () => { fireEvent.click(screen.getByTestId("cols-layout-مختصر المبالغ")); });
    expect(heads(container)).toEqual(["no", "amount", "name"]);
    const hide = Object.entries(localStorage).find(([k]) => k.startsWith("colh:v1:"));
    expect(hide && JSON.parse(hide[1])).toEqual(["العميل"]);
    expect(screen.getByTestId("cols-layout-مختصر المبالغ").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("٤. تجميع الصفوف", () => {
  const cols = [{ key: "no", header: "الرقم" }, { key: "party", header: "العميل" }, { key: "amount", header: "المبلغ", numeric: true }];
  const rows = [
    { id: "1", no: "IN48363", party: "احمد عكاشة ملوي", amount: 65550 },
    { id: "2", no: "IN48360", party: "عبدة ضيف", amount: 10000 },
    { id: "3", no: "IN48351", party: "احمد عكاشة ملوي", amount: 20150 },
    { id: "4", no: "IN48340", party: "عبدة ضيف", amount: 9100 },
    { id: "5", no: "IN48333", party: "احمد عكاشة ملوي", amount: 12500 },
  ];
  it("يجمع حسب العميل بترتيب أول ظهور، ولكل مجموعة عددها وإجماليها، ويُقفل ويُفتح", async () => {
    const { container } = render(<DataTable columns={cols as any} rows={rows as any} getRowKey={(r: any) => r.id} />);
    await openMenu();
    await act(async () => { fireEvent.click(screen.getByTestId("cols-tab-rows")); });
    await act(async () => { fireEvent.change(screen.getByTestId("cols-group-by"), { target: { value: "party" } }); });
    const titles = Array.from(container.querySelectorAll("tbody[data-dt-ghead] td")).map((td) => td.textContent?.replace(/\s+/g, " ").trim());
    expect(titles).toEqual([
      "▾احمد عكاشة ملوي3 صفوف · المبلغ 98,200",
      "▾عبدة ضيف2 صفوف · المبلغ 19,100",
    ]);
    const bodies = Array.from(container.querySelectorAll("tbody[data-dt-gbody]"));
    expect(bodies.map((b) => Array.from((b as HTMLTableSectionElement).rows).map((r) => r.cells[0].textContent))).toEqual([["IN48363", "IN48351", "IN48333"], ["IN48360", "IN48340"]]);
    await act(async () => { fireEvent.click(screen.getAllByTestId("dt-group-toggle")[1]); });
    expect(bodies[1].hasAttribute("data-dt-closed")).toBe(true);
    expect(screen.getAllByTestId("dt-group-toggle")[1].getAttribute("aria-expanded")).toBe("false");
    // اقفل الكل / افتح الكل
    await act(async () => { fireEvent.click(screen.getByTestId("cols-groups-open")); });
    expect(container.querySelectorAll("tbody[data-dt-closed]").length).toBe(0);
    await act(async () => { fireEvent.click(screen.getByTestId("cols-groups-close")); });
    expect(container.querySelectorAll("tbody[data-dt-closed]").length).toBe(2);
    // بدون تجميع
    await act(async () => { fireEvent.change(screen.getByTestId("cols-group-by"), { target: { value: "" } }); });
    expect(container.querySelectorAll("tbody[data-dt-ghead]").length).toBe(0);
    expect(container.querySelectorAll("tbody > tr[data-dt-key]").length).toBe(5);
  });
  it("عمود التاريخ يُجمع باليوم", async () => {
    const c2 = [{ key: "no", header: "الرقم" }, { key: "date", header: "التاريخ" }];
    const r2 = [{ id: "1", no: "A", date: "14/11/2026 3:25 م" }, { id: "2", no: "B", date: "14/11/2026 5:10 م" }, { id: "3", no: "C", date: "15/11/2026 9:00 ص" }];
    localStorage.setItem(`colg:v1:${window.location.pathname}:t`, "date");
    const { container } = render(<DataTable columns={c2 as any} rows={r2 as any} getRowKey={(r: any) => r.id} />);
    await act(async () => {});
    const titles = Array.from(container.querySelectorAll("tbody[data-dt-ghead] button")).map((b) => b.textContent?.replace("▾", "").trim());
    expect(titles).toEqual(["14/11/2026", "15/11/2026"]);
  });
});

describe("٥. معاينة الطباعة", () => {
  it("تنسخ الأعمدة والصفوف الظاهرة فقط بدون ✓ والإجراءات", () => {
    const t = document.createElement("table");
    t.innerHTML = `<thead><tr><th><input type="checkbox"></th><th>الرقم</th><th style="display:none">مخفي</th><th>المبلغ</th><th data-actions>إجراءات</th></tr></thead>
      <tbody><tr><td><input type="checkbox"></td><td>IN1</td><td>x</td><td>10</td><td><button>عرض</button></td></tr>
      <tr hidden><td></td><td>IN2</td><td>y</td><td>20</td><td></td></tr>
      <tr data-xf-detail><td colspan="5">تفاصيل</td></tr></tbody>`;
    document.body.appendChild(t);
    const c = printableTable(t);
    expect(Array.from(c.querySelectorAll("thead th")).map((th) => th.textContent)).toEqual(["الرقم", "المبلغ"]);
    expect(Array.from(c.querySelectorAll("tbody tr")).map((tr) => tr.textContent)).toEqual(["IN110", "تفاصيل"]);
    expect((c.querySelector("tbody td[colspan]") as HTMLTableCellElement).colSpan).toBe(2);
    expect(c.querySelector("input,button")).toBe(null);
    t.remove();
  });
  it("عدد الصفحات من ارتفاع المحتوى على A4", () => {
    expect(pageBox("portrait")).toEqual({ width: 718, height: 1047 });
    expect(pagesFor(1000, "portrait")).toBe(1);
    expect(pagesFor(1047, "portrait")).toBe(1);
    expect(pagesFor(1049, "portrait")).toBe(2);
    expect(pagesFor(2200, "landscape")).toBe(4);
  });
  it("الزر في قائمة الجدول يفتح المعاينة", async () => {
    const cols = [{ key: "no", header: "رقم" }, { key: "name", header: "العميل" }];
    render(<DataTable columns={cols as any} rows={[{ id: "1", no: "A1", name: "أحمد" }, { id: "2", no: "A2", name: "منى" }] as any} getRowKey={(r: any) => r.id} />);
    await openMenu();
    await act(async () => { fireEvent.click(screen.getByTestId("cols-print-preview")); });
    expect(screen.getByTestId("print-preview")).toBeTruthy();
    expect(screen.getByTestId("pv-info").textContent).toContain("2 عمود — 2 صف");
    await act(async () => { fireEvent.click(screen.getByTestId("pv-close")); });
    expect(screen.queryByTestId("print-preview")).toBe(null);
  });
});

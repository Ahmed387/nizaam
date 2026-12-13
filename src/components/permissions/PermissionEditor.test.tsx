import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";
import { PermissionEditor } from "./PermissionEditor";
import { DEFAULT_ROLE_PERMISSIONS } from "@/lib/roles";
import { allowAllPage, effective, resetPage, setOverride } from "@/lib/permissionModel";

function Harness({ onChange }: { onChange?: (o: Record<string, boolean>) => void }) {
  const rp = { cashier: { ...DEFAULT_ROLE_PERMISSIONS.cashier } };
  const [o, setO] = useState<Record<string, boolean>>({});
  const upd = (n: Record<string, boolean>) => { setO(n); onChange?.(n); };
  return (
    <MemoryRouter>
      <PermissionEditor bind={{
        resetWord: "القالب",
        get: (k) => effective(["cashier"], rp, o, k),
        changed: (k) => k in o,
        // like the real employee screen: each change builds on the last one (a choice of three sets two keys)
        set: (k, v) => setO((prev) => { const n = setOverride(["cashier"], rp, prev, k, v); onChange?.(n); return n; }),
        resetPage: (ps) => upd(ps.reduce((acc, p) => resetPage(p, acc), o)),
        allowAll: (ps) => upd(ps.reduce((acc, p) => allowAllPage(["cashier"], rp, p, acc), o)),
        customizeHref: (p) => (p.route ? `${p.route.replace(":branch", "b1")}?perm_for=u1` : null),
      }} />
    </MemoryRouter>
  );
}

describe("PermissionEditor (by page, owner 2026-12-04)", () => {
  it("three tabs: branch pages, company pages, owner-only — no personal-expenses tab", () => {
    render(<Harness />);
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toMatch(/^صفحات الفرع.*من/);
    expect(tabs[1]).toMatch(/^صفحات الشركة/);
    expect(tabs[2]).toMatch(/^تعديل بموافقة المالك/);
    expect(screen.queryByRole("tab", { name: /المصاريف الشخصية/ })).toBeNull();
  });

  it("hiding a page with its card switch stores one override and marks it «متعدّل»", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(screen.getByRole("switch", { name: "إخفاء الرئيسية" }));
    expect(onChange).toHaveBeenLastCalledWith({ "dashboard.view": false });
    expect(screen.getAllByText(/متعدّل عن القالب/).length).toBeGreaterThan(0);
  });

  it("«الفواتير والمستندات» holds sales, purchases, reservations, returns, cash / credit and attachments", () => {
    render(<Harness />);
    const card = screen.getByTestId("perm-card-b_docs");
    expect(within(card).queryByTestId("perm-row-sales")).toBeNull(); // closed until opened
    fireEvent.click(within(card).getByRole("button", { name: "تفاصيل الفواتير والمستندات" }));
    for (const k of ["sales", "shipments", "preorders", "returns", "doc_class", "attachments"]) expect(within(card).getByTestId(`perm-row-${k}`)).toBeInTheDocument();
    expect(within(card).getByText(/من \d+ مسموح/)).toBeInTheDocument();
  });

  it("vouchers are inside «الخزينة»", () => {
    render(<Harness />);
    const card = screen.getByTestId("perm-card-b_treasury");
    fireEvent.click(within(card).getByRole("button", { name: "تفاصيل الخزينة" }));
    expect(within(card).getByTestId("perm-row-receipt_vouchers")).toBeInTheDocument();
    expect(within(card).getByTestId("perm-row-payment_vouchers")).toBeInTheDocument();
  });

  it("action chips switch create / update / delete", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const card = screen.getByTestId("perm-card-b_docs");
    fireEvent.click(within(card).getByRole("button", { name: "تفاصيل الفواتير والمستندات" }));
    fireEvent.click(within(within(card).getByTestId("perm-row-sales")).getByRole("button", { name: "يلغي" }));
    expect(onChange).toHaveBeenLastCalledWith({ "sales.delete": true });
  });

  it("«الكل مسموح» opens every key of every page of the card at once", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(within(screen.getByTestId("perm-card-b_docs")).getByRole("button", { name: /الكل مسموح/ }));
    const last = onChange.mock.calls.at(-1)![0];
    expect(last["sales.delete"]).toBe(true);
    expect(last["preorders.delete"]).toBe(true);
    expect(last["attachments.delete"]).toBe(true);
  });

  it("the owner-only tab: three choices for every edit (0323), a switch for the rest", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: /تعديل بموافقة المالك/ }));
    const sales = screen.getByRole("radiogroup", { name: /تعديل فواتير البيع/ });
    fireEvent.click(within(sales).getByRole("radio", { name: /ينتظر موافقتك/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ "doc_edit_sales.update": true }));
    fireEvent.click(within(sales).getByRole("radio", { name: /يعدل مباشرة/ }));
    const last = onChange.mock.calls.at(-1)![0];
    expect(last["doc_edit_sales.direct"]).toBe(true);
    expect(last["doc_edit_sales.update"]).not.toBe(true);
    for (const n of [/تعديل فواتير الشراء/, /تعديل المرتجعات/, /تعديل السندات/, /تغيير تصنيف السند/, /البيع بأقل من سعر الشراء/])
      expect(screen.getByRole("radiogroup", { name: n })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /تعديل الرصيد الافتتاحي/ })).toBeInTheDocument();
  });

  it("search finds a card on any tab", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("بحث في الصلاحيات"), { target: { value: "صافي الربح" } });
    expect(screen.getByText(/نتائج البحث/)).toBeInTheDocument();
    expect(screen.getByText("رؤية صافي الربح")).toBeInTheDocument();
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });

  it("every open page offers «افتح الصفحة وظبطها»; a hidden one does not", () => {
    render(<Harness />);
    const link = screen.getAllByRole("link", { name: /افتح الصفحة واضبطها/ })[0];
    expect(link.getAttribute("href")).toMatch(/^\/branch\/b1\/dashboard\?perm_for=u1/);
    const before = screen.getAllByRole("link", { name: /افتح الصفحة واضبطها/ }).length;
    fireEvent.click(screen.getByRole("switch", { name: "إخفاء الرئيسية" }));
    expect(screen.queryAllByRole("link", { name: /افتح الصفحة واضبطها/ }).length).toBe(before - 1);
  });

  it("shows the branch it is setting", () => {
    render(<MemoryRouter><PermissionEditor bind={{ resetWord: "القالب", get: () => true, changed: () => false, set: () => {}, resetPage: () => {}, allowAll: () => {}, scopeNote: "في فرع سكة تلة فقط" }} /></MemoryRouter>);
    expect(screen.getByText("في فرع سكة تلة فقط")).toBeInTheDocument();
  });

  it("«حوالة بين حسابين»: two switches — يعمل حوالة / يوافق على طلب فرع آخر — each its own key (owner 2026-12-13)", () => {
    let last: Record<string, boolean> = {};
    render(<Harness onChange={(o) => { last = o; }} />);
    fireEvent.click(screen.getAllByRole("tab")[2]);
    const row = screen.getByTestId("owner-row-contact_transfer");
    const make = within(row).getByRole("switch", { name: /يعمل حوالة/ });
    const approve = within(row).getByRole("switch", { name: /يوافق على طلب فرع آخر/ });
    fireEvent.click(approve);
    expect(last["contact_transfer.update"]).toBe(true);
    expect(last["contact_transfer.create"]).toBeUndefined();
    fireEvent.click(make);
    expect(last["contact_transfer.create"]).toBe(true);
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// the signed-in user may not see: one auto card, one tab, one column
const hidden = new Set<string>();
const auth = { isAdmin: false, isOwner: false, tenantId: "t1", branches: [] as any[], roleLabel: (r: string) => r, can: (k: string) => !hidden.has(k) };
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
const tables: Record<string, any[]> = {
  profiles: [{ name: "mohayassr07", username: "mohayassr07" }], user_roles: [{ role: "cashier" }], role_permissions: [], user_permissions: [], user_company_roles: [],
};
function q(table: string) {
  const res = { data: tables[table], error: null };
  const c: any = { select: () => c, eq: () => c, maybeSingle: () => Promise.resolve({ data: tables[table][0], error: null }), then: (f: any, r: any) => Promise.resolve(res).then(f, r) };
  return c;
}
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (t: string) => q(t), rpc: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

import { PermCustomizeProvider, PermCard, PermPart, autoPartId, autoButtons } from "./PermCustomize";
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/StatCard";
import { DataTable } from "@/components/DataTable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PermTable } from "@/components/PermTable";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { HeaderActionsMenu } from "@/components/layout/HeaderActionsMenu";

const Page = () => (
  <>
    <StatCard label="صافي الربح" value="10" icon={null} />
    <StatCard label="عدد الفواتير" value="3" icon={null} />
    <Tabs defaultValue="a">
      <TabsList><TabsTrigger value="a">تبويب أ</TabsTrigger><TabsTrigger value="b">تبويب ب</TabsTrigger></TabsList>
      <TabsContent value="a">محتوى أ</TabsContent>
      <TabsContent value="b">محتوى ب</TabsContent>
    </Tabs>
    <DataTable rows={[{ id: 1, name: "عميل", phone: "010" }]} columns={[{ key: "name", header: "الاسم" }, { key: "phone", header: "التليفون" }]} />
    <PermTable>
      <thead><tr><th>المنتج</th><th>الأسعار</th></tr></thead>
      <tbody><tr><td>غسالة</td><td>شراء 100</td></tr></tbody>
    </PermTable>
    <Card><CardHeader><CardTitle>أعلى العملاء</CardTitle></CardHeader><CardContent>محتوى الكارت</CardContent></Card>
    {autoButtons(<div><Button>تصدير Excel</Button><Button>موظف جديد</Button></div>)}
    <PermPart page="dashboard" part="collections" group>
      <PermCard label="وعاء نقدي"><div>كارت النقد</div></PermCard>
      <PermCard label="وعاء بنك"><div>كارت البنك</div></PermCard>
    </PermPart>
  </>
);
const show = (url: string) => render(<MemoryRouter initialEntries={[url]}><PermCustomizeProvider><Page /></PermCustomizeProvider></MemoryRouter>);

describe("every card, tab and column tags itself on a catalogue page", () => {
  beforeEach(() => { hidden.clear(); auth.isAdmin = false; auth.isOwner = false; sessionStorage.clear(); });

  it("ids are stable and match the database rule", () => {
    expect(autoPartId("card", "صافي الربح")).toBe(autoPartId("card", "صافي الربح"));
    expect(autoPartId("card", "صافي الربح")).not.toBe(autoPartId("card", "عدد الفواتير"));
    expect(`part.reports.${autoPartId("card", "صافي الربح")}.view`).toMatch(/^part\.[a-z0-9_]+\.[a-z0-9_]+\.view$/);
  });

  it("hides a card, a tab and a column the person may not see", () => {
    hidden.add(`part.reports.${autoPartId("card", "صافي الربح")}.view`);
    hidden.add("part.reports.tab_b.view");
    hidden.add("part.reports.col_phone.view");
    show("/branch/b1/reports");
    expect(screen.queryByText("صافي الربح")).toBeNull();
    expect(screen.getByText("عدد الفواتير")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "تبويب ب" })).toBeNull();
    expect(screen.getByRole("tab", { name: "تبويب أ" })).toBeInTheDocument();
    expect(screen.getByText("الاسم")).toBeInTheDocument();
    expect(screen.queryByText("التليفون")).toBeNull();
  });

  it("a plain table hides a column with CSS, and a Card by its title", async () => {
    hidden.add(`part.dashboard.${autoPartId("col", "الأسعار")}.view`);
    hidden.add(`part.dashboard.${autoPartId("card", "أعلى العملاء")}.view`);
    const { container } = show("/branch/b1/dashboard");
    // every <style> of the table: the column-resize layer adds its own beside the column-hiding one
    const css = () => Array.from(container.querySelectorAll("style")).map((x) => x.textContent ?? "").join("\n");
    await waitFor(() => expect(css()).toMatch(/nth-child\(2\)[^}]*\{[^}]*display: none/));
    expect(screen.queryByText("محتوى الكارت")).toBeNull();
    expect(screen.getByText("غسالة")).toBeInTheDocument();
  });

  it("a hidden button is gone for him", () => {
    hidden.add(`part.dashboard.${autoPartId("btn", "تصدير Excel")}.view`);
    show("/branch/b1/dashboard");
    expect(screen.queryByRole("button", { name: "تصدير Excel" })).toBeNull();
    expect(screen.getByRole("button", { name: "موظف جديد" })).toBeInTheDocument();
  });

  it("hides one card of a box without hiding the box", () => {
    hidden.add(`part.dashboard.${autoPartId("card", "وعاء بنك")}.view`);
    show("/branch/b1/dashboard");
    expect(screen.getByText("كارت النقد")).toBeInTheDocument();
    expect(screen.queryByText("كارت البنك")).toBeNull();
  });

  it("off a catalogue page nothing changes", () => {
    hidden.add("part.reports.col_phone.view");
    show("/somewhere/else");
    expect(screen.getByText("التليفون")).toBeInTheDocument();
  });

  it("in «افتح الصفحة وظبطها» each card, tab and column gets its own switch", async () => {
    auth.isAdmin = true; auth.isOwner = true;
    show("/branch/b1/dashboard?perm_for=u2"); // the cashier template opens the dashboard, so all six start «ظاهر»
    await screen.findByRole("region", { name: "شريط ضبط الصفحة" });
    expect(await screen.findByRole("button", { name: /إخفاء كارت «صافي الربح» عن mohayassr07/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /إخفاء تبويب «تبويب ب» عن mohayassr07/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /إخفاء عمود التليفون عن mohayassr07/ }));
    expect(screen.getByRole("button", { name: /إظهار عمود التليفون عن mohayassr07/ })).toBeInTheDocument();
    expect(screen.getByText(/1 مخفي من 14/)).toBeInTheDocument();
    // the page's buttons too
    expect(screen.getByRole("button", { name: /إخفاء زر «تصدير Excel» عن mohayassr07/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /إخفاء زر «موظف جديد» عن mohayassr07/ })).toBeInTheDocument();
    // a box of several cards: the box has a switch and every card inside has its own
    expect(screen.getByRole("button", { name: /إخفاء كارت «وعاء نقدي» عن mohayassr07/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /إخفاء كارت «وعاء بنك» عن mohayassr07/ })).toBeInTheDocument();
    // a plain <table> and a titled Card get their switches too
    expect(await screen.findByRole("button", { name: /إخفاء عمود الأسعار عن mohayassr07/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /إخفاء كارت «أعلى العملاء» عن mohayassr07/ })).toBeInTheDocument();
  });

  it("a print / export / «… جديد» button in a page's body gets its own switch; other buttons don't (owner 2026-11-29)", () => {
    hidden.add(`part.reports.${autoPartId("btn", "طباعة الكشف")}.view`);
    hidden.add(`part.reports.${autoPartId("btn", "سند جديد")}.view`);
    hidden.add(`part.reports.${autoPartId("btn", "حفظ")}.view`);
    render(<MemoryRouter initialEntries={["/branch/b1/reports"]}><PermCustomizeProvider>
      <div><Button>طباعة الكشف</Button><Button>سند جديد</Button><Button>تصدير PDF</Button><Button>حفظ</Button></div>
    </PermCustomizeProvider></MemoryRouter>);
    expect(screen.queryByRole("button", { name: "طباعة الكشف" })).toBeNull();
    expect(screen.queryByRole("button", { name: "سند جديد" })).toBeNull();
    expect(screen.getByRole("button", { name: "تصدير PDF" })).toBeInTheDocument();
    // «حفظ» is not a switched button: a rule for it changes nothing
    expect(screen.getByRole("button", { name: "حفظ" })).toBeInTheDocument();
  });

  it("«⋮ الإجراءات»: an item hidden for him is not listed; while setting the page each item has its own switch", async () => {
    const items = [{ label: "تصدير Excel", onClick: () => {} }, { label: "الأرشيف", onClick: () => {} }];
    const menu = (url: string) => render(<MemoryRouter initialEntries={[url]}><PermCustomizeProvider><HeaderActionsMenu items={items} /></PermCustomizeProvider></MemoryRouter>);
    // both hidden → no menu at all
    hidden.add(`part.dashboard.${autoPartId("btn", "تصدير Excel")}.view`);
    hidden.add(`part.dashboard.${autoPartId("btn", "الأرشيف")}.view`);
    const a = menu("/branch/b1/dashboard");
    expect(screen.queryByTestId("header-actions")).toBeNull();
    a.unmount();
    // one hidden → the menu lists only the other
    hidden.delete(`part.dashboard.${autoPartId("btn", "الأرشيف")}.view`);
    const b = menu("/branch/b1/dashboard");
    const trigger = screen.getByTestId("header-actions");
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "الأرشيف" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "تصدير Excel" })).toBeNull();
    b.unmount();
    // the owner setting the page for him: every item is a button with its own «ظاهر / مخفي»
    hidden.clear(); auth.isAdmin = true; auth.isOwner = true;
    menu("/branch/b1/dashboard?perm_for=u2");
    expect(await screen.findByRole("button", { name: /إخفاء زر «تصدير Excel» عن mohayassr07/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /إخفاء زر «الأرشيف» عن mohayassr07/ })).toBeInTheDocument();
  });

  it("a tab with an icon is named by its words, never its inner value", async () => {
    auth.isAdmin = true; auth.isOwner = true;
    render(<MemoryRouter initialEntries={["/branch/b1/dashboard?perm_for=u2"]}><PermCustomizeProvider>
      <Tabs defaultValue="list"><TabsList><TabsTrigger value="list"><span aria-hidden="true">★</span> قائمة الموظفين</TabsTrigger></TabsList><TabsContent value="list">x</TabsContent></Tabs>
    </PermCustomizeProvider></MemoryRouter>);
    expect(await screen.findByRole("button", { name: /إخفاء تبويب «★ قائمة الموظفين» عن mohayassr07/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /تبويب «list»/ })).toBeNull();
  });

});

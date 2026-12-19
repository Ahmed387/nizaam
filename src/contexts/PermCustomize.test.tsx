import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const auth = { isAdmin: false, isOwner: false, tenantId: "t1", branches: [] as any[], roleLabel: (r: string) => r, can: (k: string) => k !== "part.dashboard.till_balance.view", canInBranch: (k: string) => k !== "part.dashboard.till_balance.view" };
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));

const rpc = vi.fn();
const tables: Record<string, any[]> = {
  profiles: [{ name: "mohayassr07", username: "mohayassr07" }],
  user_roles: [{ role: "cashier" }],
  role_permissions: [],
  user_permissions: [{ permission_key: "part.dashboard.sales_month.view", allowed: false }],
  user_company_roles: [],
};
const writes: any[] = [];
function q(table: string) {
  const res = { data: tables[table], error: null };
  const c: any = {
    select: () => c, eq: () => c, maybeSingle: () => Promise.resolve({ data: tables[table]?.[0] ?? null, error: null }),
    upsert: (rows: any, o: any) => { writes.push({ table, op: "upsert", rows, o }); return Promise.resolve({ error: null }); },
    update: (x: any) => { writes.push({ table, op: "update", x }); return c; },
    then: (f: any, r: any) => Promise.resolve(res).then(f, r),
  };
  return c;
}
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (t: string) => q(t), rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { PermCustomizeProvider, PermNeed, PermPart } from "./PermCustomize";
import { PermGate } from "@/components/ProtectedRoute";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

/** «حفظ» opens the summary first (owner 2026-12-03); «تأكيد الحفظ» saves. */
async function saveAndConfirm() {
  fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
  fireEvent.click(await screen.findByRole("button", { name: "تأكيد الحفظ" }));
}

const Page = () => (
  <>
    <PermPart page="dashboard" part="sales_today"><div>كارت مبيعات اليوم</div></PermPart>
    <PermPart page="dashboard" part="sales_month"><div>كارت مبيعات الشهر</div></PermPart>
    <PermPart page="dashboard" part="till_balance"><div>كارت رصيد الخزينة</div></PermPart>
  </>
);
const show = (url: string) => render(<MemoryRouter initialEntries={[url]}><PermCustomizeProvider><Page /></PermCustomizeProvider></MemoryRouter>);

describe("PermPart — normal use", () => {
  beforeEach(() => { auth.isAdmin = false; auth.isOwner = false; rpc.mockReset(); sessionStorage.clear(); });

  it("shows the card when the user can see it and hides it otherwise", () => {
    show("/branch/b1/dashboard");
    expect(screen.getByText("كارت مبيعات اليوم")).toBeInTheDocument();
    expect(screen.queryByText("كارت رصيد الخزينة")).toBeNull();
  });

  it("an employee who adds ?perm_for gets nothing special", () => {
    show("/branch/b1/dashboard?perm_for=u2");
    expect(screen.queryByRole("region", { name: "شريط ضبط الصفحة" })).toBeNull();
  });
});

describe("PermPart — customize on the page (owner)", () => {
  beforeEach(() => { auth.isAdmin = true; auth.isOwner = true; rpc.mockReset(); rpc.mockResolvedValue({ data: 1, error: null }); sessionStorage.clear(); });

  it("puts a show / hide button on every card for that employee", async () => {
    show("/branch/b1/dashboard?perm_for=u2");
    expect(await screen.findByRole("region", { name: "شريط ضبط الصفحة" })).toBeInTheDocument();
    expect(await screen.findByText(/تضبط ما يظهر لـ mohayassr07/)).toBeInTheDocument();
    // his saved override hides «مبيعات الشهر»
    expect(await screen.findByRole("button", { name: /إظهار مبيعات الشهر عن mohayassr07/ })).toBeInTheDocument();
    expect(await screen.findByText(/1 مخفي من 3/)).toBeInTheDocument();
  });

  it("hides a card, previews as him, and saves through save_user_permissions", async () => {
    show("/branch/b1/dashboard?perm_for=u2");
    fireEvent.click(await screen.findByRole("button", { name: /إخفاء رصيد الخزينة عن mohayassr07/ }));
    expect(screen.getByText(/2 مخفي من 3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "اعرضها كما يراها" }));
    expect(screen.queryByText("كارت رصيد الخزينة")).toBeNull();
    expect(screen.getByText("كارت مبيعات اليوم")).toBeInTheDocument();
    await saveAndConfirm();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_user_permissions", {
      p_user: "u2",
      p_rows: [{ key: "part.dashboard.sales_month.view", allowed: false }, { key: "part.dashboard.till_balance.view", allowed: false }],
    }));
  });

  it("«أظهر الكل» brings every card back", async () => {
    show("/branch/b1/dashboard?perm_for=u2");
    fireEvent.click(await screen.findByRole("button", { name: "أظهر الكل" }));
    expect(screen.getByText(/0 مخفي من 3/)).toBeInTheDocument();
  });
});

describe("per-branch customize («هذا الفرع فقط»)", () => {
  beforeEach(() => { auth.isAdmin = true; auth.isOwner = true; rpc.mockReset(); rpc.mockResolvedValue({ data: 1, error: null }); sessionStorage.clear(); });

  it("with perm_scope=branch a hidden card is saved for this branch only", async () => {
    show("/branch/b1/dashboard?perm_for=u2&perm_scope=branch");
    expect(await screen.findByRole("radio", { name: "هذا الفرع فقط" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: /إخفاء رصيد الخزينة عن mohayassr07/ }));
    await saveAndConfirm();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_user_permissions", {
      p_user: "u2",
      p_rows: [{ key: "part.dashboard.sales_month.view", allowed: false }, { key: "part.dashboard.till_balance.view", allowed: false, branch: "b1" }],
    }));
  });

  it("«كل الفروع» saves the rule for every branch", async () => {
    show("/branch/b1/dashboard?perm_for=u2&perm_scope=branch");
    fireEvent.click(await screen.findByRole("radio", { name: "كل الفروع" }));
    fireEvent.click(screen.getByRole("button", { name: /إخفاء رصيد الخزينة عن mohayassr07/ }));
    await saveAndConfirm();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_user_permissions", {
      p_user: "u2",
      p_rows: [{ key: "part.dashboard.sales_month.view", allowed: false }, { key: "part.dashboard.till_balance.view", allowed: false }],
    }));
  });
});

describe("customize a whole role on the page (owner 2026-10-25)", () => {
  beforeEach(() => { auth.isAdmin = true; auth.isOwner = true; writes.length = 0; sessionStorage.clear(); tables.permission_templates = [{ id: "tp1", name: "مندوب مبيعات", base_role: "cashier", perms: {} }]; });

  it("?perm_role=cashier hides a card for every cashier — saved into the role", async () => {
    show("/branch/b1/dashboard?perm_role=cashier");
    expect(await screen.findByText(/تضبط دور «cashier» — يُطبَّق على كل الموظفين الذين لهم هذا الدور/)).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "هذا الفرع فقط" })).toBeNull(); // a role is for every branch
    fireEvent.click(screen.getByRole("button", { name: /إخفاء رصيد الخزينة عن cashier/ }));
    await saveAndConfirm();
    await waitFor(() => expect(writes.find((w) => w.table === "role_permissions")).toMatchObject({
      op: "upsert", rows: [{ tenant_id: "t1", role: "cashier", permission_key: "part.dashboard.till_balance.view", allowed: false }],
    }));
  });

  it("?perm_role=tpl:<id> saves into the company role", async () => {
    show("/branch/b1/dashboard?perm_role=tpl:tp1");
    expect(await screen.findByText(/تضبط دور «مندوب مبيعات»/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /إخفاء رصيد الخزينة عن مندوب مبيعات/ }));
    await saveAndConfirm();
    await waitFor(() => expect(writes.find((w) => w.table === "permission_templates")).toMatchObject({ op: "update", x: { perms: { "part.dashboard.till_balance.view": false } } }));
  });

  it("stays on when moving to another page without the query, until «خروج»", async () => {
    const { unmount } = show("/branch/b1/dashboard?perm_for=u2");
    await screen.findByRole("region", { name: "شريط ضبط الصفحة" });
    unmount();
    show("/branch/b1/dashboard");
    expect(await screen.findByRole("region", { name: "شريط ضبط الصفحة" })).toBeInTheDocument();
  });
});


describe("save summary and linked balance cards (owner 2026-12-03)", () => {
  beforeEach(() => { auth.isAdmin = true; auth.isOwner = true; rpc.mockReset(); rpc.mockResolvedValue({ data: 1, error: null }); sessionStorage.clear(); });

  it("«حفظ» shows what will be shown / hidden and the changes; «الرجوع للتعديل» saves nothing", async () => {
    show("/branch/b1/dashboard?perm_for=u2");
    fireEvent.click(await screen.findByRole("button", { name: /إخفاء رصيد الخزينة عن mohayassr07/ }));
    fireEvent.click(screen.getByRole("button", { name: "حفظ" }));
    const dlg = await screen.findByTestId("perm-save-summary");
    expect(dlg).toHaveTextContent("حفظ ما سيظهر لـ mohayassr07");
    expect(screen.getByRole("region", { name: "سيظهر" })).toHaveTextContent("مبيعات اليوم");
    expect(screen.getByRole("region", { name: "سيختفي" })).toHaveTextContent(/رصيد الخزينة.*مبيعات الشهر|مبيعات الشهر.*رصيد الخزينة/);
    expect(screen.getByRole("region", { name: "ما تغير" })).toHaveTextContent(/رصيد الخزينة: ظاهر ← مخفي/);
    fireEvent.click(screen.getByRole("button", { name: "الرجوع للتعديل" }));
    await waitFor(() => expect(screen.queryByTestId("perm-save-summary")).toBeNull());
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a card that needs «أرصدة الخزينة والأوعية» has ONE switch: showing it opens the permission too", async () => {
    render(<MemoryRouter initialEntries={["/branch/b1/dashboard?perm_for=u2"]}><PermCustomizeProvider>
      <PermNeed perm="treasury_balances.view"><PermPart page="dashboard" part="sales_today" label="كارت الرصيد"><div>كارت الرصيد</div></PermPart></PermNeed>
    </PermCustomizeProvider></MemoryRouter>);
    // the cashier has no treasury_balances.view: the card shows hidden even though the card itself has no rule
    // 2026-12-04: the permission it needs is closed for him → «مقفول عليه — فعّلها له»
    const grant = await screen.findByRole("button", { name: /فعّل .* عن mohayassr07/ });
    expect(grant).toHaveTextContent("مقفول عليه — فعّلها له");
    fireEvent.click(grant);
    expect(screen.getByRole("button", { name: /إخفاء .* عن mohayassr07/ })).toBeInTheDocument();
    await saveAndConfirm();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_user_permissions", {
      p_user: "u2",
      p_rows: [{ key: "part.dashboard.sales_month.view", allowed: false }, { key: "treasury_balances.view", allowed: true }],
    }));
  });

  it("a button behind a permission he lacks is drawn with «فعّلها له» — it opens that permission for him (owner 2026-12-04)", async () => {
    render(<MemoryRouter initialEntries={["/branch/b1/dashboard?perm_for=u2"]}><PermCustomizeProvider>
      <PermGate perm="sales.delete" branch="b1"><Button>إلغاء الفاتورة</Button></PermGate>
    </PermCustomizeProvider></MemoryRouter>);
    const grant = await screen.findByRole("button", { name: /فعّل .*إلغاء الفاتورة.* عن mohayassr07/ });
    expect(grant).toHaveTextContent("مقفول عليه — فعّلها له");
    fireEvent.click(grant);
    await saveAndConfirm();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_user_permissions", {
      p_user: "u2",
      p_rows: [{ key: "part.dashboard.sales_month.view", allowed: false }, { key: "sales.delete", allowed: true }],
    }));
  });
  it("a tab that also needs its own permission (قائمة اسعار الشركات) shows «مخفي» until that permission is open — the eye opens it (owner 2026-12-19)", async () => {
    render(<MemoryRouter initialEntries={["/branch/b1/inventory?perm_for=u2"]}><PermCustomizeProvider>
      <Tabs defaultValue="products"><TabsList>
        <TabsTrigger value="products">الأصناف</TabsTrigger>
        <TabsTrigger value="price_list" need="admin_catalog_pricelist.view">قائمة اسعار الشركات</TabsTrigger>
      </TabsList><TabsContent value="products">x</TabsContent></Tabs>
    </PermCustomizeProvider></MemoryRouter>);
    // before 2026-12-19 this eye said «ظاهر» (the tab part follows المخزون) while the tab stayed closed for him
    const grant = await screen.findByRole("button", { name: /فعّل .*قائمة اسعار الشركات.* عن mohayassr07/ });
    expect(grant).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(grant);
    expect(screen.getByRole("button", { name: /إخفاء .*قائمة اسعار الشركات.* عن mohayassr07/ })).toHaveAttribute("aria-pressed", "true");
    await saveAndConfirm();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("save_user_permissions", {
      p_user: "u2",
      p_rows: [{ key: "part.dashboard.sales_month.view", allowed: false }, { key: "admin_catalog_pricelist.view", allowed: true }],
    }));
  });
});

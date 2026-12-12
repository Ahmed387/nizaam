// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpcMock = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpcMock(...a) } }));
import { addProblem, addShortcut, loadShortcuts, MAX_SHORTCUTS, pageLabel, readLocal, removeShortcut, safePath, shortcutPath, type Shortcut } from "./shortcuts";

const U = "u1";
const many = (n: number): Shortcut[] => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, label: `صفحة ${i}`, path: `/admin/p${i}` }));
beforeEach(() => { localStorage.clear(); rpcMock.mockReset(); });

describe("the address a shortcut keeps", () => {
  it("keeps the tab, drops one-moment params", () => {
    expect(shortcutPath("/branch/b1/treasury", "?tab=transfers")).toBe("/branch/b1/treasury?tab=transfers");
    expect(shortcutPath("/admin/inbox", "?cat=eta&perm_for=x")).toBe("/admin/inbox?cat=eta");
    expect(shortcutPath("/branch/b1/sales/new", "?edit=5")).toBe("/branch/b1/sales/new");
  });
  it("is always an address inside the app", () => {
    expect(safePath("/admin/inbox")).toBe(true);
    expect(safePath("//evil.example")).toBe(false);
    expect(safePath("https://evil.example")).toBe(false);
    expect(safePath("/a b")).toBe(false);
  });
});

describe("what «+» may add", () => {
  it("refuses a page already there, a ninth one, and a bad address", () => {
    expect(addProblem(many(2), "/admin/p1")).toBe("exists");
    expect(addProblem(many(MAX_SHORTCUTS), "/admin/new")).toBe("max");
    expect(addProblem([], "//x")).toBe("bad");
    expect(addProblem(many(2), "/admin/new")).toBeNull();
  });
});

describe("the label = the page's own title", () => {
  it("adds the open tab only when the address carries one", () => {
    document.body.innerHTML = `<main><h1> الخزينة </h1><button role="tab" data-state="inactive">الحركات</button><button role="tab" data-state="active">التحويلات (3)</button></main>`;
    expect(pageLabel(document, "")).toBe("الخزينة");
    expect(pageLabel(document, "?tab=transfers")).toBe("الخزينة — التحويلات");
  });
  it("a page with no heading takes its name from the side menu", () => {
    document.body.innerHTML = `<aside><a aria-current="page" href="/branch/b1">العمليات</a><a aria-current="page" href="/branch/b1/sales/new">فاتورة بيع جديدة</a></aside><main><div>…</div></main>`;
    expect(pageLabel(document, "")).toBe("فاتورة بيع جديدة");
  });
});

describe("the store", () => {
  it("works on the device alone while the server side is not there", async () => {
    rpcMock.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    const store = await loadShortcuts(U);
    expect(store).toEqual({ list: [], server: false });
    const list = await addShortcut(U, store, { label: "صندوق الوارد", path: "/admin/inbox" });
    expect(list).toHaveLength(1);
    expect(readLocal(U)[0].path).toBe("/admin/inbox");
    expect(rpcMock).toHaveBeenCalledTimes(1);          // only the first read — no write is sent to a server that is not there
    expect(await removeShortcut(U, { list, server: false }, list[0].id)).toEqual([]);
  });
  it("uploads the device's shortcuts once when the server side arrives empty", async () => {
    localStorage.setItem("shortcuts:v1:u1", JSON.stringify([{ id: "l-1", label: "الخزينة", path: "/branch/b1/treasury" }]));
    rpcMock.mockImplementation((name: string, args: any) => Promise.resolve(name === "my_shortcuts" ? { data: [], error: null }
      : { data: [{ id: "srv-1", label: args.p_label, path: args.p_path, hint: null }], error: null }));
    const store = await loadShortcuts(U);
    expect(store.server).toBe(true);
    expect(store.list).toEqual([{ id: "srv-1", label: "الخزينة", path: "/branch/b1/treasury", hint: null }]);
    expect(readLocal(U)[0].id).toBe("srv-1");
  });
  it("the account's list wins over the device", async () => {
    localStorage.setItem("shortcuts:v1:u1", JSON.stringify(many(3)));
    rpcMock.mockResolvedValue({ data: many(1), error: null });
    expect((await loadShortcuts(U)).list).toHaveLength(1);
    expect(readLocal(U)).toHaveLength(1);
  });
  it("says the limit in words", async () => {
    await expect(addShortcut(U, { list: many(MAX_SHORTCUTS), server: false }, { label: "x", path: "/admin/x" })).rejects.toThrow("الحد الأقصى 8 صفحات في المفضلة");
  });
});

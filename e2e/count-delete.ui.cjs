// 0416 «إلغاء الجرد» / «مسح الجرد» in the row menu + «الجرود النشطة / الملغاة» (owner «نفذ» 2026-12-19).
// Database faked in the browser; nothing is saved. Run after a build + preview: OUT_DIR=/tmp/x node e2e/count-delete.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "1329f6cc-a4a5-418c-9e91-cccd651b3142";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const S_CNT = "61000000-0000-4000-8000-000000000001", S_REV = "61000000-0000-4000-8000-000000000002";
const S_APP = "61000000-0000-4000-8000-000000000003", S_DONE = "61000000-0000-4000-8000-000000000004";
const S_DEL = "61000000-0000-4000-8000-000000000005", S_OLD = "61000000-0000-4000-8000-000000000006";
const CLERK = "85c76e60-0000-4000-8000-00000000c1e2";
const NAMES = ["شاشة ارماديلو 32 بوصة", "غسالة فريش 8 كيلو", "ثلاجة كريازى 12 قدم", "مروحة ميديا 18 بوصة", "سخان أوليمبك 10 لتر", "بوتاجاز ماستر شيف 5 شعلة", "مكواة بخار", "خلاط تورنيدو 1.5 لتر"];
const SYS = [8, 4, 3, 13, 5, 2, 6, 3], ACT = [6, 4, 4, 11, 5, 2, null, 3], COST = [4200, 11500, 16500, 1450, 3900, 7600, 650, 1200];
const mkItems = (sid, counted) => NAMES.map((n, i) => {
  const a = counted ? ACT[i] : (i < 3 ? ACT[i] : null);
  const actual = a == null ? (counted ? 0 : null) : a;
  return { id: `${sid.slice(-1)}i${i}`, session_id: sid, product_id: `p${i}`, product_code: String(1101 + i), product_name: n, unit: "قطعة",
    system_quantity: SYS[i], actual_quantity: actual, difference: actual == null ? 0 : actual - SYS[i], unit_cost: COST[i], reason: counted && actual !== SYS[i] ? (i === 0 ? "قطعتين اتباعوا ولم تُسجّل الفاتورة" : null) : null,
    not_counted: counted && a == null };
});
function makeDb() {
  const it = [...mkItems(S_CNT, false), ...mkItems(S_REV, true), ...mkItems(S_APP, true), ...mkItems(S_DONE, true), ...mkItems(S_DEL, true), ...mkItems(S_OLD, false)];
  const sess = (id, status, at, extra = {}) => ({ id, tenant_id: T, branch_id: B1, status, created_at: at, created_by: OWNER, notes: null, scope: null,
    branches: { name: "معرض سكة تلة" }, inventory_session_items: it.filter((x) => x.session_id === id), ...extra });
  return { calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "owner", tenant_id: T, is_active: true }, { id: CLERK, name: "محمود أمين المخزن", username: "clerk", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [], role_permissions: [], user_permissions: [], permission_templates: [], transfer_fees: [], settings: [],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "FR-004", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    inventory_sessions: [sess(S_CNT, "counting", "2026-12-19T08:00:00Z", { created_by: CLERK, session_number: 41 }),
      sess(S_DEL, "cancelled", "2026-11-20T09:00:00Z", { session_number: 30, cancel_kind: "deleted", cancelled_by: OWNER, cancelled_at: "2026-12-19T03:40:00Z", cancel_reason: "اتعد غلط", approved_at: "2026-11-21T10:00:00Z" }),
      sess(S_OLD, "cancelled", "2026-11-10T09:00:00Z", { session_number: 28, cancel_kind: "cancelled", cancelled_by: OWNER, cancelled_at: "2026-11-10T12:00:00Z", cancel_reason: null }), sess(S_REV, "reviewing", "2026-12-16T16:10:52Z", { counted_at: "2026-12-16T19:00:00Z" }),
      sess(S_APP, "pending_approval", "2026-12-14T12:55:13Z"), sess(S_DONE, "closed", "2026-12-01T09:00:00Z", { session_number: 35, approved_by: OWNER, approved_at: "2026-12-02T10:00:00Z" })],
    inventory_session_items: it, inventory_item_doc_links: [], employees: [], equity_partners: [],
    products: NAMES.map((n, i) => ({ id: `p${i}`, name: n, sku: String(1101 + i), branch_id: B1, quantity: SYS[i], avg_cost: COST[i], cost_price: 0, archived_at: null })),
  };
}
const RPC = {
  count_moved_products: [],
  count_unlinked_docs: (b) => b.p_session === S_REV ? [{ item_id: `${S_REV.slice(-1)}i0`, code: "1101", name: NAMES[0], difference: -2, kind: "sale", doc_id: "d1", number: "IN48514", at: "2026-12-17T11:20:00Z", effect: -2 }] : [],
  count_confirm_candidates: [], count_confirm_results: [], count_confirm_pending: { status: "reviewing", blocked: 0, items: [] },
  count_refresh_system: { changes: [] },
  count_delete_preview: {
    approved_at: "2026-12-02T10:00:00Z", provisional: false,
    ops: [{ kind: "بيع", doc: "IN48514", at: "2026-12-05T11:20:00Z", item: NAMES[0], qty: -2 }, { kind: "شراء", doc: null, at: "2026-12-06T09:00:00Z", item: NAMES[3], qty: 6 }],
    paid: [{ who: "محمود أمين المخزن", doc: "SJ-0018", text: "سلفة عجز جرد خُصم منها 1,000.00" }],
    dry: { number: "JRDR-20261219060048614", reverted_value: 14000,
      items: [{ code: "1101", name: NAMES[0], before: 4, after: 6, change: 2 }, { code: "1104", name: NAMES[3], before: 1, after: -1, change: -2 }],
      negative: [{ code: "1104", name: NAMES[3], quantity: -1 }],
      people: [{ kind: "advance_refund", who: "محمود أمين المخزن", doc: "SJ-0018", amount: 1000, text: "سلفة عجز الجرد على محمود أمين المخزن (سند SJ-0018) خُصم منها 1,000.00 — يُلغى باقيها، ويُرد المخصوم مكافأة مع مرتب 2026-12" }],
      entries: [{ number: "JRDX-1", date: "2026-12-02", description: "عكس قيد جرد ممسوح — JRD-1", lines: [
        { code: "5600", account: "عجز/تالف مخزون", debit: 0, credit: 8400, description: "عكس: عجز جرد" }, { code: "1300", account: "المخزون", debit: 8400, credit: 0, description: "عكس: تخفيض المخزون" },
        { code: "1300", account: "المخزون", debit: 0, credit: 2900, description: "عكس: زيادة المخزون" }, { code: "4300", account: "فروقات جرد (زيادة مخزون)", debit: 2900, credit: 0, description: "عكس: إيراد فروقات جرد" }] }] },
  },
  count_delete_session: { ok: true },
  cancel_open_inventory_session: null,
};
function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "or"].includes(k) || k.includes(".")) continue;
    const m = /^(eq|neq|is|in)\.(.*)$/.exec(v); if (!m) continue;
    const [, op, raw] = m;
    rows = rows.filter((r) => {
      const x = r[k];
      if (op === "eq") return x === undefined || String(x) === raw;
      if (op === "neq") return String(x) !== raw;
      if (op === "is") return raw === "null" ? x == null : String(x) === raw;
      return raw.replace(/[()"]/g, "").split(",").includes(String(x));
    });
  }
  return rows;
}

async function open(browser, db, me) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ar-EG" });
  await ctx.addInitScript(() => { window.__E2E_REVIEW__ = true; });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => db.calls.push({ pageerror: String(e).slice(0, 300) }));
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(`${SB}/**`, async (route) => {
    const req = route.request(); const url = new URL(req.url()); const path = url.pathname;
    const json = (d, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(d) });
    if (path.startsWith("/auth/v1/user")) return json({ id: me, aud: "authenticated", app_metadata: {}, user_metadata: {} });
    if (path.startsWith("/auth/v1/")) return json({});
    if (path.startsWith("/functions/v1/")) return json({ ok: true });
    if (path.startsWith("/rest/v1/rpc/")) {
      const name = path.split("/").pop(); let body = {}; try { body = req.postDataJSON() || {}; } catch {}
      db.calls.push({ rpc: name, body });
      if (typeof RPC[name] === "function") return json(RPC[name](body));
      if (RPC[name]) return json(RPC[name]);
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { db.calls.push({ table, method }); return json([]); }
      const rows = filt(db[table] ?? [], url);
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}`, "access-control-allow-origin": "*", "access-control-expose-headers": "Content-Range" }, body: JSON.stringify(rows) });
    }
    return json({});
  });
  const sess = { access_token: jwt(me), refresh_token: "r", token_type: "bearer", expires_in: 31536000, expires_at: 4102444800, user: { id: me, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } };
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [`sb-${REF}-auth-token`, JSON.stringify(sess)]);
  return { ctx, page };
}




const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1200); };
const shot = (page, name, loc) => (loc ? loc.screenshot({ path: `${OUT}/${name}.png` }) : page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })).catch((e) => console.log("shot", name, String(e).slice(0, 120)));
let pass = 0, fail = 0;
/** the row's «⋮» menu, then its item (the real button stays mounted, hidden, so `has` finds the row) */
const menuItem = async (page, testId, label) => {
  const row = page.locator("tbody tr").filter({ has: page.getByTestId(testId) }).first();
  await row.getByTestId("row-actions").click(); await page.waitForTimeout(300);
  const item = page.locator('[data-testid="row-actions-menu"] [role=menuitem]').filter({ hasText: label }).first();
  const n = await item.count(); if (n) await item.click();
  await page.waitForTimeout(600);
  return n > 0;
};
const check = (name, ok, info = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✅" : "❌"} ${name}${info ? ` — ${info}` : ""}`); };
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { page } = await open(browser, db, OWNER);
  await page.setViewportSize({ width: 1280, height: 900 });
  const go = async () => { await page.goto(`${BASE}/branch/${B1}/inventory-count`); await settle(page); };
  await go();
  const rows = () => page.locator("tbody tr");
  check("تبويب «الجرود النشطة» ظاهر ومختار", await page.getByTestId("count-view-active").getAttribute("aria-selected") === "true");
  check("«الجرود الملغاة (2)» عليه العدد", (await page.getByTestId("count-view-cancelled").innerText()).includes("2"));
  const activeText = await page.locator("tbody").innerText();
  check("النشطة: الجرود الملغاة / الممسوحة مش فيها", !activeText.includes("اتعد غلط") && !activeText.includes("ممسوح"), activeText.slice(0, 120));
  check("النشطة: 4 جرود", (await rows().count()) === 4, `rows=${await rows().count()}`);
  check("الكروت فوق موجودة في النشطة", await page.getByTestId("count-status-tiles").count() === 1);
  check("«إلغاء الجرد» على الجرد المفتوح", await page.getByTestId(`count-cancel-${S_CNT}`).count() === 1);
  check("«مسح الجرد» على الجرد المعتمد فقط", await page.getByTestId(`count-delete-${S_DONE}`).count() === 1 && await page.getByTestId(`count-delete-${S_CNT}`).count() === 0);
  check("«إلغاء الجرد» مش على المعتمد", await page.getByTestId(`count-cancel-${S_DONE}`).count() === 0);
  await shot(page, "cd-1-active");

  // إلغاء الجرد: FormShell → راجع قبل التنفيذ → the RPC with the reason
  check("«إلغاء الجرد» في قائمة ⋮ للسطر", await menuItem(page, `count-cancel-${S_CNT}`, "إلغاء الجرد"));
  check("نافذة «إلغاء الجرد» اتفتحت", await page.getByTestId("count-cancel").count() > 0);
  check("مكتوب إن اللي فتح الجرد هيوصله إشعار", (await page.getByTestId("count-cancel-notify").innerText().catch(() => "")).includes("محمود"));
  await page.getByTestId("count-cancel-reason").fill("العد هيتعاد بكرة");
  await shot(page, "cd-2-cancel", page.getByTestId("count-cancel").first());
  await page.getByTestId("count-cancel-ok").click(); await page.waitForTimeout(600);
  if (process.env.DEBUG) { await page.screenshot({ path: `${OUT}/dbg.png` }); console.log("calls", JSON.stringify(db.calls.slice(-8))); }
  const rvt = await page.getByTestId("review-page").innerText({ timeout: 3000 }).catch(() => "");
  check("«راجع قبل التنفيذ» للإلغاء فيه الإشعار والسبب", rvt.includes("يصل إشعار لمن فتح الجرد") && rvt.includes("العد هيتعاد بكرة"), rvt.slice(0, 200));
  if (rvt) await shot(page, "cd-3-cancel-review", page.getByTestId("review-page"));
  await page.getByTestId("review-confirm").click(); await page.waitForTimeout(800);
  const cc = db.calls.find((c) => c.rpc === "cancel_open_inventory_session");
  check("الإلغاء نادى cancel_open_inventory_session بالسبب", !!cc && cc.body.p_session === S_CNT && cc.body.p_reason === "العد هيتعاد بكرة", JSON.stringify(cc?.body));

  // مسح الجرد: first warning (ops + paid) → review → the RPC
  await go();
  check("«مسح الجرد» في قائمة ⋮ للسطر", await menuItem(page, `count-delete-${S_DONE}`, "مسح الجرد")); await page.waitForTimeout(400);
  check("نافذة «مسح الجرد» اتفتحت", await page.getByTestId("count-delete").count() > 0);
  const w = await page.getByTestId("count-delete-warning").innerText().catch(() => "");
  check("الرسالة الأولى: «حصلت عمليات على هذا الجرد بعد اعتماده»", w.includes("حصلت عمليات"), w.slice(0, 80));
  check("الرسالة الأولى فيها العمليات (IN48514)", w.includes("IN48514") && w.includes("1 بيع"), w.slice(0, 200));
  check("الرسالة الأولى فيها اللي اتصرف (SJ-0018)", (await page.getByTestId("count-delete-paid").innerText().catch(() => "")).includes("SJ-0018"));
  await page.getByTestId("count-delete-reason").fill("اتعد غلط");
  await shot(page, "cd-4-delete-warning", page.getByTestId("count-delete").first());
  await page.getByTestId("count-delete-ok").click(); await page.waitForTimeout(800);
  const rev = await page.getByTestId("count-delete-review").innerText().catch(() => "");
  check("الرسالة التانية «راجع قبل التنفيذ»: الأصناف قبل ← بعد", rev.includes("1101") && rev.includes("4 → 6"), rev.slice(0, 120));
  check("المراجعة فيها القيد المعكوس بحساباته", rev.includes("عجز/تالف مخزون") && rev.includes("8,400"));
  check("المراجعة فيها الموظف والمكافأة", (await page.getByTestId("count-delete-people").innerText().catch(() => "")).includes("مكافأة مع مرتب"));
  const body = await page.getByTestId("review-page").innerText().catch(() => "");
  check("المراجعة: «أصناف ستصبح بالسالب» 1", body.includes("أصناف ستصبح بالسالب"));
  const rw = await page.getByTestId("review-page").evaluate((e) => e.getBoundingClientRect().width).catch(() => 0);
  check("المراجعة عريضة", rw > 900, `width=${Math.round(rw)}`);
  await shot(page, "cd-5-delete-review", page.getByTestId("review-page"));
  await page.getByTestId("review-confirm").click(); await page.waitForTimeout(800);
  const dc = db.calls.find((c) => c.rpc === "count_delete_session");
  check("المسح نادى count_delete_session بالسبب", !!dc && dc.body.p_session === S_DONE && dc.body.p_reason === "اتعد غلط", JSON.stringify(dc?.body));

  // الجرود الملغاة
  await go();
  await page.getByTestId("count-view-cancelled").click(); await page.waitForTimeout(500);
  const ct = await page.locator("tbody").innerText();
  check("الملغاة: جردين بس", (await rows().count()) === 2, `rows=${await rows().count()}`);
  check("الملغاة: «ممسوح» و«ملغى»", ct.includes("ممسوح") && ct.includes("ملغى"), ct.slice(0, 160));
  check("الملغاة: مين ومتى والسبب", ct.includes("احمد ناصر") && ct.includes("اتعد غلط") && ct.includes("19/12/2026"), ct.slice(0, 200));
  check("الملغاة: من غير كروت الحالات", await page.getByTestId("count-status-tiles").count() === 0);
  check("الملغاة: مفيش «مسح» ولا «إلغاء»", await page.locator('[data-testid^="count-delete-6"], [data-testid^="count-cancel-6"]').count() === 0);
  await shot(page, "cd-6-cancelled");
  const errs = db.calls.filter((c) => c.pageerror);
  check("مفيش أخطاء في الصفحة", errs.length === 0, JSON.stringify(errs).slice(0, 300));
  console.log(`\n${pass} ✅  ${fail} ❌`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})();

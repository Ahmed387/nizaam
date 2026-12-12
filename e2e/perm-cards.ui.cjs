// Owner 2026-12-04 «كل صفحة فيها ما يتعلق بيها» (picture approved + «نفذ»): the permissions screen by page — three tabs
// (صفحات الفرع / صفحات الشركة / تعديل بموافقة المالك, no personal-expenses tab), one closed card per page
// («الفواتير والمستندات» holds sales, purchases, reservations…, vouchers under «الخزينة»); «طلبات الحجز» is a tab of
// «الفواتير والمستندات» (old address redirects); «افتح الصفحة وظبطها» draws a button the employee lacks with
// «مقفول عليه — فعّلها له». Database faked in the browser. Run: build + vite preview :4173, then node e2e/perm-cards.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a", CASH = "a3174891-0000-0000-0000-000000000001", MGR = "a3174891-0000-0000-0000-000000000002";
const WH = "a3174891-0000-0000-0000-000000000003";
const B1 = "1329f6cc-0000-0000-0000-000000000001", B2 = "1329f6cc-0000-0000-0000-000000000002";

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;

function makeDb() {
  return {
    calls: [],
    profiles: [
      { id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true },
      { id: CASH, name: "mohayassr07", username: "mohayassr07", tenant_id: T, is_active: true },
      { id: MGR, name: "مدير الفرع", username: "mgr", tenant_id: T, is_active: true },
    ],
    user_roles: [
      { user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T },
      { user_id: CASH, role: "cashier", tenant_id: T }, { user_id: MGR, role: "branch_manager", tenant_id: T },
    ],
    branch_users: [
      { user_id: CASH, branch_id: B1, access_level: "manage", tenant_id: T },
      { user_id: CASH, branch_id: B2, access_level: "manage", tenant_id: T },
      { user_id: MGR, branch_id: B1, access_level: "manage", tenant_id: T },
    ],
    branches: [
      { id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false },
      { id: B2, name: "معرض عبدالمنعم الغربى", code: "B2", tenant_id: T, is_active: true, is_system: false, platform_paused: false },
    ],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [{ id: "e-cash", user_id: CASH, tenant_id: T, is_active: true }],
    role_permissions: [],
    user_permissions: [{ user_id: CASH, tenant_id: T, permission_key: "part.dashboard.gross_profit_today.view", allowed: false }],
    permission_templates: [],
    products: [{ id: "p1", name: "غسالة تجربة", sku: "SKU-1", branch_id: B1, tenant_id: T, quantity: 3, low_stock_alert: 1, cost_price: 100, selling_price: 150, market_price: 160, created_at: "2026-10-01T10:00:00Z" }],
  };
}

function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "or", "and"].includes(k)) continue;
    let m;
    if ((m = /^eq\.(.*)$/.exec(v))) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === m[1]);
    else if ((m = /^neq\.(.*)$/.exec(v))) rows = rows.filter((r) => String(r[k]) !== m[1]);
    else if ((m = /^in\.\((.*)\)$/.exec(v))) { const set = m[1].split(",").map((x) => x.replace(/^"|"$/g, "")); rows = rows.filter((r) => r[k] === undefined || set.includes(String(r[k]))); }
    else if (v === "is.null") rows = rows.filter((r) => r[k] == null);
  }
  return rows;
}

async function open(browser, db, me) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ar-EG" });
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
      if (name === "save_user_permissions") {
        db.user_permissions = db.user_permissions.filter((r) => r.user_id !== body.p_user)
          .concat(body.p_rows.map((r) => ({ user_id: body.p_user, tenant_id: T, permission_key: r.key, allowed: r.allowed, branch_id: r.branch ?? null })));
        return json(body.p_rows.length);
      }
      if (db.rpc && name in db.rpc) { const v = db.rpc[name]; return json(typeof v === "function" ? v(body) : v); }
      if (name === "get_open_shift") return json({ id: "shift-e2e", status: "open", opening_status: "accepted", opening_diff_state: "none", opened_at: new Date().toISOString(), opening_cash: 0 });
      if (name === "branch_limit_status") return json({ limit: 3, used: 2, at_limit: false, pending: null });
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { let body = null; try { body = req.postDataJSON(); } catch {} db.calls.push({ table, method, body }); return json([]); }
      let rows = filt(db[table] ?? [], url);
      // the real API embeds the branch in branch_users («branches(*)»)
      if (table === "branch_users" && (url.searchParams.get("select") || "").includes("branches(")) rows = rows.map((r) => ({ ...r, branches: db.branches.find((b) => b.id === r.branch_id) }));
      if (table === "stock_transfers") rows = rows.map((r) => ({ ...r, products: db.products.find((p) => p.id === r.product_id) }));
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}`, "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" }, body: JSON.stringify(rows) });
    }
    return json({});
  });
  const sess = { access_token: jwt(me), refresh_token: "r", token_type: "bearer", expires_in: 31536000, expires_at: 4102444800, user: { id: me, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } };
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [`sb-${REF}-auth-token`, JSON.stringify(sess)]);
  return { ctx, page };
}

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
const vis = (loc) => loc.first().isVisible().catch(() => false);
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1200); };
const errsOf = (db) => db.calls.filter((c) => c.pageerror).map((c) => c.pageerror);

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  db.pre_orders = []; db.invoices = []; db.treasury = []; db.vouchers = []; db.transfer_fees = [];
  const { ctx, page } = await open(browser, db, OWNER);

  // 1) the permissions screen
  await page.goto(`${BASE}/admin/settings?tab=user-permissions&user=${CASH}`); await settle(page);
  const tabs = (await page.getByRole("tablist", { name: "أقسام الصلاحيات" }).getByRole("tab").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  check("الصلاحيات: 3 تابات بس", tabs.length === 3 && /^صفحات الفرع/.test(tabs[0]) && /^صفحات الشركة/.test(tabs[1]) && /^تعديل بموافقة المالك/.test(tabs[2]), tabs.join(" | "));
  check("الصلاحيات: مفيش تاب المصاريف الشخصية", !(await vis(page.getByRole("tablist", { name: "أقسام الصلاحيات" }).getByRole("tab", { name: /المصاريف الشخصية/ }))));
  const docs = page.getByTestId("perm-card-b_docs");
  check("كارت الفواتير مقفول في الأول", await vis(docs) && !(await vis(docs.getByTestId("perm-row-sales"))));
  await docs.getByRole("button", { name: "تفاصيل الفواتير والمستندات" }).click(); await page.waitForTimeout(300);
  const rows = await Promise.all(["sales", "shipments", "preorders", "returns", "doc_class", "attachments"].map((k) => vis(docs.getByTestId(`perm-row-${k}`))));
  check("كارت الفواتير فيه المبيعات والمشتريات والحجز والمرتجعات ونقدي/آجل والمرفقات", rows.every(Boolean), rows.join(","));
  await page.screenshot({ path: `${OUT}/perm-cards-branch.png`, fullPage: true });
  const tr = page.getByTestId("perm-card-b_treasury");
  await tr.getByRole("button", { name: "تفاصيل الخزينة" }).click(); await page.waitForTimeout(300);
  check("السندات جوه كارت الخزينة", await vis(tr.getByTestId("perm-row-receipt_vouchers")) && await vis(tr.getByTestId("perm-row-payment_vouchers")));
  await page.getByRole("tab", { name: /تعديل بموافقة المالك/ }).click(); await page.waitForTimeout(300);
  check("تاب «تعديل بموافقة المالك» فيه مفاتيحه", (await vis(page.getByRole("radiogroup", { name: /تعديل فواتير البيع/ })) || await vis(page.getByText("تعديل فواتير البيع (المالك يحددها)"))) && await vis(page.getByRole("radiogroup", { name: /البيع بأقل/ })));
  await page.screenshot({ path: `${OUT}/perm-cards-owner.png`, fullPage: true });
  await page.getByRole("tab", { name: /صفحات الشركة/ }).click(); await page.waitForTimeout(300);
  check("تاب صفحات الشركة فيه صندوق الوارد والمالية", await vis(page.getByTestId("perm-card-c_inbox")) && await vis(page.getByTestId("perm-card-c_finance")));

  // 2) «طلبات الحجز» = a tab of الفواتير والمستندات; the old address opens it
  await page.goto(`${BASE}/branch/${B1}/pre-orders`); await settle(page);
  check("الرابط القديم للحجز يفتح التاب الجديد", /\/branch\/.*\/invoices\?tab=preorders/.test(page.url()), page.url());
  check("تاب «طلبات الحجز» مختار وشاشته ظاهرة", await vis(page.getByTestId("tab-preorders")) && await vis(page.getByRole("heading", { name: "طلبات الحجز" })) && await vis(page.getByRole("button", { name: /حجز جديد/ })));
  await page.screenshot({ path: `${OUT}/preorders-tab.png` });
  await page.getByRole("button", { name: /فواتير البيع/ }).first().click(); await settle(page);
  check("الرجوع لفواتير البيع من نفس الصفحة", /tab=sale/.test(page.url()) && !(await vis(page.getByRole("heading", { name: "طلبات الحجز" }))), page.url());

  // 3) «افتح الصفحة وظبطها» for the cashier on the till: he has no voucher switches → «مقفول عليه — فعّلها له»
  await page.goto(`${BASE}/branch/${B1}/treasury?perm_for=${CASH}&perm_scope=branch`); await settle(page);
  const grant = page.getByRole("button", { name: /فعّل .*سند صرف جديد.*mohayassr07/ });
  check("الظبط: زرار سند الصرف ظاهر وعليه «مقفول عليه — فعّلها له»", await vis(grant) && /مقفول عليه — فعّلها له/.test(await grant.first().innerText()), await grant.first().innerText().catch(() => "مش لاقيه"));
  await page.screenshot({ path: `${OUT}/perm-grant-treasury.png` });
  await grant.first().click(); await page.waitForTimeout(400);
  check("الظبط: بعد الضغط بقى «ظاهر»", await vis(page.getByRole("button", { name: /إخفاء .*سند صرف جديد.*mohayassr07/ })));
  await page.getByRole("region", { name: "شريط تظبيط الصفحة" }).getByRole("button", { name: "حفظ", exact: true }).click(); await page.waitForTimeout(400);
  await page.getByRole("button", { name: "تأكيد الحفظ" }).click(); await page.waitForTimeout(1200);
  const save = db.calls.filter((c) => c.rpc === "save_user_permissions").pop();
  check("الظبط: الحفظ فتح له صلاحية سندات الصرف في الفرع", !!save && JSON.stringify(save.body).includes("payment_vouchers.create") && JSON.stringify(save.body).includes(B1), JSON.stringify(save?.body ?? null).slice(0, 300));

  check("لا أخطاء في الصفحات", !errsOf(db).length, errsOf(db).join(" | "));
  await ctx.close();
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

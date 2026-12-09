// «إخفاء المتوقع عن الكاشير» + «مدة الطلبات» + «الطلبات / الفروق الملغاة» (migration 0345, owner «طبق» 2026-12-09):
// a blind cashier sees no expected amount; a mismatch asks to count again; the same number twice goes through and he reads
// «المفترض في الدرج X — تم إرسال إشعار إلى المسؤول». The owner switches it for the company / per branch on «سجل الورديات»,
// cancelled differences sit under «الفروق الملغاة», cancelled requests under «الطلبات الملغاة», and settings → «مدة الطلبات».
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/shift-close-logout.ui.cjs
const { chromium } = require("playwright");
const fs = require("fs");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a", CASH = "a3174891-0000-0000-0000-000000000001", MGR = "a3174891-0000-0000-0000-000000000002";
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
  // PostgREST «or=(a.eq.x,b.eq.y)»
  const orq = url.searchParams.get("or");
  if (orq) {
    const terms = orq.replace(/^\(|\)$/g, "").split(",").map((t) => t.split(".")).filter((t) => t[1] === "eq");
    rows = rows.filter((r) => terms.some(([c, , val]) => String(r[c]) === val));
  }
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict"].includes(k)) continue;
    const m = /^eq\.(.*)$/.exec(v);
    if (m) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === m[1]);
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
      if (db.rpc && name in db.rpc) {
        const v0 = db.rpc[name]; const v = typeof v0 === "function" ? v0(body) : v0;
        if (v && v.__error) return json(v.__error, 400);
        return json(v);
      }
      if (name === "branch_limit_status") return json({ limit: 3, used: 2, at_limit: false, pending: null });
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { let body = null; try { body = req.postDataJSON(); } catch {} db.calls.push({ table, method, body }); return json([]); }
      let rows = filt(db[table] ?? [], url);
      // the real API embeds the branch in branch_users («branches(*)»)
      if (table === "branch_users" && (url.searchParams.get("select") || "").includes("branches(")) rows = rows.map((r) => ({ ...r, branches: db.branches.find((b) => b.id === r.branch_id) }));
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}` }, body: JSON.stringify(rows) });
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(800); };
const shot = (page, n) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: false });

const today = new Date().toISOString();


// 0352 (owner «طبق» 2026-12-09): «قفل الوردية وخروج» in the top bar → the day summary, then the count, then close + sign out.
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  db.cashier_shifts = [{ id: "s9", tenant_id: T, branch_id: B1, cashier_id: CASH, opened_at: today, status: "open", opening_cash: 5000 }];
  db.rpc = {
    get_open_shift: { id: "s9", branch_id: B1, cashier_id: CASH, opened_at: today, opening_cash: 5000, opening_status: "accepted", opening_diff_state: "none" },
    shift_cash_sales: 60000, shift_payment_breakdown: [], shift_handovers: [], shift_expected_cash: null, shift_count_view: { blind: true },
    shift_count_check: { match: true },
    shift_day_summary: { shift_id: "s9", status: "open", branch_id: B1, branch: "معرض سكة تلة", cashier: "mohayassr07", opened_at: today, until: today,
      opening_cash: 5000, expected_cash: null, sales: { count: 12, total: 85400 }, sales_cancelled: 0, returns: { count: 1, total: 3000 },
      receipts: { count: 3, total: 15000 }, payments: { count: 2, total: 1200 },
      money: [{ method: "cash", label: "الكاش (الدرج)", in: 75000, out: 4200 }, { method: "vodafone", label: "فودافون كاش", in: 25400, out: 0 }],
      transfers_sent: { count: 1, total: 10000 }, transfers_received: { count: 0, total: 0 }, stock_sent: { count: 0, pieces: 0 }, stock_received: { count: 1, pieces: 3 } },
    close_cashier_shift: (b) => ({ id: "s9", status: "closed", closing_cash: b.p_closing_cash, expected_cash: b.p_closing_cash, variance: 0 }),
  };
  const { ctx, page } = await open(browser, db, CASH);
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  check("1. الزرار «قفل الوردية وخروج» ظاهر فوق لما عنده وردية مفتوحة", await vis(page.locator(`[data-testid="close-shift-logout"]:visible`)));
  await page.locator(`[data-testid="close-shift-logout"]:visible`).first().click(); await settle(page);
  check("2. يفتح صفحة القفل ?logout=1 على الملخص الأول", page.url().includes("/shifts/close?logout=1") && await vis(page.getByTestId("close-step-summary")));
  const sum = await page.getByTestId("shift-day-summary").innerText().catch(() => "");
  check("3. الملخص: المبيعات 12 فاتورة 85,400 والمرتجع والسندات والتحويل والبضاعة", sum.includes("12 فاتورة") && sum.includes("85,400") && sum.includes("مرتجعات البيع") && sum.includes("سندات قبض") && sum.includes("تحويلات أموال مرسلة") && sum.includes("3 قطعة"), sum.slice(0, 300));
  check("4. حركة الأوعية (كاش / فودافون)", sum.includes("فودافون كاش") && sum.includes("25,400"));
  check("5. الجرد مخفي ← المتوقع مش ظاهر في الملخص", !sum.includes("المتوقع في الدرج"));
  await shot(page, "close-logout-summary");
  await page.getByTestId("close-next-count").click(); await page.waitForTimeout(500);
  check("6. «التالي» يفتح عدّ الدرج", await vis(page.getByTestId("close-counted")));
  await page.getByTestId("close-counted").fill("65800");
  await shot(page, "close-logout-count");
  await page.getByRole("button", { name: "قفل الوردية وتسجيل الخروج" }).click(); await page.waitForTimeout(2000);
  const cl = db.calls.find((c) => c.rpc === "close_cashier_shift");
  check("7. اتقفلت الوردية بالمبلغ", !!cl && cl.body.p_closing_cash === 65800, JSON.stringify(cl?.body));
  check("8. خرج من النظام على صفحة الدخول", page.url().includes("/login"), page.url());
  check("9. لا أخطاء", !db.calls.some((c) => c.pageerror), db.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));
  await ctx.close();
  await browser.close();
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
})();

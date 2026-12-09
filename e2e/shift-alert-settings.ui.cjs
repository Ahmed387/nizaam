// Run: build + vite preview :4173, then node e2e/shift-alert-settings.ui.cjs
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1000); };
const now = new Date().toISOString();
const errsOf = (db) => db.calls.filter((c) => c.pageerror).map((e) => e.pageerror);


// 0351 (owner «طبق» 2026-12-09): «وردية مفتوحة من فترة طويلة» — off per branch, and «تأجيل» lasts the minutes set.
function seed(sched) {
  const db = makeDb();
  db.approval_requests = []; db.discount_approval_requests = []; db.advance_requests = []; db.below_cost_requests = [];
  db.treasury = []; db.vouchers = []; db.branch_requests = []; db.treasury_transfers = []; db.stock_transfers = [];
  db.cashier_shifts = [{ id: "sh1", branch_id: B1, cashier_id: CASH, opened_at: new Date(Date.now() - 3 * 3600e3).toISOString(), status: "open", tenant_id: T }];
  db.branch_schedules = [{ branch_id: B1, tenant_id: T, open_time: null, close_time: null, close_grace_minutes: 60, weekly_off: [], reminder_hours: 2,
    auto_close_hours: 16, pre_close_warn_minutes: 30, block_open_on_off_day: false, ...sched }];
  db.branch_closures = [];
  return db;
}
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  {
    const db = seed({ long_alert_enabled: true, long_alert_repeat_minutes: 30 }); const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/admin`); await settle(page); await page.waitForTimeout(800);
    check("1a. الوردية مفتوحة من 3 ساعات والتنبيه بعد 2 ← التنبيه ظاهر", await vis(page.getByText("وردية مفتوحة من فترة طويلة")));
    check("1b. زرار التأجيل بالدقائق المحددة (30)", await vis(page.getByRole("button", { name: "تأجيل 30 دقيقة" })));
    await page.screenshot({ path: `${OUT}/shift-alert-on.png` });
    await ctx.close();
  }
  {
    const db = seed({ long_alert_enabled: false, long_alert_repeat_minutes: 30 }); const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/admin`); await settle(page); await page.waitForTimeout(800);
    check("2. التنبيه موقوف للفرع ← مش ظاهر", !(await vis(page.getByText("وردية مفتوحة من فترة طويلة"))));
    await ctx.close();
  }
  {
    const db = seed({ long_alert_enabled: true, long_alert_repeat_minutes: 15 }); const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/admin/settings?tab=branch-hours`); await settle(page);
    const hasCard = await vis(page.getByTestId("long-alert-company"));
    check("3a. الإعدادات: كارت «تنبيه الوردية المفتوحة» وأزرار كل الفروع", hasCard && await vis(page.getByTestId("long-alert-all-off")));
    check("3b. لكل فرع: مفتاح التشغيل وخانة «يعود بعد»", await vis(page.getByTestId(`long-alert-${B1}`)) && await vis(page.getByTestId(`long-alert-repeat-${B1}`)));
    await page.getByTestId("long-alert-all-off").click(); await page.waitForTimeout(700);
    const up = db.calls.filter((c) => c.table === "branch_schedules" && c.method === "POST").pop();
    check("3c. «إيقاف لكل الفروع» يحفظ الفروع موقوفة", !!up && JSON.stringify(up.body).includes('"long_alert_enabled":false'), JSON.stringify(up?.body ?? null).slice(0, 200));
    await page.screenshot({ path: `${OUT}/shift-alert-settings.png`, fullPage: false });
    check("3d. لا أخطاء", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close();
  }
  await browser.close();
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
})();

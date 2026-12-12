// «فرق عهدة الوردية» (migration 0316, owner «نفذ» 2026-12-03): the shift opens with a difference after the cashier picks a
// reason; the open shift page lists the cash rows to tick «يخص ما قبل الوردية»; the owner decides the rest in «سجل الورديات».
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/shift-opening-diff.ui.cjs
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
      if (db.rpc && name in db.rpc) { const v = db.rpc[name]; return json(typeof v === "function" ? v(body) : v); }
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
const DIFF = (over = {}) => ({ id: "s1", branch_id: B1, status: "open", opened_at: today, expected: 5000, reported: 4700, fixes: 0, remaining: -300,
  state: "open", reason: "unknown", reason_note: null, settlement: null,
  cashier: { user_id: CASH, name: "mohayassr07", employee_id: "e-cash" }, previous: { user_id: MGR, name: "مدير الفرع", employee_id: "e-mgr" },
  linked: [], candidates: [{ treasury_id: "t1", type: "expense", category: "نقل ومواصلات", amount: 200, description: "أجرة", created_at: today, voucher_number: "PV-9001" }], ...over });

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  // 1) the cashier counts 4,700 against 5,000
  let db = makeDb();
  db.rpc = { get_open_shift: null, expected_opening_cash: 5000, current_shift_schedule: null,
    open_cashier_shift_secure: (b) => (db.rpc.get_open_shift = { id: "s1", branch_id: B1, cashier_id: CASH, opened_at: today, opening_cash: b.p_reported_cash,
      opening_status: "accepted", opening_diff_state: b.p_reported_cash === 5000 ? "none" : "open" }) };
  let { ctx, page } = await open(browser, db, CASH);
  await page.goto(`${BASE}/branch/${B1}/shifts/open`); await settle(page);
  check("المتوقع في الدرج 5,000 ظاهر", await vis(page.getByText("المتوقع في الدرج")));
  // 0368: the count starts EMPTY — the cashier types what he counted, never the system's number
  check("خانة العدّ فاضية (يكتب اللي عدّه)", (await page.getByTestId("shift-counted").inputValue()) === "");
  await page.getByTestId("shift-counted").fill("4700"); await page.waitForTimeout(300);
  const reasons = page.getByRole("radiogroup", { name: "سبب الفرق" });
  check("الفرق بيسأل عن السبب في نفس الشاشة (3 اختيارات)", (await reasons.getByRole("radio").count()) === 3 && await vis(page.getByText(/يوجد عجز/)));
  check("مفيش ديالوج تاني", (await page.getByRole("dialog").count()) === 0);
  await shot(page, "sd1-reason");
  await page.getByTestId("shift-open-btn").click(); await page.waitForTimeout(400);
  check("من غير سبب مفيش فتح", !db.calls.some((c) => c.rpc === "open_cashier_shift_secure"));
  await reasons.getByRole("radio").nth(2).check();
  await page.getByLabel("تفاصيل السبب").fill("عديت مرتين");
  await page.getByTestId("shift-open-btn").click(); await page.waitForTimeout(1200);
  const o = db.calls.find((c) => c.rpc === "open_cashier_shift_secure");
  check("زرار واحد: فتح + حضور، بالسبب «لا أعرف» والمعدود 4,700", !!o && o.body.p_reason === "unknown" && o.body.p_reported_cash === 4700 && o.body.p_reason_note === "عديت مرتين" && o.body.p_auto_attendance === true, JSON.stringify(o?.body));
  check("الوردية اتفتحت وراح للبيع", page.url().includes("/sales/new"), page.url().replace(BASE, ""));
  await ctx.close();

  // 2) the open shift page: tick the forgotten expense
  db = makeDb();
  db.rpc = { get_open_shift: { id: "s1", branch_id: B1, cashier_id: CASH, opened_at: today, opening_cash: 4700, opening_status: "accepted", opening_diff_state: "open" },
    expected_opening_cash: 5000, current_shift_schedule: null, shift_opening_diff: DIFF(),
    link_shift_opening_fix: (b) => DIFF({ fixes: -200, remaining: -100, candidates: [],
      linked: [{ ...DIFF().candidates[0], kind: "fix", cancelled: false }] }) };
  ({ ctx, page } = await open(browser, db, CASH));
  await page.goto(`${BASE}/branch/${B1}/shifts/open`); await settle(page);
  check("صفحة الوردية فيها «فرق عهدة مفتوح: عجز 300»", await vis(page.getByText(/فرق عهدة مفتوح: عجز/)));
  check("أزرار تسجيل المستند الناقص", await vis(page.getByRole("link", { name: /سند قبض \/ صرف/ })) && await vis(page.getByRole("link", { name: "فاتورة شراء" })));
  check("مفيش زرار «قرار المالك» للموظف", !(await vis(page.getByRole("button", { name: "قرار المالك" }))));
  await page.getByRole("checkbox", { name: /PV-9001/ }).click(); await page.waitForTimeout(600);
  const l = db.calls.find((c) => c.rpc === "link_shift_opening_fix");
  check("علامة «يخص ما قبل الوردية» = طلب واحد للسيرفر", !!l && l.body.p_treasury === "t1" && l.body.p_link === true, JSON.stringify(l?.body));
  check("الباقي بقى عجز 100", await vis(page.getByText(/فرق عهدة مفتوح: عجز/)) && await vis(page.getByText("يخص ما قبل الوردية", { exact: true })));
  await shot(page, "sd2-panel");
  await ctx.close();

  // 3) the owner decides: on who handed over, an advance of 300 deducted 100 a month
  db = makeDb();
  db.cashier_shifts = [{ id: "s1", branch_id: B1, cashier_id: CASH, opened_at: today, opening_diff_state: "open" }];
  db.rpc = { shift_opening_diff: DIFF(), settle_shift_opening: (b) => DIFF({ state: "settled", candidates: [],
    settlement: { target: b.p_target, kind: b.p_kind, employee_name: "مدير الفرع", amount: 300, monthly: b.p_monthly, side: "shortage" } }) };
  ({ ctx, page } = await open(browser, db, OWNER));
  await page.goto(`${BASE}/admin/shifts?diff=s1`); await settle(page);
  check("«فروق عهدة الورديات» في سجل الورديات", await vis(page.getByText("فروق عهدة الورديات")));
  await page.getByRole("button", { name: "قرار المالك" }).click(); await page.waitForTimeout(400);
  const dlg = page.getByRole("dialog");
  check("3 اختيارات: اللي سلّم / اللي استلم / الشركة", await vis(dlg.getByText(/الذي سلّم الوردية: مدير الفرع/)) && await vis(dlg.getByText(/الذي استلم الوردية: mohayassr07/)) && await vis(dlg.getByText(/على الشركة/)));
  await dlg.getByText(/الذي سلّم الوردية/).click();
  check("على موظف = سلفة أو جزاء", await vis(dlg.getByText("سلفة عليه تُخصم من مرتبه")) && await vis(dlg.getByText(/جزاء يُخصم مرة واحدة/)));
  await dlg.getByLabel("يُخصم كل شهر").fill("100");
  await shot(page, "sd3-owner");
  check("مفيش حفظ قبل التأكيد", !db.calls.some((c) => c.rpc === "settle_shift_opening"));
  await dlg.getByRole("button", { name: "تأكيد القرار" }).click(); await page.waitForTimeout(700);
  const st = db.calls.filter((c) => c.rpc === "settle_shift_opening");
  check("القرار = طلب واحد: اللي سلّم، سلفة، 100 في الشهر", st.length === 1 && st[0].body.p_target === "previous" && st[0].body.p_kind === "advance" && st[0].body.p_monthly === 100, JSON.stringify(st));
  check("بيظهر «تم البت في الفرق»", await vis(page.getByText(/تم البت في الفرق/)));
  const errs = db.calls.filter((c) => c.pageerror);
  check("لا أخطاء في الصفحات", errs.length === 0, errs.map((e) => e.pageerror).join(" | "));
  await ctx.close();
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

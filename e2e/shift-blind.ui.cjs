// «إخفاء المتوقع عن الكاشير» + «مدة الطلبات» + «الطلبات / الفروق الملغاة» (migration 0345, owner «طبق» 2026-12-09):
// a blind cashier sees no expected amount; a mismatch asks to count again; the same number twice goes through and he reads
// «المفترض في الدرج X — تم إرسال إشعار إلى المسؤول». The owner switches it for the company / per branch on «سجل الورديات»,
// cancelled differences sit under «الفروق الملغاة», cancelled requests under «الطلبات الملغاة», and settings → «مدة الطلبات».
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/shift-blind.ui.cjs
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

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

  // 1) blind opening: no expected, mismatch → count again, same number → opens with the reason; then «المفترض …»
  let db = makeDb();
  let checks = 0;
  db.rpc = { get_open_shift: null, expected_opening_cash: null, current_shift_schedule: null, branch_open_shift: null,
    shift_count_view: { blind: true }, shift_count_check: () => { checks++; return { match: false }; },
    open_cashier_shift_secure: (b) => (db.rpc.get_open_shift = { id: "s1", branch_id: B1, cashier_id: CASH, opened_at: today, opening_cash: b.p_reported_cash,
      opening_status: "accepted", opening_diff_state: "open", expected_opening_cash: 5000 }) };
  let { ctx, page } = await open(browser, db, CASH);
  await page.goto(`${BASE}/branch/${B1}/shifts/open`); await settle(page);
  check("الخانة فاضية والمتوقع مش ظاهر", (await page.getByTestId("shift-counted").inputValue()) === "" && !(await vis(page.getByTestId("chip-expected"))) && !(await vis(page.getByText(/المتوقع في الدرج/))));
  await page.getByTestId("shift-counted").fill("4700");
  await page.getByTestId("shift-open-btn").click(); await page.waitForTimeout(800);
  check("غير مطابق → عدّ تاني من غير ما يقول كام", await vis(page.getByTestId("shift-recount")) && !(await vis(page.getByText(/5,000/))));
  check("ما فتحش الوردية", !db.calls.some((c) => c.rpc === "open_cashier_shift_secure"));
  check("ظهر سؤال السبب بعد الاختلاف", (await page.getByRole("radiogroup", { name: "سبب الفرق" }).getByRole("radio").count()) === 3);
  await shot(page, "bl1-recount");
  await page.getByRole("radiogroup", { name: "سبب الفرق" }).getByRole("radio").nth(2).check();
  await page.getByTestId("shift-open-btn").click(); await page.waitForTimeout(1500);
  const o = db.calls.find((c) => c.rpc === "open_cashier_shift_secure");
  check("نفس الرقم تاني → اتفتحت بالسبب والمعدود 4700", !!o && o.body.p_reported_cash === 4700 && o.body.p_reason === "unknown", JSON.stringify(o?.body));
  check("السيرفر اتسأل مرتين (مطابق ولا لأ بس)", checks === 2, String(checks));
  check("رسالة «المفترض في الدرج 5,000.00 — تم إرسال إشعار إلى المسؤول»", await vis(page.getByText(/المفترض في الدرج 5,000\.00 — تم إرسال إشعار إلى المسؤول/)));
  await ctx.close();

  // 2) blind opening that matches the first time: opens at once, no reason
  db = makeDb();
  db.rpc = { get_open_shift: null, expected_opening_cash: null, current_shift_schedule: null, branch_open_shift: null,
    shift_count_view: { blind: true }, shift_count_check: { match: true },
    open_cashier_shift_secure: (b) => (db.rpc.get_open_shift = { id: "s1", branch_id: B1, cashier_id: CASH, opened_at: today, opening_cash: b.p_reported_cash, opening_status: "accepted", opening_diff_state: "none", expected_opening_cash: 5000 }) };
  ({ ctx, page } = await open(browser, db, CASH));
  await page.goto(`${BASE}/branch/${B1}/shifts/open`); await settle(page);
  await page.getByTestId("shift-counted").fill("5000");
  await page.getByTestId("shift-open-btn").click(); await page.waitForTimeout(1500);
  const o2 = db.calls.find((c) => c.rpc === "open_cashier_shift_secure");
  check("مطابق من أول مرة → اتفتحت من غير سبب", !!o2 && o2.body.p_reason === null && page.url().includes("/sales/new"), JSON.stringify(o2?.body));
  await ctx.close();

  // 3) blind closing: empty box, no expected / difference; same number twice closes
  db = makeDb();
  let cc = 0;
  db.rpc = { get_open_shift: { id: "s5", branch_id: B1, cashier_id: CASH, opened_at: today, opening_cash: 1000, opening_status: "accepted", opening_diff_state: "none" },
    shift_cash_sales: 2000, shift_payment_breakdown: [], shift_handovers: [], shift_expected_cash: null, shift_count_view: { blind: true },
    shift_count_check: () => { cc++; return { match: false }; },
    close_cashier_shift: (b) => ({ id: "s5", status: "closed", closing_cash: b.p_closing_cash, expected_cash: 3000, variance: b.p_closing_cash - 3000 }) };
  ({ ctx, page } = await open(browser, db, CASH));
  await page.goto(`${BASE}/branch/${B1}/shifts/close`); await settle(page);
  check("القفل: الخانة فاضية والمتوقع مش ظاهر", (await page.getByTestId("close-counted").inputValue()) === "" && !(await vis(page.getByText("المتوقع في الصندوق"))) && await vis(page.getByTestId("close-blind-note")));
  await page.getByTestId("close-counted").fill("2900");
  await page.getByRole("button", { name: /إغلاق الوردية|قفل الوردية/ }).last().click(); await page.waitForTimeout(800);
  check("القفل: غير مطابق → ما اتقفلتش", !db.calls.some((c) => c.rpc === "close_cashier_shift") && cc === 1);
  await page.getByRole("button", { name: /إغلاق الوردية|قفل الوردية/ }).last().click(); await page.waitForTimeout(1500);
  const cl = db.calls.find((c) => c.rpc === "close_cashier_shift");
  check("القفل: نفس الرقم تاني → اتقفلت على 2900", !!cl && cl.body.p_closing_cash === 2900, JSON.stringify(cl?.body));
  check("القفل: «المفترض في الدرج 3,000.00 — تم إرسال إشعار إلى المسؤول»", await vis(page.getByText(/المفترض في الدرج 3,000\.00 — تم إرسال إشعار إلى المسؤول/)));
  await ctx.close();

  // 4) the owner on «سجل الورديات»: the switches + «الفروق النشطة / الملغاة»
  db = makeDb();
  const BL = { company: false, can_edit: true, branches: [{ branch_id: B1, name: "معرض سكة تلة", mode: "inherit", hidden: false }, { branch_id: B2, name: "معرض عبدالمنعم الغربى", mode: "inherit", hidden: false }] };
  db.v_shifts_history = [];
  db.cashier_shifts = [{ id: "c1", branch_id: B1, cashier_id: CASH, opened_at: today, opening_diff_state: "cancelled", closing_diff_state: "none",
    reported_opening_cash: 1322, expected_opening_cash: 1407, variance: 0, opening_settlement: { cancelled: true, reason: "أُلغي بقرار المالك", at: today } }];
  // the settings window (0369) loads each branch's shift settings before it shows its tabs
  const SS = (id, name) => ({ branch_id: id, name, auto_close_hours: 14, long_alert_enabled: true, long_alert_repeat_minutes: 30, alert_lead_minutes: 30,
    alert_audience: "cashier", presence_enabled: false, presence_every_minutes: 60, presence_reply_minutes: 5, presence_close_minutes: 15, geo_lat: null, geo_lng: null, geo_radius_m: 200 });
  db.rpc = { shift_blind_state: BL, shift_settings_get: [SS(B1, "فرع 1"), SS(B2, "فرع 2")],
    set_shift_blind_count: (b) => ({ ...BL, company: b.p_branch === null ? b.p_mode === "hidden" : BL.company,
      branches: BL.branches.map((x) => x.branch_id === b.p_branch ? { ...x, mode: b.p_mode, hidden: b.p_mode === "hidden" } : x) }) };
  ({ ctx, page } = await open(browser, db, OWNER));
  await page.goto(`${BASE}/admin/shifts`); await settle(page);
  // the blind setting lives in «⋮ ← إعدادات الورديات ← إخفاء المتوقع» (shift settings window)
  await page.getByTestId("shifts-actions").click(); await page.waitForTimeout(200);
  await page.locator('[data-testid="shifts-actions-menu"] [role=menuitem]').filter({ hasText: "إعدادات الورديات" }).first().click(); await page.waitForTimeout(500);
  await page.getByRole("tab", { name: "إخفاء المتوقع" }).click(); await page.waitForTimeout(400);
  check("كارت «إخفاء المتوقع عن أمين الصندوق» للمالك", await vis(page.getByTestId("blind-settings")));
  await page.getByTestId("blind-company").click(); await page.waitForTimeout(600);
  const s1 = db.calls.find((c) => c.rpc === "set_shift_blind_count");
  check("زرار الشركة → مُخفي", !!s1 && s1.body.p_branch === null && s1.body.p_mode === "hidden", JSON.stringify(s1?.body));
  await page.getByTestId(`blind-branch-${B1}`).selectOption("shown"); await page.waitForTimeout(600);
  const s2 = db.calls.filter((c) => c.rpc === "set_shift_blind_count")[1];
  check("فرع سكة → ظاهر لوحده", !!s2 && s2.body.p_branch === B1 && s2.body.p_mode === "shown", JSON.stringify(s2?.body));
  // close the settings window before reading the page behind it
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  check("مفيش فروق نشطة / فيه ملغي واحد", await vis(page.getByText("الفروق النشطة (0)")) && await vis(page.getByText("الفروق الملغاة (1)")));
  await page.getByTestId("diffs-cancelled").click(); await page.waitForTimeout(300);
  check("الملغاة: عند الفتح −85 وسبب «أُلغي بقرار المالك»", await vis(page.getByTestId("cancelled-diffs").getByText("عند الفتح")) && await vis(page.getByTestId("cancelled-diffs").getByText("أُلغي بقرار المالك")));
  await shot(page, "bl4-shifts");
  await ctx.close();

  // 5) صندوق الوارد → «الطلبات الملغاة»
  db = makeDb();
  db.rpc = { inbox_closed_requests: [
    { kind: "doc_edit", kind_label: "تعديل / إلغاء مستند", ref_id: "r1", branch_name: "معرض سكة تلة", title: "PV-1", requested_by: "mohayassr07", created_at: today, decided_at: today, outcome: "أُلغي بقرار المالك", reason: "أُلغي بقرار المالك" },
    { kind: "stock_transfer", kind_label: "تحويل بضاعة", ref_id: "r2", branch_name: "معرض سكة تلة", title: "3 صنف", requested_by: "مدير الفرع", created_at: today, decided_at: today, outcome: "انتهت المدة", reason: "انتهت المدة بدون رد" }] };
  ({ ctx, page } = await open(browser, db, OWNER));
  await page.goto(`${BASE}/admin/inbox`); await settle(page);
  check("زرارين «الطلبات النشطة / الطلبات الملغاة»", await vis(page.getByTestId("requests-active")) && await vis(page.getByTestId("requests-cancelled")));
  await page.getByTestId("requests-cancelled").click(); await settle(page);
  const cr = page.getByTestId("closed-requests");
  check("الملغاة فيها الطلبين بنتيجتهم", await vis(cr.getByText("انتهت المدة", { exact: true })) && await vis(cr.getByText("أُلغي بقرار المالك").first()) && page.url().includes("view=cancelled"));
  await shot(page, "bl5-cancelled");
  await ctx.close();

  // 6) الإعدادات → «مدة الطلبات»
  db = makeDb();
  db.rpc = { request_expiry_get: { can_edit: true, rows: [{ kind: "doc_edit", hours: 24 }], last: null },
    set_request_expiry: (b) => ({ can_edit: true, rows: b.p_rows.filter((r) => r.hours).map((r) => ({ kind: r.kind, hours: r.hours })), last: null }) };
  ({ ctx, page } = await open(browser, db, OWNER));
  await page.goto(`${BASE}/admin/settings?tab=request-expiry`); await settle(page);
  const ex = page.getByTestId("request-expiry");
  if (!(await vis(ex))) { await page.getByRole("button", { name: "الفروع والورديات" }).click().catch(() => {}); await page.getByRole("button", { name: "مدة الطلبات" }).click().catch(() => {}); await settle(page); }
  check("صفحة «مدة الطلبات» بـ9 أنواع", await vis(ex) && (await ex.locator("[data-testid^=expiry-]").count()) >= 9);
  check("تعديل مستند 24 ساعة ظاهر «1 يوم»", (await page.getByLabel("مدة تعديل أو إلغاء مستند").inputValue()) === "1" && (await page.getByLabel("وحدة تعديل أو إلغاء مستند").inputValue()) === "days");
  check("البضاعة مكتوب إنها ترجع للفرع اللي بعت", await vis(ex.getByText(/البضاعة ترجع لمخزن الفرع الذي أرسلها/)));
  await page.getByLabel("مدة استلام بضاعة من فرع").fill("3");
  await page.getByLabel("وحدة استلام بضاعة من فرع").selectOption("days");
  await page.getByTestId("expiry-save").click(); await page.waitForTimeout(700);
  const sv = db.calls.find((c) => c.rpc === "set_request_expiry");
  const rows = sv ? Object.fromEntries(sv.body.p_rows.map((r) => [r.kind, r.hours])) : {};
  check("الحفظ: البضاعة 72 ساعة، المستند 24، الباقي فاضي", !!sv && rows.stock_transfer === 72 && rows.doc_edit === 24 && rows.discount === null, JSON.stringify(rows));
  await shot(page, "bl6-expiry");
  const errs = db.calls.filter((c) => c.pageerror);
  check("لا أخطاء في الصفحات", errs.length === 0, errs.map((e) => e.pageerror).join(" | "));
  await ctx.close();

  console.log(results.join("\n"));
  console.log(results.some((r) => r.startsWith("❌")) ? "SOME FAILED" : "ALL PASS");
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

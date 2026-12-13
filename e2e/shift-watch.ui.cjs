// (harness copied from shift-close-logout) «إخفاء المتوقع عن الكاشير» + «مدة الطلبات» + «الطلبات / الفروق الملغاة» (migration 0345, owner «طبق» 2026-12-09):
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
const NOUR = "598491e8-589f-4ad1-88a6-62d6e9114bde";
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
      { id: NOUR, name: "د/نور ناصر", username: "nour", tenant_id: T, is_active: true },
    ],
    user_roles: [
      { user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T },
      { user_id: CASH, role: "cashier", tenant_id: T }, { user_id: NOUR, role: "cashier", tenant_id: T }, { user_id: MGR, role: "branch_manager", tenant_id: T },
    ],
    branch_users: [
      { user_id: CASH, branch_id: B1, access_level: "manage", tenant_id: T },
      { user_id: CASH, branch_id: B2, access_level: "manage", tenant_id: T },
      { user_id: MGR, branch_id: B1, access_level: "manage", tenant_id: T },
      { user_id: NOUR, branch_id: B2, access_level: "manage", tenant_id: T },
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

async function open(browser, db, me, geo) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ar-EG" });
  if (geo) { await ctx.grantPermissions(["geolocation"]); await ctx.setGeolocation(geo); }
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
        if (v && typeof v === "object" && "__error" in v) delete v.__error;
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



const now = new Date();
const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
const SET = (b, name, extra = {}) => ({ branch_id: b, name, auto_close_hours: 16, long_alert_enabled: true, long_alert_repeat_minutes: 15, alert_lead_minutes: 60,
  alert_audience: "all", presence_enabled: false, presence_every_minutes: 60, presence_reply_minutes: 3, presence_close_minutes: 3, geo_lat: null, geo_lng: null, geo_radius_m: 200, ...extra });
const DEV = [
  { kind: "open", at: iso(300), by: "د/نور ناصر", device_kind: "pc", user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36", screen: "1920×1080", time_zone: "Africa/Cairo", ip: "41.33.12.7", geo_status: "ok", lat: 27.1801, lng: 31.1837, accuracy_m: 18, distance_m: 35, outside: false, device_token: "ab12cd34ef" },
  { kind: "close", at: iso(10), by: "د/نور ناصر", device_kind: "mobile", user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36", screen: "412×915", time_zone: "Africa/Cairo", ip: "197.32.4.9", geo_status: "ok", lat: 27.2, lng: 31.2, accuracy_m: 40, distance_m: 2650, outside: true, device_token: "99ff00aa" },
];

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

  // ── A. the owner: everything about shifts on «سجل الورديات», actions under ⋮
  {
    const db = makeDb();
    const base = { tenant_id: T, branch_name: "معرض عبدالمنعم الغربى", cashier_name: "د/نور ناصر", opening_cash: 0, reported_opening_cash: 0, expected_opening_cash: 0 };
    db.v_shifts_history = [
      { ...base, id: "s1", branch_id: B2, cashier_id: NOUR, status: "auto_closed", opened_at: iso(1900), closed_at: iso(940), cash_sales: 0, expected_cash: -380, closing_cash: null, variance: null },
      { ...base, id: "s2", branch_id: B2, cashier_id: NOUR, status: "closed", opened_at: iso(300), closed_at: iso(10), cash_sales: 900, expected_cash: 900, closing_cash: 900, variance: 0 },
    ];
    db.cashier_shifts = [];
    let settings = [SET(B1, "معرض سكة تلة", { presence_enabled: true }), SET(B2, "معرض عبدالمنعم الغربى")];
    db.rpc = {
      shift_settings_get: () => settings,
      shift_settings_save: (b) => { const i = settings.findIndex((x) => x.branch_id === b.p_branch); settings[i] = { ...settings[i], ...b.p }; return settings[i]; },
      shift_devices: () => DEV,
      shift_blind_state: { company: false, can_edit: true, branches: [] },
      shift_live_figures: [],
      // 0381 «من يفتح وردية»
      shift_people: () => [{ user_id: NOUR, name: "د/نور ناصر", job: "مدير فرع", role: "branch_manager", opens: true },
        { user_id: CASH, name: "محمد ياسر", job: "", role: "cashier", opens: true }],
      set_shift_required: () => null,
    };
    const { ctx, page } = await open(browser, db, OWNER, { latitude: 27.180123, longitude: 31.183456, accuracy: 15 });
    await page.goto(`${BASE}/admin/shifts`); await settle(page);
    check("A1. إعداد «إخفاء المتوقع» مش كارت لوحده في الصفحة", !(await vis(page.getByTestId("blind-settings"))));
    check("A2. زرار ⋮ «إجراءات» فوق", await vis(page.getByTestId("shifts-actions")));
    await page.getByTestId("shifts-actions").click(); await page.waitForTimeout(400);
    const menu = await page.locator('[role="menu"]').first().innerText().catch(() => "");
    check("A3. جوه ⋮: «إعدادات الورديات» و«تحديث»", menu.includes("إعدادات الورديات") && menu.includes("تحديث"), menu);
    await page.locator('[role="menuitem"]', { hasText: "إعدادات الورديات" }).first().click(); await page.waitForTimeout(800);
    check("A4. نافذة الإعدادات اتفتحت", await vis(page.getByTestId("shift-settings")));
    await page.getByTestId("ss-branch").selectOption(B2); await page.waitForTimeout(300);
    await page.getByTestId("ss-hours").fill("14");
    await page.getByTestId("ss-lead").fill("90");
    await page.getByTestId("ss-audience").selectOption("cashier");
    await page.screenshot({ path: `${OUT}/watch-settings-close.png` });
    await page.getByRole("tab", { name: "هل أنت موجود؟" }).click(); await page.waitForTimeout(300);
    await page.getByTestId("ss-presence-on").click();
    await page.getByTestId("ss-every").fill("45");
    await page.waitForTimeout(300);
    check("A5. مثال بالدقائق يظهر", (await page.getByTestId("ss-presence-example").innerText().catch(() => "")).includes("45"));
    await page.screenshot({ path: `${OUT}/watch-settings-presence.png` });
    await page.getByRole("tab", { name: "مكان الفرع" }).click(); await page.waitForTimeout(300);
    await page.getByTestId("ss-here").click(); await page.waitForTimeout(1500);
    check("A6. «خذ موقعي الآن» ملأ الإحداثيات", (await page.getByTestId("ss-lat").inputValue()) === "27.180123" && (await page.getByTestId("ss-lng").inputValue()) === "31.183456");
    await page.screenshot({ path: `${OUT}/watch-settings-place.png` });
    await page.getByTestId("ss-save").click(); await page.waitForTimeout(1000);
    const sv = db.calls.filter((c) => c.rpc === "shift_settings_save").pop();
    check("A7. الحفظ بعت كل الإعدادات للفرع", !!sv && sv.body.p_branch === B2 && sv.body.p.auto_close_hours === 14 && sv.body.p.alert_lead_minutes === 90 && sv.body.p.alert_audience === "cashier"
      && sv.body.p.presence_enabled === true && sv.body.p.presence_every_minutes === 45 && sv.body.p.geo_lat === 27.180123, JSON.stringify(sv?.body?.p));
    await page.getByTestId("ss-hours").fill("0").catch(() => {});
    await page.getByRole("tab", { name: "القفل التلقائي والرسالة" }).click(); await page.waitForTimeout(200);
    await page.getByTestId("ss-hours").fill("0"); await page.waitForTimeout(200);
    const before = db.calls.filter((c) => c.rpc === "shift_settings_save").length;
    await page.getByTestId("ss-save").click(); await page.waitForTimeout(500);
    check("A8. رقم غلط يوقف الحفظ ويقول السبب", (await page.getByTestId("shell-problem").innerText().catch(() => "")).includes("القفل التلقائي") && db.calls.filter((c) => c.rpc === "shift_settings_save").length === before);
    // A8b. 0381 «من يفتح وردية»: one switch per person, saved at once
    await page.getByTestId("ss-people-tab").click(); await page.waitForTimeout(600);
    const pt = await page.getByTestId("shift-people").innerText().catch(() => "");
    check("A8b. تاب «من يفتح وردية» فيه موظفين الفرع والمفتاح", pt.includes("د/نور ناصر") && pt.includes("محمد ياسر") && pt.includes("كاشير") && await vis(page.getByTestId(`sp-switch-${CASH}`)), pt.slice(0, 200));
    await page.screenshot({ path: `${OUT}/sw-people.png` });
    await page.getByTestId(`sp-switch-${CASH}`).click(); await page.waitForTimeout(600);
    const req = db.calls.filter((c) => c.rpc === "set_shift_required").pop();
    const rowTxt = await page.getByTestId(`sp-row-${CASH}`).innerText().catch(() => "");
    check("A8c. قفل المفتاح = «بدون وردية» واتحفظ فورًا", !!req && req.body.p_user === CASH && req.body.p_required === false && rowTxt.includes("بدون وردية"), JSON.stringify(req?.body) + " " + rowTxt);
    await page.getByTestId("shift-settings").getByRole("button", { name: "إغلاق", exact: true }).last().click().catch(() => {}); await page.waitForTimeout(500);
    await page.getByRole("button", { name: "الإغلاق دون حفظ" }).click().catch(() => {}); await page.waitForTimeout(600);
    const body = await page.locator("body").innerText();
    check("A9. الوردية المقفولة تلقائيًا مكتوب عليها «أُغلقت بدون عدّ»", body.includes("أُغلقت بدون عدّ"));
    await page.screenshot({ path: `${OUT}/watch-history.png` });
    const dev = page.getByRole("button", { name: "الجهاز والموقع" }).first();
    try {
      if (await vis(dev)) await dev.click();
      else {
        const m = page.locator('tbody [data-ra-button]').first();
        if (process.env.DBG) console.log("DBG ra", await page.locator('[data-ra-button]').count(), await page.locator('tbody [data-ra-button]').count());
        await page.locator('tbody tr').first().hover(); await m.click({ timeout: 4000, force: true }); await page.waitForTimeout(400);
        await page.locator('[role="menuitem"]', { hasText: "الجهاز والموقع" }).first().click({ timeout: 4000 });
      }
    } catch (e) { check("A10-pre. فتح ⋮ الصف", false, String(e).slice(0, 150)); }
    await page.waitForTimeout(800);
    const dt = await page.getByTestId("shift-devices").innerText().catch(() => "");
    check("A10. «الجهاز والموقع»: نوع الجهاز والـIP والمسافة", dt.includes("ويندوز — كروم") && dt.includes("41.33.12.7") && dt.includes("داخل الفرع") && dt.includes("أندرويد — كروم") && dt.includes("على بعد 2650 متر"), dt.slice(0, 300));
    await page.screenshot({ path: `${OUT}/watch-devices.png` });
    check("A11. لا أخطاء", !db.calls.some((c) => c.pageerror), db.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));
    await ctx.close();
  }

  if (!process.env.ONLY_A) {
  // ── B. «هل أنت موجود؟» for the cashier: the question, then the bell, then sign out when the server closed it
  {
    const db = makeDb(); db.me = NOUR;
    let lastSeen = iso(61); let status = "open";
    const st = () => ({ status, reason: status === "open" ? null : "presence", last_seen_at: lastSeen, opened_at: iso(200),
      settings: SET(B2, "معرض عبدالمنعم الغربى", { presence_enabled: true }) });
    db.cashier_shifts = [{ id: "sh1", tenant_id: T, branch_id: B2, cashier_id: NOUR, opened_at: iso(200), status: "open", opening_cash: 0 }];
    db.rpc = { shift_presence: (b) => { if (b.p_answered) lastSeen = new Date().toISOString(); return st(); }, get_open_shift: null };
    const { ctx, page } = await open(browser, db, NOUR);
    await page.goto(`${BASE}/branch/${B2}/inventory`); await settle(page); await page.waitForTimeout(1500);
    check("B1. بعد ساعة من آخر رد يظهر السؤال", await vis(page.getByTestId("presence-ask")));
    const qtext = await page.getByTestId("presence-q").innerText().catch(() => "");
    await page.screenshot({ path: `${OUT}/watch-presence-ask.png` });
    await page.getByTestId("presence-opt-0").click(); await page.waitForTimeout(1200);
    const ans = db.calls.find((c) => c.rpc === "shift_presence" && c.body.p_answered === true);
    check("B2. الرد اتسجل على السيرفر والسؤال اختفى", !!ans && !(await vis(page.getByTestId("presence-ask"))), qtext);
    await ctx.close();

    const db2 = makeDb(); db2.me = NOUR; lastSeen = iso(64); status = "open";
    db2.cashier_shifts = db.cashier_shifts;
    db2.rpc = db.rpc;
    const o2 = await open(browser, db2, NOUR);
    await o2.page.goto(`${BASE}/branch/${B2}/inventory`); await settle(o2.page); await o2.page.waitForTimeout(1500);
    const w = await o2.page.getByTestId("presence-left").innerText().catch(() => "");
    check("B3. بعد 3 دقايق كمان: رسالة تانية «تنبيه أخير» بالدقايق الباقية", await vis(o2.page.getByTestId("presence-warn")) && /خلال \d+ دقيقة/.test(w), w);
    await o2.page.screenshot({ path: `${OUT}/watch-presence-warn.png` });
    // the server closed it: the next check signs him out
    status = "auto_closed"; db2.cashier_shifts = [];
    await o2.page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await o2.page.waitForTimeout(62000);
    check("B4. لما السيرفر يقفل الوردية: يتسجل خروجه", o2.page.url().includes("/login") || db2.calls.some((c) => (c.rpc || "").includes("logout")) , o2.page.url());
    check("B5. لا أخطاء", !db2.calls.some((c) => c.pageerror), db2.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));
    await o2.ctx.close();
  }

  }
  // ── C. the next opening after a shift closed «بدون عدّ» (same cashier): review + no reason asked
  {
    const db = makeDb(); db.me = NOUR;
    db.rpc = {
      get_open_shift: null, branch_open_shift: null, expected_opening_cash: -380, shift_count_view: { blind: false },
      shift_last_uncounted: { id: "old1", cashier_id: NOUR, cashier_name: "د/نور ناصر", opened_at: iso(1900), closed_at: iso(940), reason: "hours", expected: -380, mine: true },
      shift_day_summary: { shift_id: "old1", status: "auto_closed", opened_at: iso(1900), until: iso(940), opening_cash: 0, expected_cash: -380, sales: { count: 0, total: 0 }, receipts: { count: 1, total: 90 }, payments: { count: 6, total: 470 }, money: [] },
      shift_cash_ledger: { blind: false, opening: 0, expected: -380, rows: [{ id: "t1", at: iso(1800), type: "expense", amount: 265, category: "نثريات", description: "كهرباء", doc: "PV-9724", by: "د/نور ناصر", counted: true }] },
      shift_pending_items: { since: iso(3000), pending: [], answered: [] },
      open_cashier_shift_secure: (b) => ({ id: "new1", branch_id: B2, opening_cash: b.p_reported_cash, opening_diff_state: "none" }),
      shift_device_report: { geo_status: "ok", distance_m: 30, outside: false },
    };
    const { ctx, page } = await open(browser, db, NOUR, { latitude: 27.18, longitude: 31.18, accuracy: 20 });
    await page.goto(`${BASE}/branch/${B2}/shifts/open`); await settle(page);
    check("C1. «ورديتك السابقة أُغلقت تلقائيًا بدون عدّ»", (await page.getByTestId("shift-uncounted").innerText().catch(() => "")).includes("ورديتك السابقة أُغلقت تلقائيًا بدون عدّ"));
    check("C2. مراجعة الوردية السابقة ظاهرة (الملخص وحركة الدرج)", await vis(page.getByTestId("shift-uncounted-review").getByTestId("shift-cash-ledger")));
    check("C2b. سؤال «الدرج كان فيه كام؟» ظاهر بالاختيارين، والفتح مستني الإجابة", await vis(page.getByTestId("recall-yes")) && await vis(page.getByTestId("recall-no"))
      && (await page.getByTestId("shell-problem").innerText().catch(() => "")).includes("أجب أولًا"));
    await page.getByTestId("recall-yes").check(); await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/watch-recall-yes.png`, fullPage: true });
    await page.getByTestId("recall-no").check(); await page.waitForTimeout(300);
    await page.getByTestId("shift-counted").fill("4890"); await page.waitForTimeout(300);
    check("C3. «لا أتذكر»: مفيش سؤال «ما السبب؟» — الفرق على الوردية القديمة", !(await vis(page.getByRole("radiogroup", { name: "سبب الفرق" }))));
    await page.screenshot({ path: `${OUT}/watch-open-after-auto.png`, fullPage: true });
    await page.getByTestId("shift-open-btn").click(); await page.waitForTimeout(2500);
    const op = db.calls.find((c) => c.rpc === "open_cashier_shift_secure");
    check("C4. فتح بالرقم ومن غير سبب", !!op && op.body.p_reported_cash === 4890 && op.body.p_reason == null, JSON.stringify(op?.body));
    const dv = db.calls.find((c) => c.rpc === "shift_device_report");
    check("C5. بيانات الجهاز والموقع اتبعتت مع الفتح", !!dv && dv.body.p_kind === "open" && dv.body.p.geo_status === "ok" && Math.abs(dv.body.p.lat - 27.18) < 0.001 && !!dv.body.p.ua, JSON.stringify(dv?.body?.p ?? {}).slice(0, 200));
    check("C6. لا أخطاء", !db.calls.some((c) => c.pageerror), db.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));
    await ctx.close();
  }

  // ── D. «أتذكر المبلغ»: his number closes the old shift first, then the usual opening
  {
    const db = makeDb(); db.me = NOUR;
    db.rpc = {
      get_open_shift: null, branch_open_shift: null, expected_opening_cash: 1400, shift_count_view: { blind: false },
      shift_last_uncounted: { id: "old1", cashier_id: NOUR, cashier_name: "د/نور ناصر", opened_at: iso(1900), closed_at: iso(940), reason: "hours", expected: 1500, mine: true },
      shift_day_summary: { shift_id: "old1", status: "auto_closed", opened_at: iso(1900), until: iso(940), opening_cash: 0, expected_cash: 1500, sales: { count: 0, total: 0 }, money: [] },
      shift_cash_ledger: { blind: false, opening: 0, expected: 1500, rows: [] },
      shift_pending_items: { since: iso(3000), pending: [], answered: [] },
      shift_settle_uncounted: (b) => ({ variance: b.p_count - 1500, state: b.p_count === 1500 ? "none" : "open" }),
    };
    const { ctx, page } = await open(browser, db, NOUR);
    await page.goto(`${BASE}/branch/${B2}/shifts/open`); await settle(page);
    await page.getByTestId("recall-yes").check(); await page.getByTestId("recall-amount").fill("1400");
    await page.getByTestId("recall-save").click(); await page.waitForTimeout(1500);
    const st = db.calls.find((c) => c.rpc === "shift_settle_uncounted");
    check("D1. «أتذكر» يبعت الرقم ويقفل الوردية القديمة عليه", !!st && st.body.p_shift === "old1" && st.body.p_count === 1400, JSON.stringify(st?.body));
    check("D2. بعدها الكارت الأحمر يختفي ويرجع الفتح العادي (المتوقع 1,400)", !(await vis(page.getByTestId("shift-uncounted"))) && (await page.getByTestId("chip-expected").innerText().catch(() => "")).includes("1,400"));
    await page.screenshot({ path: `${OUT}/watch-recall-done.png`, fullPage: true });
    check("D3. لا أخطاء", !db.calls.some((c) => c.pageerror), db.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));
    await ctx.close();
  }

  await browser.close();
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
})();

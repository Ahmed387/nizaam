// «فتح الوردية» (migrations 0342 / 0343, owner «طبق واتاكد من كل التجارب ناجحة وونفذ وارفع» 2026-12-09):
// a colleague's open shift is taken over with ONE count; a day off warns and still opens (no «تأكيد المالك» box); a closing
// difference waits in صندوق الوارد for the owner (cashier advance / penalty or company; an overage = company only); the
// employee file lists only what the owner put on him. Database faked in the browser.
// Run: build + vite preview :4173, then node e2e/shift-takeover.ui.cjs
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
const day = today.slice(0, 10);
const CL = (over = {}) => ({ id: "s2", branch_id: B1, branch_name: "معرض سكة تلة", status: "closed", opened_at: today, closed_at: today,
  cashier: { user_id: CASH, name: "mohayassr07", employee_id: "e-cash" }, taken_over_by: "مدير الفرع",
  expected: 7000, counted: 6800, variance: -200, state: "open", settlement: null, notes: null, ...over });

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

  // 1) a colleague's shift is still open in the drawer → takeover with one count
  let db = makeDb();
  db.rpc = { get_open_shift: null, expected_opening_cash: 5000, current_shift_schedule: null,
    branch_open_shift: { id: "s0", cashier_id: MGR, mine: false, cashier_name: "مدير الفرع", opened_at: today, opening_cash: 5000, expected: 6000 },
    takeover_cashier_shift: (b) => (db.rpc.get_open_shift = { id: "s9", branch_id: B1, cashier_id: CASH, opened_at: today, opening_cash: b.p_counted, opening_status: "accepted", opening_diff_state: "none" }) };
  let { ctx, page } = await open(browser, db, CASH);
  await page.goto(`${BASE}/branch/${B1}/shifts/open`); await settle(page);
  check("كارت «وردية مدير الفرع ما زالت مفتوحة»", await vis(page.getByText("وردية مدير الفرع ما زالت مفتوحة")));
  // 0368: the count starts EMPTY — he types what he counted
  check("خانة العدّ فاضية (يكتب اللي عدّه)", (await page.getByTestId("shift-counted").inputValue()) === "");
  await page.getByTestId("shift-counted").fill("5800"); await page.waitForTimeout(300);
  check("بيبين عجز 200 وإنه على ورديته وينتظر المالك", await vis(page.getByTestId("shift-effect").getByText(/عجز/)) && await vis(page.getByText(/يُسجَّل على ورديته وينتظر قرار المالك/)));
  check("مفيش سؤال سبب في الاستلام", (await page.getByRole("radiogroup", { name: "سبب الفرق" }).count()) === 0);
  await shot(page, "tk1-takeover");
  await page.getByTestId("takeover-btn").click(); await page.waitForTimeout(1200);
  const tk = db.calls.filter((c) => c.rpc === "takeover_cashier_shift");
  check("طلب واحد takeover بالمعدود 5800", tk.length === 1 && tk[0].body.p_counted === 5800 && tk[0].body.p_branch_id === B1, JSON.stringify(tk));
  check("ما فتحش وردية تانية جنب ورديته", !db.calls.some((c) => c.rpc === "open_cashier_shift_secure"));
  check("راح للبيع", page.url().includes("/sales/new"), page.url().replace(BASE, ""));
  await ctx.close();

  // 2) the colleague opened meanwhile: the server says SHIFT_TAKEN → the screen turns into the takeover card
  db = makeDb();
  let n = 0;
  db.rpc = { get_open_shift: null, expected_opening_cash: 5000, current_shift_schedule: null,
    branch_open_shift: () => (n++ === 0 ? null : { id: "s0", cashier_id: MGR, mine: false, cashier_name: "مدير الفرع", opened_at: today, opening_cash: 5000, expected: 5300 }),
    open_cashier_shift_secure: { __error: { code: "23514", message: "وردية مدير الفرع ما زالت مفتوحة في هذا الفرع — استلمها منه بعدّ الدرج", hint: "SHIFT_TAKEN", details: null } } };
  ({ ctx, page } = await open(browser, db, CASH));
  await page.goto(`${BASE}/branch/${B1}/shifts/open`); await settle(page);
  check("شاشة واحدة بزرار «أقر باستلام العهدة وافتح الوردية»", await vis(page.getByTestId("shift-open-btn")) && (await page.getByTestId("shift-open-btn").innerText()).includes("أقر باستلام العهدة وافتح الوردية"));
  check("مفيش رسالة «بانتظار الاعتماد»", !(await vis(page.getByText(/بانتظار الاعتماد/))));
  await page.getByTestId("shift-counted").fill("5000"); await page.waitForTimeout(200);
  await page.getByTestId("shift-open-btn").click(); await page.waitForTimeout(1200);
  // 0368: the takeover count starts empty again (he counts the drawer he takes)
  check("رفض السيرفر قلب الشاشة لاستلام الوردية", await vis(page.getByTestId("shift-takeover")) && (await page.getByTestId("shift-counted").inputValue()) === "");
  await ctx.close();

  // 3) a day off: warning only, no owner box, opens normally
  db = makeDb();
  db.branch_closures = [{ id: "cl1", branch_id: B1, tenant_id: T, start_date: day, end_date: day, reason: "جرد" }];
  db.rpc = { get_open_shift: null, expected_opening_cash: 5000, current_shift_schedule: null, branch_open_shift: null,
    open_cashier_shift_secure: (b) => ({ id: "s1", branch_id: B1, cashier_id: CASH, opened_at: today, opening_cash: b.p_reported_cash, opening_diff_state: "none" }) };
  ({ ctx, page } = await open(browser, db, CASH));
  await page.goto(`${BASE}/branch/${B1}/shifts/open`); await settle(page);
  check("تنبيه يوم الإجازة ظاهر", await vis(page.getByTestId("shift-offday")) && await vis(page.getByText(/سيصل إشعار للمالك/)));
  check("مفيش خانة «تأكيد المالك»", (await page.getByTestId("shift-offday").getByRole("checkbox").count()) === 0 && !(await vis(page.getByText(/تأكيد المالك/))));
  await shot(page, "tk3-offday");
  await page.getByTestId("shift-counted").fill("5000"); await page.waitForTimeout(200);
  await page.getByTestId("shift-open-btn").click(); await page.waitForTimeout(1200);
  const o3 = db.calls.find((c) => c.rpc === "open_cashier_shift_secure");
  check("اتفتحت في يوم الإجازة من غير سبب (مطابق) + حضور", !!o3 && o3.body.p_reported_cash === 5000 && o3.body.p_reason === null && o3.body.p_auto_attendance === true, JSON.stringify(o3?.body));
  await ctx.close();

  // 4) the owner decides a closing shortage from صندوق الوارد: on the cashier as a penalty
  db = makeDb();
  db.cashier_shifts = [{ id: "s2", branch_id: B1, cashier_id: CASH, opened_at: today, opening_diff_state: "none", closing_diff_state: "open" }];
  db.rpc = { shift_closing_diff: CL(), settle_shift_closing: (b) => CL({ state: "settled",
    settlement: { target: b.p_target, kind: b.p_kind, employee_name: "mohayassr07", amount: 200, month: "2026-12", side: "shortage" } }) };
  ({ ctx, page } = await open(browser, db, OWNER));
  await page.goto(`${BASE}/admin/inbox?cat=shift_diffs`); await settle(page);
  check("صندوق الوارد: «عجز عند قفل الوردية … بانتظار قرار المالك»", await vis(page.getByText(/عند قفل الوردية: .* بانتظار قرار المالك/)));
  check("بيقول مين عدّ الدرج عند الاستلام", await vis(page.getByText(/عدّ الدرج مدير الفرع عند استلام الوردية/)));
  await page.getByTestId("closing-decide").click(); await page.waitForTimeout(400);
  const dlg = page.getByTestId("closing-dialog");
  check("اختياران: على الكاشير / على الشركة", await vis(dlg.getByText(/على الكاشير: mohayassr07/)) && await vis(dlg.getByText(/على الشركة/)));
  check("الزرار باهت لحد ما يختار", await vis(dlg.getByTestId("shell-problem")));
  await dlg.getByText(/على الكاشير/).click();
  await dlg.getByText(/جزاء يُخصم مرة واحدة/).click();
  check("«ما سيحدث» جزاء على mohayassr07", await vis(dlg.getByText(/جزاء على mohayassr07/)));
  await shot(page, "tk4-closing");
  check("مفيش حفظ قبل التأكيد", !db.calls.some((c) => c.rpc === "settle_shift_closing"));
  await dlg.getByTestId("closing-save").click(); await page.waitForTimeout(800);
  const st = db.calls.filter((c) => c.rpc === "settle_shift_closing");
  check("القرار = طلب واحد: على الكاشير، جزاء", st.length === 1 && st[0].body.p_target === "cashier" && st[0].body.p_kind === "penalty" && st[0].body.p_shift === "s2", JSON.stringify(st));
  check("بيظهر «تم البت في فرق القفل»", await vis(page.getByText(/تم البت في فرق القفل/)));
  await ctx.close();

  // 5) an overage: company only
  db = makeDb();
  db.cashier_shifts = [{ id: "s2", branch_id: B1, cashier_id: CASH, opened_at: today, opening_diff_state: "none", closing_diff_state: "open" }];
  db.rpc = { shift_closing_diff: CL({ counted: 7030, variance: 30, taken_over_by: null }), settle_shift_closing: (b) => CL({ state: "settled", variance: 30, settlement: { target: "company", side: "overage", amount: 30 } }) };
  ({ ctx, page } = await open(browser, db, OWNER));
  await page.goto(`${BASE}/admin/inbox?cat=shift_diffs`); await settle(page);
  await page.getByTestId("closing-decide").click(); await page.waitForTimeout(400);
  const d5 = page.getByTestId("closing-dialog");
  check("الزيادة: اختيار واحد «إيراد للشركة» ومختار", (await d5.getByRole("radio").count()) === 1 && await d5.getByRole("radio").first().isChecked());
  await d5.getByTestId("closing-save").click(); await page.waitForTimeout(800);
  const s5 = db.calls.find((c) => c.rpc === "settle_shift_closing");
  check("الزيادة اتسجلت للشركة", !!s5 && s5.body.p_target === "company" && s5.body.p_kind === null, JSON.stringify(s5?.body));
  await ctx.close();

  // 6) the employee file: only what the owner put on him
  db = makeDb();
  db.employees = [{ id: "e-cash", user_id: CASH, tenant_id: T, is_active: true, name: "mohayassr07", branch_id: B1, base_salary: 6000, job_title: "كاشير", hire_date: "2026-01-01", phone: null }];
  db.rpc = { employee_shift_shortages: [{ shift_id: "s2", branch_id: B1, branch_name: "معرض سكة تلة", shift_day: day, moment: "closing", amount: 200, kind: "penalty", month: "2026-12", monthly: null, note: "عدّ مرتين", decided_at: today }] };
  ({ ctx, page } = await open(browser, db, OWNER));
  await page.goto(`${BASE}/admin/employees/e-cash`); await settle(page);
  await page.getByRole("tab", { name: /عجز في الورديات/ }).click(); await page.waitForTimeout(800);
  const tab = page.getByTestId("emp-shift-shortages");
  check("تاب «عجز في الورديات» فيه العجز اللي المالك سجله", await vis(tab.getByText("عند قفل الوردية")) && await vis(tab.getByText(/جزاء من مرتب 2026-12/)));
  check("السيرفر اتسأل عن نفس الموظف", db.calls.some((c) => c.rpc === "employee_shift_shortages" && c.body.p_employee === "e-cash"));
  await shot(page, "tk6-employee");
  await ctx.close();

  // 7) 0379: an advance a count put on him has its «سند عجز جرد» and is not cancelled from here
  db = makeDb();
  db.employees = [{ id: "e-cash", user_id: CASH, tenant_id: T, is_active: true, name: "mohayassr07", branch_id: B1, base_salary: 6000, job_title: "كاشير", hire_date: "2026-01-01", phone: null }];
  db.advances = [
    { id: "a1", employee_id: "e-cash", tenant_id: T, amount: 31776.54, remaining: 31776.54, monthly_deduct: 1000, status: "active", created_at: "2026-12-12T21:00:00Z",
      reason: "عجز جرد معرض سكة تلة — سند SJ-0001 — JRD-20261212232903 (1 صنف)", doc_number: "SJ-0001", count_session_id: "sess-1" },
    { id: "a2", employee_id: "e-cash", tenant_id: T, amount: 500, remaining: 500, monthly_deduct: 250, status: "active", created_at: "2026-12-01T10:00:00Z", reason: "سلفة عادية", doc_number: null, count_session_id: null },
  ];
  db.rpc = { employee_shift_shortages: [], count_doc: (b) => ({ doc: b.p_doc, kind: "advance", employee: "mohayassr07", branch: "معرض سكة تلة", entry: "JRD-20261212232903", day: "2026-12-12",
    amount: 31776.54, monthly: 1000, status: "active", items: [{ code: "1700", name: "شاشة ارماديلو 55", qty: 2, cost: 15888.27, value: 31776.54 }] }) };
  ({ ctx, page } = await open(browser, db, OWNER));
  await page.goto(`${BASE}/admin/employees/e-cash`); await settle(page);
  await page.getByRole("tab", { name: /^السلف/ }).first().click(); await page.waitForTimeout(800);
  const body7 = await page.locator("body").innerText();
  check("7. سلفة الجرد: «سارية — من الجرد» وسبب فيه رقم السند", body7.includes("سارية — من الجرد") && body7.includes("SJ-0001"));
  await shot(page, "tk7-advances");
  {
    // the plain advance's actions sit behind its ⋮; the count advance has none
    const rows = page.locator("tbody tr");
    const r1 = rows.filter({ hasText: "SJ-0001" }), r2 = rows.filter({ hasText: "سلفة عادية" });
    await r2.getByRole("button", { name: "إجراءات الصف" }).click(); await page.waitForTimeout(300);
    check("7b. قائمة السلفة العادية فيها «إلغاء السلفة»", await vis(page.getByRole("menuitem").filter({ hasText: "إلغاء السلفة" })));
    await page.keyboard.press("Escape"); await page.waitForTimeout(200);
    // the count advance: print only, never «إلغاء السلفة»
    const menu1 = r1.getByRole("button", { name: "إجراءات الصف" });
    if (await menu1.count()) { await menu1.click(); await page.waitForTimeout(300); }
    const items = await page.getByRole("menuitem").allInnerTexts();
    check("7b2. سلفة الجرد: «طباعة السند» بدون «إلغاء السلفة»", (await menu1.count() ? items.some((t) => t.includes("طباعة السند SJ-0001")) : await vis(r1.getByTestId("count-doc-SJ-0001"))) && !items.some((t) => t.includes("إلغاء")), items.join(" | "));
    await page.evaluate(() => { window.__printed = ""; window.open = () => ({ document: { write: (h) => { window.__printed += h; }, close() {} }, focus() {}, print() {} }); });
    if (await menu1.count()) await page.getByRole("menuitem").filter({ hasText: "طباعة السند" }).click();
    else await r1.getByTestId("count-doc-SJ-0001").click();
    await page.waitForTimeout(800);
  }
  const printed = await page.evaluate(() => window.__printed);
  check("7c. طباعة السند: الرقم والصنف والقسط والتوقيعات", db.calls.some((c) => c.rpc === "count_doc" && c.body.p_doc === "SJ-0001") && printed.includes("سند عجز جرد — سلفة بأقساط")
    && printed.includes("شاشة ارماديلو 55") && printed.includes("نحو 32 شهرًا") && printed.includes("توقيع الموظف"), printed.slice(0, 120));
  await page.setContent(printed); await page.setViewportSize({ width: 900, height: 900 }); await shot(page, "tk7-count-doc");
  const errs = db.calls.filter((c) => c.pageerror);
  check("لا أخطاء في الصفحات", errs.length === 0, errs.map((e) => e.pageerror).join(" | "));
  await ctx.close();

  console.log(results.join("\n"));
  console.log(results.some((r) => r.startsWith("❌")) ? "SOME FAILED" : "ALL PASS");
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

// «قارن مع جرد فرع آخر» (0365) — screens with real numbers of 9–10/12; EXAMPLE=1 also presses the button (owner / manager).
// Nothing is saved: the database is faked in the browser. Run after a build + preview: node e2e/count-compare.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const MANAGER = "598491e8-589f-4ad1-88a6-62d6e9114bde";
const SH = "f2b47364-4837-4e1b-84b0-e39f78940d59", SK = "1329f6cc-a4a5-418c-9e91-cccd651b3142", AB = "7a9f9e1b-d6ae-47c0-9965-bf23d0d31213";
const S_SH = "5e550000-0000-4000-8000-000000000001", S_SK = "5e550000-0000-4000-8000-000000000002", S_AB = "5e550000-0000-4000-8000-000000000003";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const EXAMPLE = process.env.EXAMPLE === "1";
// [code, name, shalaby system, shalaby actual (null = not in its count), sekka system, sekka actual]
const REAL = [
  ["1105", "شاشة سينكس 32 بوصة هاى كاست Syinx", 8, 1, 5, 5], ["1700", "شاشة ارماديلو 55 بوصة 4K سمارت اندرويد", 8, 6, 2, 2],
  ["1767", "مروحة ميديا 18 بوصة بالريموت", 14, 14, 13, 11], ["183", "غسالة فريش الشبح 10Kg هاف", 0, 15, 0, 2],
  ["1923", "مروحة ميديا 18 استاند بدون ريموت", 2, 2, 9, 11], ["195", "ثلاجة ايديال 11 قدم سوبر جامبو", 1, 1, 0, 2],
  ["1999", "شاشة ارماديللو 32 عادية ARM32-RA310F-N", 0, 0, 27, 1], ["550", "حامل تكييف", 7, 7, 2, 1],
  ["63", "ثلاجة كريازى 12 قدم K330", 7, 7, 0, 3], ["735", "بوتاجاز ريال تك بلس غرف 60*90سم مروحة", 2, 1, 3, 3],
  ["878", "غسالة عادية اكسبريس", 1, 1, 0, 1], ["765", "شاشة ارماديلو 32 بوصة عادية ARMADILLO", 8, 4, null, null],
  ["840", "بوتاجاز ماستر شيف 5 شعله 60*80 كوش", 0, 1, null, null], ["1545", "حامل شاشة 43", null, null, 6, 3],
  ["446", "سخان اوليمبك غاز طبيعي 6 لتر بالشاحن", null, null, 14, 1], ["1883", "حامل شاشة 32 ثابت", null, null, 0, 6],
];
if (EXAMPLE) { REAL[0] = ["1105", "شاشة سينكس 32 بوصة هاى كاست Syinx", 6, 8, 8, 6]; REAL.push(["851", "بوتاجاز ماستر شيف 5 شعله 60*90 كوش", 1, 2, 2, 0]); }
const lines = [];
for (const [code, name, ss, sa, ks, ka] of REAL) {
  if (ss !== null) lines.push({ branch_id: SH, branch_name: "مكتب ومخزن شلبى", made_at: "2026-12-10T14:31:00Z", code, name, unit: "قطعة", system: ss, actual: sa, not_counted: false });
  if (ks !== null) lines.push({ branch_id: SK, branch_name: "معرض سكة تلة", made_at: "2026-12-09T15:38:00Z", code, name, unit: "قطعة", system: ks, actual: ka, not_counted: false });
}
lines.push({ branch_id: SH, branch_name: "مكتب ومخزن شلبى", made_at: "2026-12-10T14:31:00Z", code: "1613", name: "غسالة فريش 8 ك الشبح اليجانت", unit: "قطعة", system: 15, actual: 0, not_counted: true });
// BIG=1 (owner 2026-12-10 video «شلبى مش موجود»): ≈ 2,814 lines like the real three counts, شلبى's LAST — the fake server
// answers 1,000 rows per call like the real one, so the page must read every page or شلبى disappears.
// REALFILE=<json of count_compare_lines> runs the same page on the real lines and prints its counts.
const BIG = process.env.BIG === "1" || !!process.env.REALFILE;
const BIG_EXPECT = { transfer: 10, shortage: 10, surplus: 5, matched: 939 - 25 }; // codes 26–939 (سكة has 939)
if (BIG) {
  lines.length = 0;
  if (process.env.REALFILE) lines.push(...JSON.parse(require("fs").readFileSync(process.env.REALFILE, "utf8")));
  else {
    const mk = (b, name, at, code, sys, act) => ({ branch_id: b, branch_name: name, made_at: at, session_id: b, product_id: `${b}-${code}`, code, name: `صنف ${code}`, unit: "قطعة", system: sys, actual: act, not_counted: false });
    for (const [b, name, at, n] of [[SK, "معرض سكة تلة", "2026-12-09T15:38:00Z", 939], [AB, "معرض عبدالمنعم الغربى", "2026-12-10T12:18:00Z", 938], [SH, "مكتب ومخزن شلبى", "2026-12-10T14:31:00Z", 937]]) {
      for (let c = 1; c <= n; c++) {
        let sys = 5, act = 5;
        if (c <= 10) { if (b === SH) act = 4; if (b === SK) act = 6; }      // 1–10: one piece short in شلبى, over in سكة → transfer
        else if (c <= 20) { if (b === SK) act = 3; }                          // 11–20: سكة short 2 → shortage
        else if (c <= 25) { if (b === AB) act = 8; }                          // 21–25: عبدالمنعم over 3 → surplus
        lines.push(mk(b, name, at, String(c), sys, act));
      }
    }
  }
}
const STORIES = process.env.STORYFILE ? JSON.parse(require("fs").readFileSync(process.env.STORYFILE, "utf8")) : {};
const COSTS = process.env.COSTFILE ? JSON.parse(require("fs").readFileSync(process.env.COSTFILE, "utf8")) : {};
const items = lines.filter((l) => l.branch_id === SH).map((l, i) => ({ id: `it-${i}`, session_id: S_SH, product_name: l.name, product_code: l.code, unit: "قطعة",
  system_quantity: l.system, actual_quantity: l.actual, difference: l.actual - l.system, reason: null, not_counted: l.not_counted }));
function makeDb(me) {
  return {
    calls: [],
    products: (() => {
      // every product of the counts with its code and branch; cost from COSTFILE, plus the real other-branch costs of 1788
      const extra = { "1788": { [SK]: 21100, [SH]: 20500 } };
      const seen = new Map();
      for (const l of lines) if (l.product_id && !seen.has(l.product_id)) seen.set(l.product_id, { id: l.product_id, sku: l.code, branch_id: l.branch_id, tenant_id: T,
        avg_cost: COSTS[l.product_id] ?? extra[l.code]?.[l.branch_id] ?? 0, cost_price: COSTS[l.product_id] ?? extra[l.code]?.[l.branch_id] ?? 0 });
      return [...seen.values()];
    })(),
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an", tenant_id: T, is_active: true }, { id: MANAGER, name: "د/نور ناصر", username: "nour", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }, { user_id: MANAGER, role: "admin", tenant_id: T }],
    branch_users: [SH, SK, AB].map((b) => ({ user_id: MANAGER, branch_id: b, tenant_id: T, access_level: "full_access" })),
    branches: [{ id: SH, name: "مكتب ومخزن شلبى", code: "FR-005", tenant_id: T, is_active: true, is_system: false, platform_paused: false },
      { id: SK, name: "معرض سكة تلة", code: "FR-003", tenant_id: T, is_active: true, is_system: false, platform_paused: false },
      { id: AB, name: "معرض عبدالمنعم الغربى مجمع المحاكم", code: "FR-004", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], settings: [],
    inventory_sessions: [{ id: S_SH, branch_id: SH, tenant_id: T, status: "reviewing", created_at: "2026-12-10T14:31:00Z", created_by: OWNER, notes: null }],
    inventory_session_items: items, inventory_item_doc_links: [],
    rpc: {
      count_compare_candidates: () => [
        { branch_id: SK, branch_name: "معرض سكة تلة", session_id: S_SK, status: "reviewing", made_at: "2026-12-09T15:38:00Z", counted: 143, total: 939, selectable: true, reason: null },
        { branch_id: AB, branch_name: "معرض عبدالمنعم الغربى", session_id: S_AB, status: "counting", made_at: "2026-12-10T12:18:00Z", counted: 938, total: 938, selectable: true, reason: "ما زال قيد العدّ — قد تتغير الأرقام" },
      ],
      count_compare_lines: () => lines,
      product_document_movements: (b) => {
        const st = Object.values(STORIES).find((x) => x.pid === b.p_product);
        return (st?.docs ?? []).map((x, i) => ({ line_no: i, line_date: x.d, kind: x.k, doc_number: x.no, contact_name: x.c, qty_in: x.i, qty_out: x.o, balance: x.b, unit_price: x.u }));
      },
      count_compare_act: (b) => (me === OWNER ? { status: "done", id: "a1" } : { status: "pending", id: "a2" }),
      count_compare_moves: (b) => b.p_code === "1999" ? [
        { branch_id: SK, branch_name: "معرض سكة تلة", last_count_at: "2026-12-02", day: "2026-12-03", kind: "sale", doc: "IN48394", qty: -1 },
        { branch_id: SK, branch_name: "معرض سكة تلة", last_count_at: "2026-12-02", day: "2026-12-06", kind: "sale", doc: "IN48426", qty: -1 },
        { branch_id: SK, branch_name: "معرض سكة تلة", last_count_at: "2026-12-02", day: "2026-12-07", kind: "sale", doc: "IN48422", qty: -1 },
        { branch_id: SH, branch_name: "مكتب ومخزن شلبى", last_count_at: "2026-12-02", day: "2026-12-05", kind: "sale", doc: "IN48405", qty: -2 },
      ] : [{ branch_id: SH, branch_name: "مكتب ومخزن شلبى", last_count_at: "2026-12-02", day: null, kind: null, doc: null, qty: 0 },
           { branch_id: SK, branch_name: "معرض سكة تلة", last_count_at: "2026-12-02", day: null, kind: null, doc: null, qty: 0 }],
    },
  };
}
function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (k === "or") {
      const parts = v.replace(/^\(|\)$/g, "").match(/[a-z_]+\.in\.\([^)]*\)/g) || [];
      if (parts.length) rows = rows.filter((r) => parts.some((p) => { const m2 = /^([a-z_]+)\.in\.\((.*)\)$/.exec(p); return m2.length && m2[2].replace(/"/g, "").split(",").includes(String(r[m2[1]])); }));
      continue;
    }
    if (["select", "order", "limit", "offset", "on_conflict"].includes(k) || k.includes(".")) continue;
    if (v.startsWith("not.in.")) { const list = v.slice(7).replace(/[()"]/g, "").split(","); rows = rows.filter((r) => !list.includes(String(r[k]))); continue; }
    if (v.startsWith("not.is.null")) { rows = rows.filter((r) => r[k] !== null && r[k] !== undefined); continue; }
    const m = /^(eq|neq|gte|lte|gt|lt|is|in)\.(.*)$/.exec(v);
    if (!m) continue;
    const [, op, raw] = m;
    rows = rows.filter((r) => {
      const x = r[k];
      if (op === "eq") return x === undefined || String(x) === raw;
      if (op === "neq") return String(x) !== raw;
      if (op === "is") return raw === "null" ? x === null || x === undefined : String(x) === raw;
      if (op === "in") return raw.replace(/[()"]/g, "").split(",").includes(String(x));
      const a = String(x ?? ""), b = raw;
      return op === "gte" ? a >= b : op === "lte" ? a <= b : op === "gt" ? a > b : a < b;
    });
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
      if (db.rpc[name]) {
        let out = db.rpc[name](body);
        if (out && out.__missing) return json({ code: "PGRST202", message: "Could not find the function public." + name + " in the schema cache" }, 404);
        if (Array.isArray(out)) { // like PostgREST: offset / limit, and never more than 1,000 rows in one answer
          const off = Number(url.searchParams.get("offset") ?? 0), lim = Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000);
          db.calls.push({ rpcPage: name, off, lim });
          out = out.slice(off, off + lim);
        }
        return json(out);
      }
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") return json([]);
      db.calls.push({ table, get: decodeURIComponent(url.search) });
      let rows = filt(db[table] ?? [], url);
      const total = rows.length;
      const off = Number(url.searchParams.get("offset") ?? 0), lim = url.searchParams.get("limit");
      if (lim !== null) rows = rows.slice(off, off + Number(lim));
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      const end = rows.length ? off + rows.length - 1 : 0;
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `${off}-${end}/${total}`, "access-control-allow-origin": "*", "access-control-expose-headers": "Content-Range" }, body: method === "HEAD" ? "" : JSON.stringify(rows) });
    }
    return json({});
  });
  const sess = { access_token: jwt(me), refresh_token: "r", token_type: "bearer", expires_in: 31536000, expires_at: 4102444800, user: { id: me, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } };
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [`sb-${REF}-auth-token`, JSON.stringify(sess)]);
  return { ctx, page };
}

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1500); };
const shot = (page, name, loc) => (loc ? loc.screenshot({ path: `${OUT}/${name}.png` }) : page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })).catch((e) => console.log("shot", name, String(e).slice(0, 120)));
// المرتبات (0378, owner «نفذ» 2026-12-12): «مسير الشهر», «إعدادات المرتبات», the employee's insurance / allowances,
// and the side tab's show / hide switch in settings.
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const vis = (l) => l.first().isVisible().catch(() => false);
  const M = "2026-12";
  const SETTINGS = { ins_employee_pct: 11, ins_company_pct: 18.75, ins_min_wage: 2700, ins_max_wage: 16700, ot_day_pct: 35, ot_night_pct: 70,
    month_days: 30, day_hours: 8, leave_first: 15, leave_second: 21, leave_long: 30, leave_disabled: 45, saved: true };
  const counts = (absent = 0) => ({ present: 26 - absent, absent, leave: 0, half_day: 0, hourly: 0, not_recorded: 0 });
  const emp = (id, name, base, extra) => ({ employee_id: id, name, job_title: "بائع", hire_date: "2024-03-01", national_id: null, month: M,
    base, work_days: 26, paid_days: 26, daily_rate: base / 26, counts: counts(), attendance_deduction: 0, attendance_amount: base,
    advance_due: 0, advance_remaining: 0, adjustments: { bonus: 0, penalty: 0, items: [] }, allowances: 0, insured: false, insured_wage: null,
    insurance_employee: 0, insurance_company: 0, leave_used: 3, paid: null, ...extra });
  const E1 = "e1000000-0000-4000-8000-000000000001", E2 = "e1000000-0000-4000-8000-000000000002", E3 = "e1000000-0000-4000-8000-000000000003";
  const E4 = "e1000000-0000-4000-8000-000000000004"; // 0386: a day-wage employee in the run
  const ROWS = [
    emp(E1, "موظف (1) — كاشير", 8000, { attendance_deduction: 307.69, attendance_amount: 7692.31, counts: counts(1), allowances: 1000, insured: true,
      insured_wage: 6000, insurance_employee: 660, insurance_company: 1125, advance_due: 500, advance_remaining: 2000 }),
    emp(E2, "موظف (2) — بائع", 6000, { allowances: 500, insured: true, insured_wage: 4500, insurance_employee: 495, insurance_company: 843.75 }),
    emp(E3, "موظف (3) — أمين مخزن", 5000, { adjustments: { bonus: 0, penalty: 300, items: [] } }),
    emp(E4, "موظف (4) — عامل يومية", 700, { pay_type: "daily", daily_wage: 140, units: 5, days_count: 5, work_days: 6, paid_days: 5, daily_rate: 140,
      counts: { present: 5, absent: 0, leave: 0, half_day: 0, hourly: 0, not_recorded: 1 }, attendance_amount: 700, leave_used: 0,
      adjustments: { bonus: 50, penalty: 0 }, days: [], paid_month: { days: 0, net: 0 } }),
  ];

  // A) the owner: the two tabs, the run, typing overtime, paying, the payslip, the settings
  {
    const db = makeDb(OWNER);
    db.employees = [{ id: E1, name: "موظف (1) — كاشير", branch_id: SH, tenant_id: T, is_active: true, base_salary: 8000, pay_type: "monthly", insured: true, insurable_wage: 6000, allowances: 1000, created_at: "2026-01-01T00:00:00Z", hire_date: "2024-03-01" }];
    db.saved = { ...SETTINGS };
    db.rpc.payroll_settings_get = () => db.saved;
    db.rpc.payroll_settings_save = (b) => { db.saved = { ...b.p, saved: true }; return db.saved; };
    db.rpc.payroll_run = (b) => ({ month: b.p_month, branch: b.p_branch, settings: db.saved, rows: ROWS });
    db.rpc.payroll_pay = (b) => `sal-${b.p_employee.slice(-1)}`;
    db.rpc.payroll_pay_daily = (b) => ({ batch_id: "b-1", days: 5, net: 750 });
    db.rpc.set_employee_payroll = () => null;
    const { ctx, page } = await open(browser, db, OWNER);
    await page.setViewportSize({ width: 1440, height: 950 });
    const calls = (n) => db.calls.filter((c) => c.rpc === n);
    await page.goto(`${BASE}/admin/employees`); await settle(page);
    check("1. صفحة الموظفين: تبويبا «مسير الشهر» و«إعدادات المرتبات»", await vis(page.getByRole("tab", { name: "مسير الشهر" })) && await vis(page.getByRole("tab", { name: "إعدادات المرتبات" })));
    await page.getByRole("tab", { name: "مسير الشهر" }).click(); await settle(page);
    const run = calls("payroll_run")[0]?.body ?? {};
    check("2. المسير يُقرأ من الخادم للفرع والشهر", run.p_branch === SH && /^\d{4}-\d{2}$/.test(run.p_month), JSON.stringify(run));
    const net1 = () => page.getByTestId(`pr-net-${E1}`).innerText();
    check("3. صافي موظف (1) = 7,692.31 + 1,000 − 660 − 500 = 7,532.31", (await net1()).includes("7,532.31"), await net1());
    const r3 = (await page.getByTestId(`pr-row-${E3}`).innerText()).replace(/\s+/g, " ");
    check("4. غير المؤمَّن عليه: «غير مؤمَّن عليه» والجزاء المسجَّل مخصوم", r3.includes("غير مؤمَّن عليه") && r3.includes("−300") && (await page.getByTestId(`pr-net-${E3}`).innerText()).includes("4,700"), r3);
    await page.getByTestId(`pr-otday-${E1}`).fill("10"); await page.waitForTimeout(300);
    check("5. 10 ساعات إضافي نهارًا = +450 والصافي 7,982.31", (await page.getByTestId(`pr-row-${E1}`).innerText()).includes("+450") && (await net1()).includes("7,982.31"), await net1());
    const cards = (await page.getByTestId("payroll-run").innerText()).replace(/\s+/g, " ");
    check("6. الكروت: حصة الشركة 1,968.75 والصافي الكلي 7,982.31 + 6,005 + 4,700 + 750", cards.includes("1,968.75") && cards.includes("19,437.31"), cards.slice(0, 400));
    const r4 = (await page.getByTestId(`pr-row-${E4}`).innerText()).replace(/\s+/g, " ");
    check("6b. اليومي في المسير: «يومية 140» و«5 أيام × 140» و«1 يوم غير مسجّل» والصافي 750", r4.includes("يومية 140") && r4.includes("5 أيام × 140") && r4.includes("1 يوم غير مسجّل") && (await page.getByTestId(`pr-net-${E4}`).innerText()).includes("750"), r4);
    check("6c. اليومي من غير خانات إضافي", (await page.getByTestId(`pr-otday-${E4}`).count()) === 0);
    await shot(page, "pay-1-run");
    // the payslip opens in its own window
    // the payslip window: catch what it writes
    await page.evaluate(() => { window.__printed = ""; window.open = () => ({ document: { write: (h) => { window.__printed += h; }, close() {} }, focus() {}, print() {} }); });
    // the row's buttons sit behind its ⋮ menu (owner rule 2026-11-28): the menu item clicks the real button
    await page.getByTestId(`pr-row-${E1}`).getByRole("button", { name: "إجراءات الصف" }).first().click().catch(() => {});
    await page.waitForTimeout(300);
    const item = page.getByRole("menuitem", { name: /القسيمة/ });
    if (await vis(item)) await item.first().click(); else await page.getByTestId(`pr-slip-${E1}`).dispatchEvent("click");
    await page.waitForTimeout(400);
    const html = await page.evaluate(() => window.__printed);
    const slip = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    check("7. القسيمة: عنوان الشهر والاستحقاقات والخصومات ورصيد الإجازات", slip.includes("قسيمة راتب — ديسمبر 2026") && slip.includes("الاستحقاقات") && slip.includes("الخصومات") && slip.includes("رصيد الإجازات"), slip.slice(0, 200));
    check("8. القسيمة: «تأمينات — حصة الموظف 11% من 6,000» و«إضافي 10 ساعة نهارًا» والصافي 7,982.31", slip.includes("حصة الموظف 11% من 6,000") && slip.includes("إضافي 10 ساعة نهارًا") && slip.includes("7,982.31"), slip.slice(0, 600));
    const sp = await browser.newPage(); await sp.setViewportSize({ width: 900, height: 900 });
    await sp.setContent(html.replace("window.print()", "0"), { waitUntil: "load" }).catch(() => {});
    await sp.screenshot({ path: `${OUT}/pay-2-slip.png`, fullPage: true }).catch(() => {}); await sp.close();
    // pay the whole run in cash
    await page.getByTestId("pr-pay-all").click(); await page.waitForTimeout(500);
    check("9. «صرف المسير» يفتح نافذة بالموظفين الأربعة والإجمالي", await vis(page.getByTestId("pr-bulk")) && (await page.getByTestId("pr-bulk").innerText()).includes("19,437.31"));
    await shot(page, "pay-3-bulk");
    await page.getByTestId("pr-bulk").getByRole("button", { name: /صرف .* نقدًا/ }).click(); await page.waitForTimeout(600);
    const rv = page.locator("[data-review-host]");
    if (await vis(rv)) { await rv.getByRole("button").filter({ hasText: /تأكيد|صرف/ }).first().click(); await page.waitForTimeout(1500); }
    const paid = calls("payroll_pay");
    const p1 = paid.find((c) => c.body.p_employee === E1)?.body ?? {};
    check("10. صُرف 3 مرتبات، كل موظف بطلب منفصل", paid.length === 3, String(paid.length));
    const pd = calls("payroll_pay_daily");
    check("10b. اليومي اتصرف بـ payroll_pay_daily مرة واحدة للشهر (نقدي)", pd.length === 1 && pd[0].body.p_employee === E4 && pd[0].body.p_payment_method === "cash" && /^\d{4}-\d{2}$/.test(pd[0].body.p_month), JSON.stringify(pd.map((c) => c.body)));
    check("11. موظف (1): 10 ساعات نهارًا وقسط السلفة 500 ونقدي", p1.p_ot_day === 10 && p1.p_ot_night === 0 && p1.p_advance_deduct === 500 && p1.p_payment_method === "cash", JSON.stringify(p1));
    check("12. المسير اتقرأ من جديد بعد الصرف", calls("payroll_run").length >= 2);
    // settings
    await page.getByRole("tab", { name: "إعدادات المرتبات" }).click(); await settle(page);
    check("13. الإعدادات: النسب المصرية في خانات", (await page.getByTestId("ps-ins_employee_pct").inputValue()) === "11" && (await page.getByTestId("ps-ins_max_wage").inputValue()) === "16700");
    await page.getByTestId("ps-ins_min_wage").fill("20000"); await page.waitForTimeout(200);
    check("14. خطأ واضح عند حد أدنى أكبر من الأقصى، والحفظ مقفول", (await page.getByTestId("ps-problem").innerText()).includes("الحد الأدنى") && await page.getByTestId("ps-save").isDisabled());
    await page.getByTestId("ps-ins_min_wage").fill("3200"); await page.getByTestId("ps-ins_max_wage").fill("19300"); await page.waitForTimeout(200);
    await shot(page, "pay-4-settings");
    await page.getByTestId("ps-save").click(); await page.waitForTimeout(800);
    const sv = calls("payroll_settings_save")[0]?.body?.p ?? {};
    check("15. الحفظ يرسل النسب الجديدة (3,200 / 19,300)", sv.ins_min_wage === 3200 && sv.ins_max_wage === 19300 && sv.ins_employee_pct === 11, JSON.stringify(sv));
    // the employee form
    await page.getByRole("tab", { name: "قائمة الموظفين" }).click(); await settle(page);
    // the edit button sits behind the row's ⋮ menu too
    const empRow = page.locator("tr").filter({ hasText: "موظف (1)" }).first();
    await empRow.getByRole("button", { name: "إجراءات الصف" }).click().catch(() => {}); await page.waitForTimeout(300);
    const editItem = page.getByRole("menuitem", { name: /تعديل/ });
    if (await vis(editItem)) await editItem.first().click(); else await empRow.getByTitle("تعديل").dispatchEvent("click");
    await page.waitForTimeout(700);
    const boxOk = await vis(page.getByTestId("emp-payroll"));
    check("16. نموذج الموظف: «مؤمَّن عليه» وأجر الاشتراك والبدلات", boxOk && (await page.getByTestId("emp-ins-wage").inputValue()) === "6000" && (await page.getByTestId("emp-allowances").inputValue()) === "1000");
    await shot(page, "pay-5-form", page.getByTestId("emp-payroll"));
    check("17. لا أخطاء في الصفحة", !db.calls.some((c) => c.pageerror), JSON.stringify(db.calls.filter((c) => c.pageerror)));
    await page.close();
  }

  // B) before 0378 is on the server: no new tab, no new box
  {
    const db = makeDb(OWNER);
    db.rpc.payroll_settings_get = () => ({ __missing: true });
    const { page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/admin/employees`); await settle(page);
    check("18. قبل تطبيق الخادم: لا تبويب «مسير الشهر»", (await page.getByRole("tab", { name: "مسير الشهر" }).count()) === 0 && await vis(page.getByRole("tab", { name: "قائمة الموظفين" })));
    await page.close();
  }

  // C) the side tab switch in settings: off → the handle is gone on every page
  {
    const db = makeDb(MANAGER);
    db.settings = [{ scope: T, key: "display_settings", value: { sideTab: false } }];
    db.rpc.my_shortcuts = () => [];
    const { page } = await open(browser, db, MANAGER);
    await page.goto(`${BASE}/branch/${SH}/inventory-count`); await settle(page);
    check("19. «إظهار اللسان الجانبي» مقفول: لا لسان", (await page.getByTestId("side-tab-handle").count()) === 0);
    await page.close();
    const db2 = makeDb(OWNER);
    const o2 = await open(browser, db2, OWNER);
    await o2.page.setViewportSize({ width: 1440, height: 950 });
    await o2.page.goto(`${BASE}/admin/settings`); await settle(o2.page);
    const tab = o2.page.getByRole("button", { name: /البحث والعرض/ });
    if (await vis(tab)) { await tab.first().click(); await o2.page.waitForTimeout(500); }
    check("20. الإعدادات ← البحث والعرض: مفتاح «إظهار اللسان الجانبي»", await vis(o2.page.getByTestId("ds-side-tab")));
    await o2.page.getByTestId("ds-side-tab").scrollIntoViewIfNeeded().catch(() => {});
    await shot(o2.page, "pay-6-side-tab-switch", o2.page.getByTestId("display-settings"));
    await o2.page.close();
  }

  console.log(results.join("\n"));
  console.log(results.some((r) => r.startsWith("❌")) ? "SOME FAILED" : "ALL PASS");
  await browser.close();
})();

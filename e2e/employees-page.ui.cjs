// employees-page (owner 2026-12-13 «تمام نفذ وارفع»): the branch employees page is ONE page — five cards on top, two tabs
// («الموظفين والسلف والمرتبات» with a red badge of waiting advance requests, «الحضور والانصراف»), shortcut chips under each tab,
// an «السلف» column in the list, and the new «كشف الحضور والساعات» (choose employees, the first one open, nine cards, the days
// as rows, «حتى اليوم» / «الشهر كله»). «الحضور» in the side bar opens the same page on its attendance tab.
// Nothing is saved: the database is faked in the browser, the clock is fixed at 13/12/2026 noon (Cairo).
// Run after a build + preview: node e2e/employees-page.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "1329f6cc-0000-0000-0000-000000000001";
const E1 = "e2000000-0000-4000-8000-000000000001", E2 = "e2000000-0000-4000-8000-000000000002";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const SETTINGS = { ins_employee_pct: 11, ins_company_pct: 18.75, ins_min_wage: 2700, ins_max_wage: 16700, ot_day_pct: 35, ot_night_pct: 70,
  month_days: 30, day_hours: 8, leave_first: 15, leave_second: 21, leave_long: 30, leave_disabled: 45, saved: true };

// E1: monthly 6,000, starts 09:00 (10 minutes grace), off on Friday (4/12 and 11/12).
// 1 حضر · 2 غاب · 3 متأخر 40 د · 5–10 حضر · 12 not recorded · 13 (today) came in, not out yet → 9 of 11 work days = 82%.
const at = (d, h, m) => `2026-12-${String(d).padStart(2, "0")}T${String(h - 2).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`; // Cairo = UTC+2
const day = (d) => `2026-12-${String(d).padStart(2, "0")}`;
let n = 0;
const row = (emp, d, status, inH, inM, outH, outM) => ({ id: `att-${++n}`, branch_id: B1, tenant_id: T, employee_id: emp, employee_name: emp === E1 ? "ا/محمد طه" : "سامح اليومية",
  date: day(d), status, hours: null, check_in: inH == null ? null : at(d, inH, inM), check_out: outH == null ? null : at(d, outH, outM), paid_extra: false, created_at: `${day(d)}T07:00:00Z` });
function makeDb() {
  const attendance = [];
  for (const d of [1, 5, 7, 8]) attendance.push(row(E1, d, "present", 9, 0, 17, 0));
  // sheet review rules (owner 2026-12-13): 6 = «حضر» without times (full day) · 9 = forgot to check out (24:30 → ⚠️, one normal day)
  // · 10 = stayed to 19:00 (2 h «إضافي», not paid)
  attendance.push(row(E1, 6, "present"), { ...row(E1, 9, "present", 9, 0, null), check_out: "2026-12-10T07:30:00Z" }, row(E1, 10, "present", 9, 0, 19, 0));
  attendance.push(row(E1, 2, "absent"), row(E1, 3, "late", 9, 40, 17, 0), row(E1, 13, "present", 9, 5, null));
  for (const d of [1, 2, 3, 13]) attendance.push(row(E2, d, "present", 10, 0, 18, 0));
  return {
    calls: [], rpc: {},
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [
      { id: E1, user_id: null, name: "ا/محمد طه", tenant_id: T, is_active: true, branch_id: B1, base_salary: 6000, pay_type: "monthly", role: "cashier", job_title: "كاشير",
        work_start: "09:00", work_end: "17:00", work_days: [0, 1, 2, 3, 4, 6], late_grace_minutes: 10, hire_date: "2025-01-01", created_at: "2025-01-01T10:00:00Z" },
      { id: E2, user_id: null, name: "سامح اليومية", tenant_id: T, is_active: true, branch_id: B1, base_salary: 0, pay_type: "daily", daily_wage: 300, role: "employee", job_title: "عامل",
        work_start: "10:00", work_end: "18:00", work_days: null, late_grace_minutes: 0, hire_date: "2025-06-01", created_at: "2025-06-01T10:00:00Z" }],
    role_permissions: [], user_permissions: [], permission_templates: [], settings: [],
    attendance,
    employee_adjustments: [
      { id: "adj-1", employee_id: E1, branch_id: B1, tenant_id: T, entry_date: day(7), kind: "bonus", amount: 200, reason: "التزام", status: "active" },
      { id: "adj-2", employee_id: E1, branch_id: B1, tenant_id: T, entry_date: day(3), kind: "penalty", amount: 100, reason: "تأخير", status: "active" }],
    advance_requests: [{ id: "req-1", employee_id: E1, branch_id: B1, tenant_id: T, amount: 2000, status: "approved_pending_funds", reason: "ظرف", created_at: "2026-12-12T10:00:00Z",
      requested_by: OWNER, employees: { name: "ا/محمد طه", job_title: "كاشير", user_id: null } }],
    advances: [{ id: "adv-1", employee_id: E2, branch_id: B1, tenant_id: T, amount: 2000, remaining: 1250, status: "active", created_at: "2026-11-01T10:00:00Z" }],
    salaries: [], vouchers: [], branch_schedules: [], branch_closures: [],
  };
}

function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "or"].includes(k) || k.includes(".")) continue;
    const m = /^(eq|neq|gte|lte|gt|lt|is|in)\.(.*)$/.exec(v);
    if (!m) continue;
    const [, op, raw] = m;
    rows = rows.filter((r) => {
      const x = r[k];
      if (op === "eq") return x === undefined || String(x) === raw;
      if (op === "neq") return String(x) !== raw;
      if (op === "is") return raw === "null" ? x === null || x === undefined : String(x) === raw;
      if (op === "in") return raw.replace(/[()"]/g, "").split(",").includes(String(x));
      if (typeof x === "number") { const b = Number(raw); return op === "gte" ? x >= b : op === "lte" ? x <= b : op === "gt" ? x > b : x < b; }
      const a = String(x ?? ""), b = raw;
      return op === "gte" ? a >= b : op === "lte" ? a <= b : op === "gt" ? a > b : a < b;
    });
  }
  return rows;
}

async function open(browser, db, me) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ar-EG", timezoneId: "Africa/Cairo", acceptDownloads: true });
  await ctx.clock.setFixedTime(new Date("2026-12-13T12:00:00+02:00"));
  const page = await ctx.newPage();
  await page.addInitScript(() => { const seen = new WeakSet(); setInterval(() => document.querySelectorAll('[data-testid="uf-toggle"][aria-expanded="false"]').forEach((b) => { if (!seen.has(b)) { seen.add(b); b.click(); } }), 100); });
  page.on("pageerror", (e) => db.calls.push({ pageerror: `${String(e).slice(0, 200)} ${String(e.stack ?? "").split("\n").slice(0, 4).join(" | ").slice(0, 400)}` }));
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
      if (db.rpc[name]) return json(db.rpc[name](body));
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { let b = null; try { b = req.postDataJSON(); } catch {} db.calls.push({ table, method, body: b, q: decodeURIComponent(url.search) }); return json([]); }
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
const vis = (loc) => loc.first().isVisible().catch(() => false);
const txt = (loc) => loc.first().innerText().catch(() => "");
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1200); };
const shot = (page, name, loc) => (loc ? loc.screenshot({ path: `${OUT}/${name}.png` }) : page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })).catch((e) => console.log("shot", name, String(e).slice(0, 120)));

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  db.rpc.payroll_settings_get = () => SETTINGS;
  db.rpc.payroll_run = (b) => ({ month: b.p_month, branch: b.p_branch, settings: SETTINGS, rows: [{ employee_id: E1, name: "ا/محمد طه", job_title: "كاشير", hire_date: "2025-01-01",
    national_id: null, month: b.p_month, base: 6000, work_days: 26, paid_days: 25, daily_rate: 230.77, counts: { present: 9, absent: 1, leave: 0, half_day: 0, hourly: 0, not_recorded: 1 },
    attendance_deduction: 230.77, attendance_amount: 5769.23, advance_due: 0, advance_remaining: 0, adjustments: { bonus: 200, penalty: 100, items: [] }, allowances: 0, insured: false,
    insured_wage: null, insurance_employee: 0, insurance_company: 0, leave_used: 0, paid: null }] });
  db.rpc.daily_wage_pending = () => [];
  db.rpc.my_shortcuts = () => [];
  const { page, ctx } = await open(browser, db, OWNER);
  db.step = "team";
  await page.goto(`${BASE}/branch/${B1}/employees`); await settle(page);

  // 1) the cards
  const cards = page.getByTestId("emp-cards");
  const cardsText = await txt(cards);
  check("خمس كروت فوق", (await cards.locator(":scope > *").count()) === 5, cardsText.replace(/\s+/g, " ").slice(0, 200));
  check("كارت الموظفين: 2 (1 شهري · 1 يومية)", /الموظفين[\s\S]*2[\s\S]*1 شهري · 1 يومية/.test(cardsText));
  check("كارت الحاضرون اليوم: 2 من 2", /الحاضرون اليوم[\s\S]*2 من 2/.test(cardsText));
  check("كارت غياب الشهر: 1 يوم", /غياب الشهر[\s\S]*1 يوم/.test(cardsText));
  check("كارت طلبات سلف منتظرة: 1 بمبلغ 2,000", /طلبات سلف منتظرة[\s\S]*1[\s\S]*2,000/.test(cardsText));
  check("كارت مرتبات الشهر: صُرف لـ 0 من 1", /مرتبات الشهر[\s\S]*صُرف لـ 0 من 1/.test(cardsText));

  // 2) two tabs only, the badge
  const tabs = page.getByRole("tablist").first().getByRole("tab");
  check("تابين بس", (await tabs.count()) === 2, (await tabs.allInnerTexts()).join(" | "));
  check("علامة حمراء بعدد الطلبات (1)", (await txt(page.getByTestId("emp-tab-badge"))).trim() === "1");

  // 3) the chips
  check("زراير التنقل: الموظفين / طلبات السلف (1) / مسير الشهر — ومفيش «اليوميات المنتظرة»",
    (await txt(page.getByTestId("jump-emp-list"))) === "الموظفين" && (await txt(page.getByTestId("jump-emp-adv"))) === "طلبات السلف (1)"
    && (await txt(page.getByTestId("jump-emp-pay"))) === "مسير الشهر" && (await page.getByTestId("jump-emp-daily").count()) === 0);
  check("أول زرار أزرق في الأول", (await page.getByTestId("jump-emp-list").getAttribute("aria-current")) === "true");

  // 4) «السلف» column
  const a1 = await txt(page.getByTestId(`emp-adv-${E1}`)), a2 = await txt(page.getByTestId(`emp-adv-${E2}`));
  check("عمود السلف: طلب 2,000 ينتظر الصرف", /طلب 2,000/.test(a1) && /ينتظر الصرف/.test(a1), a1);
  check("عمود السلف: باقي 1,250", /باقي 1,250/.test(a2), a2);
  await shot(page, "ep1-team-top", null);

  // 5) sections + chip jump
  check("قسم طلبات السلف ظاهر في نفس التاب", await vis(page.locator("#emp-adv").getByText("طلبات السلف")));
  check("قسم مسير الشهر ظاهر في نفس التاب", await vis(page.locator("#emp-pay").getByText("مسير الشهر")));
  check("قسم «اليوميات المنتظرة» اتشال (الصرف من المسير)", (await page.getByTestId("daily-pending-card").count()) === 0);
  await page.getByTestId("jump-emp-pay").click(); await page.waitForTimeout(1200);
  const payTop = await page.locator("#emp-pay").evaluate((el) => el.getBoundingClientRect().top);
  check("زرار «مسير الشهر» ينزل للقسم ويبقى أزرق", payTop < 400 && (await page.getByTestId("jump-emp-pay").getAttribute("aria-current")) === "true", `top=${Math.round(payTop)}`);
  check("الزراير لازقة فوق وانت نازل", await page.getByTestId("jump-chips").first().isVisible());
  await page.screenshot({ path: `${OUT}/ep2-team-payroll.png` });
  await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(300);
  await page.getByTestId("emp-cards").getByText("طلبات سلف منتظرة").click(); await page.waitForTimeout(1200);
  const advTop = await page.locator("#emp-adv").evaluate((el) => el.getBoundingClientRect().top);
  check("كارت «طلبات سلف منتظرة» يودّي للطلبات", advTop < 200, `top=${Math.round(advTop)}`);

  // 6) the attendance tab
  db.step = "attendance";
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("tab", { name: /الحضور والانصراف/ }).click(); await settle(page);
  check("الرابط بقى ?tab=attendance", /tab=attendance/.test(page.url()), page.url());
  check("زراير التاب التاني: حضور اليوم والتقويم / كشف الحضور / سجل الدخول والانصراف",
    (await txt(page.getByTestId("jump-att-board"))) === "حضور اليوم والتقويم" && (await txt(page.getByTestId("jump-att-sheet"))) === "كشف الحضور" && (await txt(page.getByTestId("jump-att-log"))) === "سجل الدخول والانصراف");
  check("الكشف ظاهر", await vis(page.getByTestId("sheet")));
  check("أول موظف مفتوح والتاني مقفول بسطر ملخص", await vis(page.getByTestId(`sheet-cards-${E1}`)) && !(await vis(page.getByTestId(`sheet-cards-${E2}`))) && await vis(page.getByTestId(`sheet-sum-${E2}`)));
  const c1 = (await txt(page.getByTestId(`sheet-cards-${E1}`))).replace(/\s+/g, " ");
  check("9 كروت للموظف", (await page.getByTestId(`sheet-cards-${E1}`).locator(":scope > *").count()) === 9, c1.slice(0, 300));
  check("سعر الساعة 25 (6000 ÷ 30 ÷ 8)", /سعر الساعة 25/.test(c1), c1.slice(0, 300));
  check("نسبة الحضور 82% ونسبة الغياب 9%", /نسبة الحضور 82%/.test(c1) && /نسبة الغياب 9%/.test(c1), c1.slice(0, 300));
  check("التأخير 40 د · بونص 200 · جزاء 100", /تأخير 40 د/.test(c1) && /بونص[^0-9]*200/.test(c1) && /جزاء[^0-9]*100/.test(c1), c1.slice(0, 300));
  check("يوم 7: البونص على يومه", /\+200/.test(await txt(page.getByTestId(`sheet-day-${E1}-2026-12-07`))));
  check("يوم 4 (الجمعة): إجازته الأسبوعية", /إجازته الأسبوعية/.test(await txt(page.getByTestId(`sheet-day-${E1}-2026-12-04`))));
  check("يوم 12: غير مسجّل", /غير مسجّل/.test(await txt(page.getByTestId(`sheet-day-${E1}-2026-12-12`))));
  check("يوم 13: لم ينصرف بعد", /لم ينصرف بعد/.test(await txt(page.getByTestId(`sheet-day-${E1}-2026-12-13`))));
  check("حتى اليوم: يوم 20 مش ظاهر", !(await vis(page.getByTestId(`sheet-day-${E1}-2026-12-20`))));
  check("صف الإجمالي ظاهر", await vis(page.getByTestId(`sheet-total-${E1}`)));
  // the review rules: «حضر» with no times = a full day; over 16 h = ⚠️ counted as one day; after the day's hours = «إضافي»
  const d6 = await txt(page.getByTestId(`sheet-day-${E1}-2026-12-06`));
  check("يوم 6 «حضر» من غير أوقات: «يوم كامل» وقيمته 200", /يوم كامل/.test(d6) && /200/.test(d6), d6.replace(/\s+/g, " "));
  check("يوم 9 نسي ينصرف: ⚠️ «راجعه» وقيمته يوم عادي 200", await vis(page.getByTestId(`sheet-suspect-${E1}-2026-12-09`)) && /200/.test(await txt(page.getByTestId(`sheet-day-${E1}-2026-12-09`))));
  check("عدّاد «يوم انصراف غير مضبوط» فوق", await vis(page.getByTestId(`sheet-suspect-count-${E1}`)));
  const d10 = (await txt(page.getByTestId(`sheet-day-${E1}-2026-12-10`))).replace(/\s+/g, " ");
  check("يوم 10 قعد لـ 7 بالليل: إضافي 2:00 والقيمة 200 بس", /2:00/.test(d10) && /200/.test(d10) && !/250/.test(d10), d10);
  await page.locator("#att-sheet").scrollIntoViewIfNeeded();
  await shot(page, "ep3-sheet", page.getByTestId("sheet"));
  await page.getByTestId("sheet-whole").click(); await page.waitForTimeout(500);
  check("«الشهر كله»: يوم 20 ظاهر", await vis(page.getByTestId(`sheet-day-${E1}-2026-12-20`)));
  await page.getByTestId("sheet-to-today").click(); await page.waitForTimeout(300);
  await page.getByTestId(`sheet-toggle-${E2}`).click(); await page.waitForTimeout(400);
  check("«فتح» يفتح الموظف التاني", await vis(page.getByTestId(`sheet-cards-${E2}`)));
  await page.getByTestId("sheet-pick").click(); await page.waitForTimeout(400);
  await page.getByTestId(`sheet-pick-${E2}`).click(); await page.waitForTimeout(400);
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  check("شيلت الموظف التاني من القايمة فاختفى", !(await vis(page.getByTestId(`sheet-emp-${E2}`))) && await vis(page.getByTestId(`sheet-emp-${E1}`)));
  check("سجل الدخول والانصراف تحت", await vis(page.locator("#att-log").getByText("سجل الدخول والانصراف")));
  await page.getByTestId("jump-att-log").click(); await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/ep4-att-log.png` });
  await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(400);
  await shot(page, "ep5-attendance-full", null);

  // 7) «الحضور» in the side bar opens the same page on attendance; the page remembers the last tab
  await page.goto(`${BASE}/branch/${B1}/attendance`); await settle(page);
  check("/attendance يفتح صفحة الموظفين على تاب الحضور", /\/employees\?tab=attendance/.test(page.url()) && await vis(page.getByTestId("sheet")), page.url());
  await page.goto(`${BASE}/branch/${B1}/employees`); await settle(page);
  check("الصفحة فاكرة آخر تاب اتفتح", await vis(page.getByTestId("sheet")));

  check("مفيش حاجة اتحفظت (قبل تجربة الساعات)", !db.calls.some((c) => c.method && c.method !== "GET" && c.table !== "user_presence"), JSON.stringify(db.calls.filter((c) => c.method && c.method !== "GET" && c.table !== "user_presence")).slice(0, 200));
  // 8) «من … إلى …» on «حضور اليوم» (owner 2026-12-13 (أ)(أ)(أ) + Esc / Enter)
  await page.goto(`${BASE}/branch/${B1}/employees?tab=attendance`); await settle(page);
  const t2 = page.getByTestId(`att-times-${E2}`);
  check("حضور اليوم: «من … إلى …» تحت الموظف الحاضر", await vis(t2) && (await page.getByTestId(`att-from-${E2}`).inputValue()) === "10:00" && (await page.getByTestId(`att-to-${E2}`).inputValue()) === "18:00",
    await t2.innerText().catch(() => ""));
  check("سطر «الكل» فيه «من … إلى …»", await vis(page.getByTestId("bulk-times")));
  const nPatch = () => db.calls.filter((c) => c.table === "attendance" && c.method === "PATCH").length;
  const p0 = nPatch();
  await page.getByTestId(`att-from-${E2}`).fill("10:40"); await page.waitForTimeout(200);
  await page.getByTestId(`att-from-${E2}`).press("Escape"); await page.waitForTimeout(500);
  check("Esc يرجّع الوقت ومش بيحفظ", (await page.getByTestId(`att-from-${E2}`).inputValue()) === "10:00" && nPatch() === p0);
  await page.getByTestId(`att-from-${E2}`).fill("10:40"); await page.waitForTimeout(200);
  check("دخل بعد ميعاده: «متأخر 40 دقيقة» ظهر", (await page.getByTestId(`att-late-${E2}`).innerText().catch(() => "")).includes("40"));
  await page.screenshot({ path: `${OUT}/ep6-times.png` });
  await page.getByTestId(`att-from-${E2}`).press("Enter"); await page.waitForTimeout(700);
  const sentP = db.calls.filter((c) => c.table === "attendance" && c.method === "PATCH").pop();
  check("Enter يحفظ: حضر متأخر + الدخول 10:40 + الخروج 6:00", !!sentP && sentP.body?.status === "late" && sentP.body?.check_in === "2026-12-13T08:40:00.000Z" && sentP.body?.check_out === "2026-12-13T16:00:00.000Z",
    JSON.stringify(sentP?.body));
  check("Enter نقل للخانة اللي بعدها", await page.evaluate((id) => document.activeElement?.getAttribute("data-testid") === `att-to-${id}`, E2));
  check("حفظة واحدة بس (مش مرتين)", nPatch() === p0 + 1, String(nPatch() - p0));

  // 9) «تسجيل حالة يدوي»: from–to with the effect line; a late start saves «حضر متأخر»
  await page.getByTestId("manual-att-open").click(); await page.waitForTimeout(400);
  check("نافذة «تسجيل حالة يدوي» اتفتحت", await vis(page.getByTestId("manual-att")));
  await page.getByTestId("manual-att-emp").click(); await page.waitForTimeout(250);
  await page.getByRole("option", { name: "سامح اليومية" }).click(); await page.waitForTimeout(300);
  check("اختيار الموظف ملا «من … إلى …» من اليوم المسجّل", (await page.getByTestId("manual-att-from").inputValue()) === "10:00" && (await page.getByTestId("manual-att-to").inputValue()) === "18:00",
    `${await page.getByTestId("manual-att-from").inputValue()} → ${await page.getByTestId("manual-att-to").inputValue()}`);
  await page.getByTestId("manual-att-from").fill("10:15"); await page.waitForTimeout(250);
  const eff = await txt(page.getByTestId("manual-att-effect"));
  check("سطر الأثر: 7:45 ساعة · متأخر 15 دقيقة", /7:45/.test(eff) && /متأخر 15 دقيقة/.test(eff), eff.replace(/\s+/g, " "));
  await page.screenshot({ path: `${OUT}/ep7-manual.png` });
  const mp0 = nPatch();
  await page.getByTestId("manual-att-save").click(); await page.waitForTimeout(700);
  const mSent = db.calls.filter((c) => c.table === "attendance" && c.method === "PATCH").pop();
  check("الحفظ: حضر متأخر + الدخول 10:15 + الخروج 6:00", nPatch() === mp0 + 1 && mSent?.body?.status === "late" && mSent?.body?.check_in === "2026-12-13T08:15:00.000Z" && mSent?.body?.check_out === "2026-12-13T16:00:00.000Z",
    JSON.stringify(mSent?.body));

  const e = db.calls.filter((c) => c.pageerror);
  check("مفيش أخطاء في الصفحة", !e.length, e.map((x) => x.pageerror).join(" | ").slice(0, 600));
  await ctx.close(); await browser.close();
  console.log(results.join("\n"));
  console.log(results.some((r) => r.startsWith("❌")) ? "SOME FAILED" : "ALL PASS");
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})().catch((e) => { console.error("FATAL", e); process.exit(1); });

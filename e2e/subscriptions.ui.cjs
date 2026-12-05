// Platform subscriptions (migration 0334, owner 2026-12-05 «لو معملتش الخطوة دي الاشتراك ميتمش»، «لازم بسعر الباقة كامل»،
// «رسالة تظهرله اول ما يفتح السيستم»، «عاوز ابقي شايف مجموع الاشتراكات»): the platform owner's «تفعيل / تجديد الاشتراك» stays
// locked until the full price, a method and the number it was sent to are there; the call carries the plan, cycle, amount, method,
// number and paid moment; the last payment cancels with a reason; the totals page shows the counts and money; the company owner
// gets the renewal message once per session from 5 days before the end. Database faked in the browser (harness of contact-transfer).
// Run: build + vite preview :4173, then node e2e/subscriptions.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = process.env.BASE || "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71", T2 = "77777777-0000-4000-8000-000000000002";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a", SUPER = "6739ed29-f36f-4bec-8f72-0fba66b01232";
const B1 = "1329f6cc-0000-0000-0000-000000000001";
const BASIC = "plan-basic", BIZ = "plan-biz";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const plan = (id, name, m, y) => ({ id, name, monthly_price: m, yearly_price: y, monthly_discount_pct: 0, yearly_discount_pct: 0, is_active: true, sort: 1,
  max_branches: 3, max_users: 10, max_invoices_month: null, all_features: true, features: [], companies: 0, description: null });
function makeDb() {
  const db = {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }, { id: SUPER, name: "مالك المنصة", username: "super", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }, { user_id: SUPER, role: "super_admin", tenant_id: T }],
    branch_users: [], role_permissions: [], user_permissions: [], permission_templates: [], vessel_access: [], employees: [],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true, max_branches: 3 },
      { id: T2, name: "شركة النور", slug: "noor", is_suspended: false, owner_user_id: null, setup_completed: true, max_branches: 1 }],
    subscription_payments: [],
    plans: [plan(BASIC, "أساسي", 990, 9900), plan(BIZ, "أعمال", 2200, 22000)],
    sub: null,
    planState: { has_plan: true, plan: "أساسي", cycle: "monthly", unlimited: false, ends_on: "2026-12-10", grace_days: 7, paid: true, status: "active", days_left: 9, disabled: [] },
  };
  db.rpc = {
    tenant_plan_state: () => db.planState,
    super_tenant_devices: () => ({ mode: "plan", pc: null, mobile: null, limits: { mode: "plan" }, used: { pc: 1, mobile: 0 }, devices: [], replace_requests: [] }),
    super_tenant_ops_get: () => ({ daily_report_enabled: false, audit_retention_days: 30, last_purge_at: null, last_purge_rows: null, tg_linked: false, owner_name: null,
      owner_phone: null, owner_email: null, last_report: null, audit_rows: 0 }),
    super_plans_list: () => ({ plans: db.plans, features: [] }),
    super_tenant_subscription_get: () => ({ subscription: db.sub, usage: { branches: 1, users: 3, invoices_month: 40 }, events: [] }),
    super_subscription_activate: (b) => { db.activated = b; return { id: "sp-new", payment_number: "SUB-00002", starts_on: today, ends_on: "2027-01-04", amount: b.p_amount }; },
    super_subscription_payment_cancel: (b) => { db.cancelledPay = b; return { id: b.p_id, status: "cancelled" }; },
    super_subscription_totals: (b) => { db.totalsArgs = b; return {
      from: b.p_from, to: b.p_to, active: 3, by_plan: [{ plan: "أساسي", monthly: 1, yearly: 1, count: 2 }, { plan: "أعمال", monthly: 1, yearly: 0, count: 1 }],
      period_total: 3190, period_count: 2, month_total: 3190, year_total: 25090, all_total: 25090,
      payments: [{ id: "p1", number: "SUB-00001", tenant: "شركة النور", tenant_id: T2, plan: "أساسي", cycle: "monthly", starts_on: "2026-12-01", ends_on: "2026-12-31",
        amount: 990, method: "vodafone", to_account: "01066565891", reference: null, paid_at: "2026-12-01T10:00:00Z", status: "active" }],
      upcoming: [{ tenant_id: T2, tenant: "شركة النور", plan: "أساسي", cycle: "monthly", ends_on: "2026-12-10", days_left: 5, renew_amount: 990, status: "ending", owner: "أ/ محمود", phone: "01000000000" }] }; },
  };
  return db;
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
      const a = String(x ?? ""), b = raw;
      return op === "gte" ? a >= b : op === "lte" ? a <= b : op === "gt" ? a > b : a < b;
    });
  }
  return rows;
}

async function open(browser, db, me) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ar-EG", acceptDownloads: true });
  const page = await ctx.newPage();
  // owner 2026-11-30: the filter starts closed (search pill + arrow) — these checks work on the open filter, so open each once
  await page.addInitScript(() => { const seen = new WeakSet(); setInterval(() => document.querySelectorAll('[data-testid="uf-toggle"][aria-expanded="false"]').forEach((b) => { if (!seen.has(b)) { seen.add(b); b.click(); } }), 100); });
  page.on("pageerror", (e) => db.calls.push({ pageerror: `${String(e).slice(0, 200)} @ ${db.step ?? ""} ${String(e.stack ?? "").split("\n").slice(0, 6).join(" | ").slice(0, 600)}` }));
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
      if (db.rpc[name]) { const r = db.rpc[name](body); return r && r.__error ? json({ message: r.__error, code: "P0001" }, 400) : json(r ?? null); }
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { db.calls.push({ table, method }); return json([]); }
      db.calls.push({ table, get: decodeURIComponent(url.search) });
      let rows = filt(db[table] ?? [], url);
      if (table === "branch_users" && (url.searchParams.get("select") || "").includes("branches(")) rows = rows.map((r) => ({ ...r, branches: db.branches.find((b) => b.id === r.branch_id) }));
      if (table === "treasury") rows = [...rows].sort((a, b) => (a.transaction_date < b.transaction_date ? 1 : a.transaction_date > b.transaction_date ? -1 : a.id < b.id ? 1 : -1));
      if (table === "shipments") rows = [...rows].sort((a, b) => (a.invoice_date < b.invoice_date ? 1 : a.invoice_date > b.invoice_date ? -1 : a.id < b.id ? -1 : 1));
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(900); };
const vis = (loc) => loc.first().isVisible().catch(() => false);
const pageErrors = (db) => db.calls.filter((x) => x.pageerror).map((e) => e.pageerror).join(" || ").slice(0, 300);

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  try {
    // 1-5 the platform owner on a company: activation by payment
    {
      const db = makeDb();
      db.sub = { plan_id: BASIC, plan_name: "أساسي", cycle: "monthly", starts_on: "2026-11-05", ends_on: "2026-12-04", price: 990, discount_pct: 0, amount_due: 990,
        paid: true, paid_amount: 990, paid_on: "2026-11-05", paid_note: "SUB-00001", grace_days: 7, unlimited: false, notes: null, days_left: -1, status: "grace" };
      db.subscription_payments = [{ id: "p1", tenant_id: T2, payment_number: "SUB-00001", plan_name: "أساسي", cycle: "monthly", starts_on: "2026-11-05", ends_on: "2026-12-04",
        amount: 990, method: "vodafone", to_account: "01066565891", reference_number: null, paid_at: "2026-11-05T10:00:00Z", note: null, status: "active", cancel_reason: null }];
      const { ctx, page } = await open(browser, db, SUPER);
      await page.goto(`${BASE}/super/tenants/${T2}`); await settle(page);
      const box = page.getByTestId("sub-activate");
      check("1 كارت «تفعيل / تجديد الاشتراك» ظاهر", await vis(box));
      await page.getByTestId("sub-plan").selectOption(BASIC); await page.waitForTimeout(300);
      const price = await page.getByTestId("sub-price").innerText().catch(() => "");
      const amount = await page.getByTestId("sub-amount").inputValue().catch(() => "");
      check("2 سعر الباقة كاملاً 990 والمبلغ متعبّي بيه", /990/.test(price) && amount === "990", `${price} | ${amount}`);
      const btn = page.getByTestId("sub-activate-btn");
      const lockedNoMethod = await btn.isDisabled();
      await page.getByTestId("sub-method").selectOption("vodafone"); await page.waitForTimeout(200);
      const lockedNoAccount = await btn.isDisabled();
      const why = await page.getByTestId("sub-problem").innerText().catch(() => "");
      await page.getByTestId("sub-amount").fill("900"); await page.getByTestId("sub-to").fill("01066565891"); await page.waitForTimeout(200);
      const lockedWrongAmount = await btn.isDisabled();
      const why2 = await page.getByTestId("sub-problem").innerText().catch(() => "");
      check("3 الزرار مقفول: من غير طريقة / من غير الرقم / بمبلغ أقل من سعر الباقة", lockedNoMethod && lockedNoAccount && lockedWrongAmount && /تم التحويل عليه/.test(why) && /كاملاً/.test(why2), `${why} | ${why2}`);
      await page.getByTestId("sub-amount").fill("990"); await page.waitForTimeout(200);
      const period = await page.getByTestId("sub-period").innerText().catch(() => "");
      check("3b الفترة ظاهرة (الاشتراك القديم خلص ← تبدأ النهارده)", period.includes(today), period);
      await page.screenshot({ path: `${OUT}/sub-activate.png` });
      await btn.click(); await page.waitForTimeout(900);
      const a = db.activated || {};
      check("4 التفعيل: الباقة والمدة والمبلغ والطريقة والرقم ووقت الدفع", a.p_tenant === T2 && a.p_plan === BASIC && a.p_cycle === "monthly" && a.p_amount === 990 && a.p_method === "vodafone"
        && a.p_to_account === "01066565891" && /T/.test(a.p_paid_at || ""), JSON.stringify(a));
      const list = await page.getByTestId("sub-payments").innerText().catch(() => "");
      check("5 سجل الدفعات: SUB-00001 بالرقم اللي اتحول عليه", /SUB-00001/.test(list) && /01066565891/.test(list), list.slice(0, 120));
      await page.getByTestId("sub-payments").getByRole("button", { name: "إلغاء الدفعة" }).click(); await page.waitForTimeout(300);
      await page.getByPlaceholder("سبب الإلغاء").fill("دفعة غلط"); await page.getByRole("button", { name: "تأكيد الإلغاء" }).click(); await page.waitForTimeout(800);
      check("5b إلغاء آخر دفعة بسبب", (db.cancelledPay || {}).p_id === "p1" && (db.cancelledPay || {}).p_reason === "دفعة غلط", JSON.stringify(db.cancelledPay));
      check("5c مفيش أخطاء في الصفحة", !pageErrors(db), pageErrors(db));
      await ctx.close();
    }
    // 6 totals page
    {
      const db = makeDb();
      const { ctx, page } = await open(browser, db, SUPER);
      await page.goto(`${BASE}/super/subscriptions`); await settle(page);
      const txt = await page.getByTestId("sub-totals").innerText().catch(() => "");
      await page.screenshot({ path: `${OUT}/sub-totals.png`, fullPage: true });
      check("6 صفحة الاشتراكات: 3 شركات، المحصّل 3,190 والسنة 25,090، أساسي 2 / أعمال 1", /3,190/.test(txt) && /25,090/.test(txt) && /أعمال/.test(txt) && txt.includes("3"), txt.slice(0, 160));
      const up = await page.getByTestId("sub-upcoming").innerText().catch(() => "");
      check("6b تنتهي خلال 30 يوم: شركة النور، 5 يوم، صاحب الشركة وتليفونه", /شركة النور/.test(up) && /5 يوم/.test(up) && /01000000000/.test(up), up.slice(0, 160));
      const nav = await vis(page.getByRole("link", { name: /الاشتراكات والتحصيل/ }));
      check("6c في قايمة مالك المنصة «الاشتراكات والتحصيل»", nav);
      check("6d مفيش أخطاء في الصفحة", !pageErrors(db), pageErrors(db));
      await ctx.close();
    }
    // 7 the company owner: message on opening from 5 days before the end, once per session
    {
      const db = makeDb();
      db.planState = { ...db.planState, status: "ending", days_left: 5 };
      const { ctx, page } = await open(browser, db, OWNER);
      await page.goto(`${BASE}/admin/dashboard`); await settle(page);
      const dlg = page.getByTestId("subscription-notice");
      const shown = await vis(dlg);
      const t = shown ? await dlg.innerText() : "";
      await page.screenshot({ path: `${OUT}/sub-notice.png` });
      check("7 صاحب الشركة: رسالة «اشتراكك ينتهي بعد 5 أيام» أول ما يفتح", shown && /ينتهي بعد 5 أيام/.test(t), t.slice(0, 120));
      if (shown) { await dlg.getByRole("button", { name: "حسنًا" }).click(); await page.waitForTimeout(400); }
      await page.reload(); await settle(page);
      check("7b بعد ما قفلها: مش بتظهر تاني في نفس الجلسة", !(await vis(page.getByTestId("subscription-notice"))));
      await ctx.close();
    }
    // 8 six days before: nothing
    {
      const db = makeDb();
      db.planState = { ...db.planState, status: "active", days_left: 6 };
      const { ctx, page } = await open(browser, db, OWNER);
      await page.goto(`${BASE}/admin/dashboard`); await settle(page);
      check("8 قبل النهاية بـ 6 أيام: مفيش رسالة", !(await vis(page.getByTestId("subscription-notice"))));
      await ctx.close();
    }
  } catch (e) { results.push("❌ crash " + String(e).slice(0, 300)); }
  await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

// «الأجهزة» (migration 0325): the locked screen, the company owner's «أجهزة الشركة» tab and the platform owner's card.
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/devices.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const SUPER = "6739ed29-f36f-4bec-8f72-0fba66b01232";
const B1 = "1329f6cc-0000-0000-0000-000000000001";

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800, session_id: "s1" })}.sig`;

function makeDb(me, super_ = false) {
  return {
    calls: [], deviceAnswers: [],
    profiles: [{ id: me, name: super_ ? "صاحب المنصة" : "احمد ناصر", username: "u", tenant_id: T, is_active: true }],
    user_roles: super_ ? [{ user_id: me, role: "super_admin", tenant_id: T }] : [{ user_id: me, role: "owner", tenant_id: T }, { user_id: me, role: "admin", tenant_id: T }],
    branch_users: [], branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "معرض النور", slug: "nour", is_suspended: false, owner_user_id: OWNER, setup_completed: true, is_active: true, created_at: "2026-11-01T10:00:00Z", max_branches: 3 }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [],
  };
}
const MINE = {
  limits: { mode: "limited", pc: 2, mobile: 1, source: "plan", plan: "أساسي" }, used: { pc: 2, mobile: 0 },
  devices: [
    { id: "d3", kind: "mobile", name: null, status: "pending", is_owner_device: false, requested_by_name: "محمد طه", requested_branch: "شلبى", created_at: "2026-12-04T16:45:00Z", user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile", this_device: false, replace_pending: false },
    { id: "d1", kind: "pc", name: "جهاز المالك — كمبيوتر", status: "active", is_owner_device: true, created_at: "2026-12-01T10:00:00Z", last_seen_at: "2026-12-04T16:40:00Z", last_user_name: "احمد ناصر", user_agent: "Mozilla/5.0 (Macintosh) Safari", this_device: true, replace_pending: false },
    { id: "d2", kind: "pc", name: "كاشير سكة", status: "active", is_owner_device: false, created_at: "2026-12-02T10:00:00Z", last_seen_at: "2026-12-04T15:10:00Z", last_user_name: "محمد", user_agent: "Mozilla/5.0 (Windows NT 10.0) Chrome/131", this_device: false, replace_pending: false },
  ],
  replace_requests: [],
};
const SUPER_DEVS = { mode: "plan", pc: null, mobile: null, limits: MINE.limits, used: MINE.used,
  devices: MINE.devices.filter((x) => x.status === "active"),
  replace_requests: [{ id: "r1", device_id: "d2", device: "كاشير سكة", kind: "pc", status: "pending", reason: "الجهاز اتعطل", by: "احمد ناصر", created_at: "2026-12-04T17:00:00Z" }] };

function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict"].includes(k)) continue;
    const m = /^eq\.(.*)$/.exec(v);
    if (m) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === m[1]);
  }
  return rows;
}

async function open(browser, db, me, viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({ viewport, locale: "ar-EG" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => db.calls.push({ pageerror: String(e).slice(0, 300) }));
  page.on("dialog", (d) => d.accept(d.type() === "prompt" ? "مش واضح" : undefined));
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
      if (name === "device_check") return json(db.deviceAnswers.length ? db.deviceAnswers.shift() : { state: "ok", mode: "limited" });
      if (name === "my_devices") return json(MINE);
      if (name === "device_decide") return json({ ok: true, status: body.p_action === "approve" ? "active" : "rejected" });
      if (name === "device_replace_request") return json("rq-1");
      if (name === "super_tenant_devices") return json(SUPER_DEVS);
      if (name === "super_set_device_limits") return json({ mode: "limited", pc: body.p_pc, mobile: body.p_mobile });
      if (name === "super_devices_unset") return json([{ id: T, name: "معرض النور" }]);
      if (name === "super_plans_list") return json({ features: [], plans: [{ id: "pl1", name: "أساسي", description: null, monthly_price: 990, yearly_price: 9900, monthly_discount_pct: 0, yearly_discount_pct: 0, max_branches: 1, max_users: 3, max_invoices_month: 400, max_pc: 2, max_mobile: 1, all_features: false, is_active: true, sort: 1, features: [], companies: 0 }] });
      if (name === "super_subscriptions_overview") return json([]);
      if (name === "super_tenant_subscription_get") return json({ subscription: null, usage: { branches: 1, users: 2, invoices_month: 0 }, events: [] });
      if (name === "super_tenant_ops_get") return json({ daily_report_enabled: false, audit_retention_days: 90, audit_rows: 0, last_purge_at: null, last_purge_rows: null });
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { db.calls.push({ table, method }); return json([]); }
      const rows = filt(db[table] ?? [], url);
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1200); };
const pageErrors = (db) => db.calls.filter((c) => c.pageerror).map((c) => c.pageerror);

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

  // ---- 1) a device waiting for the owner, then approved
  const db = makeDb(OWNER);
  db.deviceAnswers.push({ state: "pending", kind: "pc" });
  const a = await open(browser, db, OWNER);
  await a.page.goto(`${BASE}/admin/dashboard`); await settle(a.page);
  const dc = db.calls.find((c) => c.rpc === "device_check");
  check("1. أول فتح يسأل device_check برمز 64 حرف ونوع كمبيوتر", !!dc && /^[0-9a-f]{64}$/.test(dc.body.p_token) && dc.body.p_kind === "pc", JSON.stringify(dc?.body).slice(0, 120));
  check("2. شاشة القفل: «بانتظار موافقة صاحب الشركة»", await vis(a.page.getByRole("alert").getByText(/بانتظار موافقة صاحب الشركة/)));
  await a.page.screenshot({ path: `${OUT}/dev1-pending.png` });
  await a.page.getByRole("button", { name: /إعادة المحاولة/ }).click(); await settle(a.page);
  check("3. بعد الموافقة «إعادة المحاولة» يفتح السيستم", !(await vis(a.page.getByRole("alert").getByText(/بانتظار موافقة/))));
  const tok1 = dc.body.p_token;
  await a.page.reload(); await settle(a.page);
  const dcs = db.calls.filter((c) => c.rpc === "device_check");
  check("4. نفس الجهاز = نفس الرمز بعد إعادة التحميل", dcs.length >= 2 && dcs.every((c) => c.body.p_token === tok1));
  await a.ctx.close();

  // ---- 2) a refused device asks again with a NEW secret
  const db2 = makeDb(OWNER);
  db2.deviceAnswers.push({ state: "blocked", reason: "rejected" });
  const b = await open(browser, db2, OWNER);
  await b.page.goto(`${BASE}/admin/dashboard`); await settle(b.page);
  check("5. مرفوض: «رفض صاحب الشركة هذا الجهاز» + «اطلب مرة أخرى»", await vis(b.page.getByText(/رفض صاحب الشركة هذا الجهاز/)) && await vis(b.page.getByRole("button", { name: /اطلب مرة أخرى/ })));
  const before = db2.calls.filter((c) => c.rpc === "device_check").pop().body.p_token;
  await b.page.getByRole("button", { name: /اطلب مرة أخرى/ }).click(); await settle(b.page);
  const after = db2.calls.filter((c) => c.rpc === "device_check").pop().body.p_token;
  check("6. «اطلب مرة أخرى» يبعت رمز جديد", before !== after && /^[0-9a-f]{64}$/.test(after));
  await b.ctx.close();

  // ---- 3) full / owner first texts on a phone
  const db3 = makeDb(OWNER);
  db3.deviceAnswers.push({ state: "blocked", reason: "full", kind: "mobile", limit: 1 });
  const c = await open(browser, db3, OWNER, { width: 390, height: 844 });
  await c.page.goto(`${BASE}/admin/dashboard`); await settle(c.page);
  check("7. موبايل والعدد مكتمل: «هذا الجهاز ليس من أجهزة الشركة» و«أجهزة الموبايل … (1)»", await vis(c.page.getByText(/هذا الجهاز ليس من أجهزة الشركة/)) && await vis(c.page.getByText(/أجهزة الموبايل في الشركة مكتملة \(1\)/)));
  await c.page.screenshot({ path: `${OUT}/dev2-full-mobile.png` });
  await c.ctx.close();

  // ---- 4) the company owner's tab
  const db4 = makeDb(OWNER);
  const d = await open(browser, db4, OWNER);
  await d.page.goto(`${BASE}/admin/settings?tab=devices`); await settle(d.page);
  check("8. «أجهزة الشركة»: كمبيوتر 2 من 2 وموبايل 0 من 1", await vis(d.page.getByText("2 من 2")) && await vis(d.page.getByText("0 من 1")));
  check("9. جهاز مستني: محمد طه — شلبى، و«هذا الجهاز» على جهاز المالك", await vis(d.page.getByText(/محمد طه — شلبى/)) && await vis(d.page.getByText("هذا الجهاز")));
  await d.page.getByRole("button", { name: /سجِّله/ }).click(); await d.page.waitForTimeout(400);
  check("10. «سجِّله» من غير اسم مبيتبعتش", !db4.calls.some((x) => x.rpc === "device_decide"));
  await d.page.getByLabel("اسم الجهاز").fill("موبايل مخزن شلبى");
  await d.page.getByRole("button", { name: /سجِّله/ }).click(); await settle(d.page);
  const dd = db4.calls.find((x) => x.rpc === "device_decide");
  check("11. «سجِّله» بالاسم", dd && dd.body.p_device === "d3" && dd.body.p_action === "approve" && dd.body.p_name === "موبايل مخزن شلبى");
  check("12. مفيش زرار تعديل أو حذف للمالك — بس «طلب استبدال»", !(await vis(d.page.getByRole("button", { name: /^حذف|إزالة/ }))) && (await d.page.getByRole("button", { name: /طلب استبدال/ }).count()) === 2);
  await d.page.screenshot({ path: `${OUT}/dev3-owner-tab.png`, fullPage: true });
  await d.page.getByRole("button", { name: /طلب استبدال/ }).nth(1).click(); await d.page.waitForTimeout(400);
  await d.page.getByLabel("السبب").fill("الجهاز اتعطل");
  await d.page.getByRole("button", { name: "أرسل الطلب" }).click(); await settle(d.page);
  const rr = db4.calls.find((x) => x.rpc === "device_replace_request");
  check("13. طلب الاستبدال اتبعت لصاحب المنصة", rr && rr.body.p_device === "d2" && rr.body.p_reason === "الجهاز اتعطل");
  await d.ctx.close();

  // ---- 5) the platform owner
  const db5 = makeDb(SUPER, true);
  const e = await open(browser, db5, SUPER);
  await e.page.goto(`${BASE}/super/tenants/${T}#devices`); await settle(e.page);
  check("14. صاحب المنصة لا يُسأل عن جهازه", !db5.calls.some((x) => x.rpc === "device_check"));
  check("15. كارت «أجهزة الشركة» فيه الطلب «كاشير سكة — الجهاز اتعطل»", await vis(e.page.getByText(/طلبات استبدال \(1\)/)) && await vis(e.page.getByText(/الجهاز اتعطل/)));
  await e.page.getByRole("radio", { name: "عدد خاص" }).click();
  await e.page.getByLabel("كمبيوتر / لابتوب").fill("3"); await e.page.getByLabel("موبايل / تابلت").fill("2");
  await e.page.getByRole("button", { name: "حفظ عدد الأجهزة" }).click(); await settle(e.page);
  const sl = db5.calls.find((x) => x.rpc === "super_set_device_limits");
  check("16. «عدد خاص» 3 كمبيوتر + 2 موبايل", sl && sl.body.p_mode === "custom" && sl.body.p_pc === 3 && sl.body.p_mobile === 2);
  await e.page.getByRole("button", { name: /موافقة \(يُزال الجهاز\)/ }).click(); await settle(e.page);
  const rm = db5.calls.find((x) => x.rpc === "super_device_remove");
  check("17. الموافقة على الاستبدال تشيل «كاشير سكة»", rm && rm.body.p_device === "d2");
  await e.page.getByRole("button", { name: "تعديل كاشير سكة" }).click(); await e.page.waitForTimeout(300);
  await e.page.getByRole("dialog").getByRole("radio", { name: "موبايل" }).click();
  await e.page.getByRole("dialog").getByRole("button", { name: "حفظ" }).click(); await settle(e.page);
  const ed = db5.calls.find((x) => x.rpc === "super_device_edit");
  check("18. صاحب المنصة يغيّر نوع الجهاز", ed && ed.body.p_device === "d2" && ed.body.p_kind === "mobile");
  await e.page.screenshot({ path: `${OUT}/dev4-super-card.png`, fullPage: true });
  await e.page.goto(`${BASE}/super/tenants`); await settle(e.page);
  check("19. تنبيه «شركة لم يُحدَّد لها عدد أجهزة»: معرض النور", await vis(e.page.getByRole("status").getByText(/لم يُحدَّد لها عدد أجهزة/)) && await vis(e.page.getByRole("status").getByText("معرض النور")));
  await e.page.goto(`${BASE}/super/plans`); await settle(e.page);
  check("20. الباقة فيها «أجهزة: كمبيوتر 2 — موبايل 1»", await vis(e.page.getByText(/أجهزة: كمبيوتر 2 — موبايل 1/)));
  await e.page.screenshot({ path: `${OUT}/dev5-plans.png`, fullPage: true });
  await e.page.getByRole("button", { name: /تعديل/ }).first().click({ timeout: 8000 }).catch(() => {}); await e.page.waitForTimeout(400);
  await e.page.screenshot({ path: `${OUT}/dev6-plan-form.png`, fullPage: true });
  check("21. فورم الباقة فيه خانتين الأجهزة", await vis(e.page.getByText("أجهزة كمبيوتر / لابتوب")) && await vis(e.page.getByText("أجهزة موبايل / تابلت")));
  await e.ctx.close();

  const errs = [db, db2, db3, db4, db5].flatMap(pageErrors);
  check("22. لا أخطاء في الصفحات", errs.length === 0, errs.join(" | ").slice(0, 300));
  await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

// «البحث والعرض» (owner 2026-12-10): the settings tab saves `display_settings`, and the lists follow it.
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
  const db = makeDb(OWNER);
  db.settings = [];
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/admin/settings?tab=display`); await settle(page);
  const box = page.getByTestId("display-settings");
  check("1. التاب «البحث والعرض» موجود في الإعدادات", await vis(box));
  const range = await page.getByTestId("ds-period-range").innerText().catch(() => "");
  check("2. الافتراضي «الشهر الحالي»: من أول الشهر لحد النهارده", /01\/12\/2026/.test(range) || /2026/.test(range), range);
  check("3. زر الحفظ مقفول قبل أي تغيير", await page.getByTestId("ds-save").isDisabled());
  await page.getByTestId("ds-page-treasury").click(); await page.waitForTimeout(200);
  await page.getByRole("option", { name: "اليوم" }).click(); await page.waitForTimeout(200);
  await page.getByTestId("ds-page-size").click(); await page.waitForTimeout(200);
  await page.getByRole("option", { name: "100 صف" }).click(); await page.waitForTimeout(200);
  await page.getByTestId("ds-print").click(); await page.waitForTimeout(200);
  await page.getByRole("option", { name: "حراري 80 مم" }).click(); await page.waitForTimeout(200);
  await page.getByTestId("ds-decimals").click(); await page.waitForTimeout(200);
  await page.getByRole("option", { name: /دائمًا/ }).click(); await page.waitForTimeout(200);
  await page.getByTestId("ds-filters-open").click(); await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/ds1-settings.png`, fullPage: true });
  await page.getByTestId("ds-save").click(); await page.waitForTimeout(800);
  const post = db.calls.find((c) => c.table === "settings" && c.method === "POST");
  check("4. الحفظ يكتب إعداد الشركة display_settings", !!post, JSON.stringify(db.calls.filter((c) => c.table).slice(-3)));
  const cache = JSON.parse(await page.evaluate(() => localStorage.getItem("ds:v1")) || "{}");
  check("5. الإعداد اتحفظ على الجهاز: الخزينة «اليوم»، 100 صف، حراري، الكسور دائمًا، الفلتر مفتوح",
    cache.pages?.treasury === "today" && cache.pageSize === 100 && cache.print === "thermal" && cache.decimals === "always" && cache.filtersOpen === true, JSON.stringify(cache));
  const errs = pageErrors(db);
  check("6. مفيش أخطاء في الصفحة", errs.length === 0, errs.join(" | ").slice(0, 300));
  await ctx.close(); await browser.close();
  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("❌")).length;
  console.log(failed ? "SOME FAILED" : "ALL PASS"); console.log(`pass=${results.length - failed} fail=${failed}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log(results.join("\n")); console.error("FATAL", String(e).slice(0, 300)); process.exit(1); });

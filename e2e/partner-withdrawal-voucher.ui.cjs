// Owner 2026-12-03 (0319): «سحب شركاء» on a payment voucher — party type locked to «شريك», the partners listed
// (voucher_partner_options), a note that it becomes his advance; the save sends party_type partner + his id.
// A cashier with an open shift does it too. Database faked in the browser.
// Run: build + vite preview :4173, then node e2e/partner-withdrawal-voucher.ui.cjs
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
      if (name === "get_branch_wallet_balances") return json([{ cash_balance: 100000, vodafone_balance: 0, instapay_balance: 0, bank_balance: 0, other_balance: 0, total_balance: 100000 }]);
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

const PW = { id: "pw", name: "سحب شركاء", type: "payment", is_active: true, is_system: true, parent_id: null, system_key: "partner_withdrawal", gl_account_code: "3200", tenant_id: T };
const MISC = { id: "misc", name: "نثريات", type: "payment", is_active: true, is_system: false, parent_id: null, system_key: null, gl_account_code: "5900", tenant_id: T };
const PARTNERS = [{ id: "p-moh", name: "م/محمد ناصر" }, { id: "p-nasser", name: "الحاج ناصر ايوب" }];

async function run(browser, me, label) {
  const db = makeDb(); db.voucher_categories = [PW, MISC];
  // a cashier the owner gave «الخزينة» + «سند صرف» (any employee with payment vouchers may do «سحب شركاء»)
  db.user_permissions.push({ user_id: CASH, tenant_id: T, permission_key: "treasury.view", allowed: true, branch_id: null },
    { user_id: CASH, tenant_id: T, permission_key: "payment_vouchers.create", allowed: true, branch_id: null }); db.vouchers = []; db.treasury = [];
  db.rpc = { voucher_partner_options: PARTNERS, create_manual_voucher: "new-v" };
  const { ctx, page } = await open(browser, db, me);
  page.on("pageerror", (e) => db.calls.push({ pageerror: String(e) }));
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  await page.getByText("سند صرف جديد").first().waitFor({ timeout: 15000 }).catch(() => {}); await page.getByText("سند صرف جديد").first().click({ timeout: 8000 }); await page.waitForTimeout(800);
  // type list on another category: no «شريك»
  await page.getByText("اختر التصنيف المناسب").click(); await page.getByRole("option", { name: "نثريات" }).click(); await page.waitForTimeout(300);
  await page.getByTestId("party-type").click();
  const partnerOnMisc = await vis(page.getByRole("option", { name: "شريك" }));
  check(`${label}: «شريك» مش موجود في نوع الجهة على «نثريات»`, !partnerOnMisc);
  await page.keyboard.press("Escape"); await page.waitForTimeout(200);
  // «سحب شركاء»
  await page.getByRole("combobox").filter({ hasText: "نثريات" }).first().click();
  await page.getByRole("option", { name: "سحب شركاء" }).click(); await page.waitForTimeout(600);
  const typeTxt = (await page.getByTestId("party-type").textContent()) || "";
  const locked = await page.getByTestId("party-type").isDisabled();
  check(`${label}: نوع الجهة اتقفل على «شريك»`, typeTxt.includes("شريك") && locked, `«${typeTxt}» disabled=${locked}`);
  check(`${label}: ملحوظة إنها سلفة على الشريك`, await vis(page.getByTestId("partner-advance-note")));
  await page.getByTestId("party-pick").click(); await page.waitForTimeout(300);
  check(`${label}: قايمة الشركاء ظاهرة`, await vis(page.getByTestId("party-opt-p-moh")) && await vis(page.getByTestId("party-opt-p-nasser")));
  await page.getByTestId("party-opt-p-moh").click(); await page.waitForTimeout(200);
  await page.locator('input[type="number"]').first().fill("5000");
  await page.getByRole("button", { name: "حفظ السند" }).click(); await page.waitForTimeout(1500);
  const sv = db.calls.find((c) => c.rpc === "create_manual_voucher");
  check(`${label}: الحفظ بعت الشريك`, !!sv && sv.body.p_party_type === "partner" && sv.body.p_party_id === "p-moh" && sv.body.p_category_id === "pw" && Number(sv.body.p_amount) === 5000,
    JSON.stringify(sv?.body ?? null));
  const errs = db.calls.filter((c) => c.pageerror);
  check(`${label}: لا أخطاء في الصفحة`, errs.length === 0, errs.map((e) => e.pageerror).join(" | "));
  await page.screenshot({ path: `${OUT}/pw-${label}.png`, fullPage: false });
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  await run(browser, OWNER, "المالك");
  await run(browser, CASH, "الكاشير");
  // «تعديل السند» of a «سحب شركاء» voucher opens with its partner
  const db = makeDb(); db.voucher_categories = [PW, MISC]; db.rpc = { voucher_partner_options: PARTNERS };
  db.vouchers = [{ id: "v1", tenant_id: T, branch_id: B1, type: "payment", voucher_number: "PV-9600", amount: 5000, category_id: "pw", party_type: "partner",
    party_id: "p-moh", party_name: "م/محمد ناصر", status: "active", voucher_date: new Date().toISOString().slice(0, 10), payment_method: "cash", source: "manual",
    treasury_id: "t1", fee_amount: 0, description: null, recipient_name: "احمد ناصر", created_at: new Date().toISOString() }];
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/vouchers/v1`); await settle(page);
  await page.getByRole("button", { name: /تعديل السند/ }).click(); await page.waitForTimeout(1500);
  const pick = (await page.getByTestId("party-pick").textContent().catch(() => "")) || "";
  check("تعديل سند سحب شركاء جايب الشريك", pick.includes("م/محمد ناصر"), `«${pick.trim()}»`);
  await ctx.close();
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

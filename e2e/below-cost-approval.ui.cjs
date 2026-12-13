// «البيع بأقل من سعر الشراء — ينتظر موافقتك» (migration 0315, owner «نفذ» 2026-12-03): the permissions screen shows three
// choices instead of a switch; the owner's «مركز الموافقات» lists the request and approves it through ONE server call.
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/below-cost-approval.ui.cjs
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

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  let db = makeDb();
  let { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/admin/settings?tab=user-permissions`); await settle(page);
  await page.getByRole("button", { name: /mohayassr07/ }).click(); await page.waitForTimeout(800);
  await page.getByRole("tab", { name: /تعديل بموافقة المالك/ }).first().click(); await page.waitForTimeout(400);
  const group = page.getByRole("radiogroup", { name: /البيع بأقل من سعر الشراء/ });
  check("ثلاث اختيارات بدل المفتاح", (await group.getByRole("radio").count()) === 3);
  check("المختار الآن «غير مسموح»", (await group.getByRole("radio", { name: /غير مسموح/ }).getAttribute("aria-checked")) === "true");
  await group.getByRole("radio", { name: /ينتظر موافقتك/ }).click(); await page.waitForTimeout(300);
  check("اخترت «ينتظر موافقتك»", (await group.getByRole("radio", { name: /ينتظر موافقتك/ }).getAttribute("aria-checked")) === "true"
    && (await group.getByRole("radio", { name: /غير مسموح/ }).getAttribute("aria-checked")) === "false");
  await group.scrollIntoViewIfNeeded(); await shot(page, "bc1-choices");
  await page.getByRole("button", { name: "حفظ", exact: true }).click(); await page.waitForTimeout(800);
  const save = db.calls.filter((c) => c.rpc === "save_user_permissions").pop();
  check("الحفظ: «يطلب موافقة» مفتوح و«يبيع مباشرة» مقفول", !!save && save.body.p_rows.some((r) => r.key === "sell_below_cost.request" && r.allowed === true)
    && !save.body.p_rows.some((r) => r.key === "sell_below_cost.create" && r.allowed === true), save ? JSON.stringify(save.body.p_rows) : "مفيش");
  await ctx.close();

  // «حوالة بين حسابين»: two switches (owner «نفذ» 2026-12-13) — محمد طه's case: «يعمل» open for every branch, «يوافق» closed
  db = makeDb();
  db.user_permissions = [{ user_id: CASH, tenant_id: T, permission_key: "contact_transfer.create", allowed: true, branch_id: null }];
  ({ ctx, page } = await open(browser, db, OWNER));
  await page.goto(`${BASE}/admin/settings?tab=user-permissions`); await settle(page);
  await page.getByRole("button", { name: /mohayassr07/ }).click(); await page.waitForTimeout(800);
  await page.getByRole("tab", { name: /تعديل بموافقة المالك/ }).first().click(); await page.waitForTimeout(400);
  const ctRow = page.getByTestId("owner-row-contact_transfer");
  const mk = ctRow.getByRole("switch", { name: /يعمل حوالة/ }), ap = ctRow.getByRole("switch", { name: /يوافق على طلب فرع آخر/ });
  check("حوالة بين حسابين: مفتاحين «يعمل حوالة» و«يوافق على طلب فرع آخر»", (await mk.count()) === 1 && (await ap.count()) === 1);
  check("حالته: «يعمل حوالة» مفتوح و«يوافق» مقفول", (await mk.getAttribute("aria-checked")) === "true" && (await ap.getAttribute("aria-checked")) === "false");
  await ap.click(); await page.waitForTimeout(300);
  await ctRow.scrollIntoViewIfNeeded(); await shot(page, "ct-perm-two-switches");
  await page.getByRole("button", { name: "حفظ", exact: true }).click(); await page.waitForTimeout(800);
  const sv = db.calls.filter((c) => c.rpc === "save_user_permissions").pop();
  check("الحفظ: «يوافق» اتفتح و«يعمل» فضل مفتوح", !!sv && sv.body.p_rows.some((r) => r.key === "contact_transfer.update" && r.allowed === true)
    && sv.body.p_rows.some((r) => r.key === "contact_transfer.create" && r.allowed === true), sv ? JSON.stringify(sv.body.p_rows) : "مفيش");
  await ctx.close();

  db = makeDb();
  db.below_cost_requests = [{ id: "bc1", tenant_id: T, branch_id: B1, request_number: "BC00001", cashier_id: CASH, status: "pending", note: "زبون دايم",
    items: [{ product_id: "p1", product_name: "غسالة تجربة", quantity: 1, unit: 90, cost: 100 }], total_loss: 10, created_at: new Date().toISOString(), decided_at: null, decision_note: null }];
  ({ ctx, page } = await open(browser, db, OWNER));
  await page.goto(`${BASE}/admin/approvals-hub?tab=below_cost`); await settle(page);
  // «صندوق الوارد» (2026-12-04) replaced the hub: the old address opens the inbox on the same kind
  check("الرابط القديم يفتح «صندوق الوارد» على «البيع بأقل من التكلفة»", page.url().endsWith("/admin/inbox?cat=below_cost") && await vis(page.getByTestId("inbox-body-below_cost")), page.url());
  check("الطلب BC00001 ظاهر بالصنف والخسارة واسم الموظف", await vis(page.getByText("BC00001")) && await vis(page.getByText(/غسالة تجربة/)) && await vis(page.getByText(/mohayassr07/)));
  await shot(page, "bc2-hub");
  await page.getByRole("button", { name: /^موافقة$/ }).click(); await page.waitForTimeout(400);
  check("لا شيء يُحفظ قبل التأكيد", !db.calls.some((c) => c.rpc === "decide_below_cost_request"));
  await page.getByRole("dialog").getByRole("button", { name: "تأكيد الموافقة" }).click(); await page.waitForTimeout(600);
  const d = db.calls.filter((c) => c.rpc === "decide_below_cost_request");
  check("تأكيد الموافقة = طلب واحد للسيرفر بالموافقة", d.length === 1 && d[0].body.p_id === "bc1" && d[0].body.p_approve === true, JSON.stringify(d));
  const errs = db.calls.filter((c) => c.pageerror);
  check("لا أخطاء في الصفحات", errs.length === 0, errs.map((e) => e.pageerror).join(" | "));
  await ctx.close();
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

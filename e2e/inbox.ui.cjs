// Owner 2026-12-04 «صندوق الوارد»: ONE page replaces «طلبات الموافقة»/«طلبات الخصم»/«طلبات إلغاء الدفعات»/«طلباتي للموافقة».
// «الوارد» shows only the kinds in the person's remit, grouped; «الصادر» what he sent that waits; old addresses redirect.
// Owner sees every kind (with the pending voucher edit requests); a warehouse man only «استلام بضاعة» for his branch,
// with a link that opens the receive window; a cashier has nothing to decide but sees his pending send in «الصادر».
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/inbox.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a", CASH = "a3174891-0000-0000-0000-000000000001", MGR = "a3174891-0000-0000-0000-000000000002";
const WH = "a3174891-0000-0000-0000-000000000003";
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
    if (["select", "order", "limit", "offset", "on_conflict", "or", "and"].includes(k)) continue;
    let m;
    if ((m = /^eq\.(.*)$/.exec(v))) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === m[1]);
    else if ((m = /^neq\.(.*)$/.exec(v))) rows = rows.filter((r) => String(r[k]) !== m[1]);
    else if ((m = /^in\.\((.*)\)$/.exec(v))) { const set = m[1].split(",").map((x) => x.replace(/^"|"$/g, "")); rows = rows.filter((r) => r[k] === undefined || set.includes(String(r[k]))); }
    else if (v === "is.null") rows = rows.filter((r) => r[k] == null);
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
      if (table === "stock_transfers") rows = rows.map((r) => ({ ...r, products: db.products.find((p) => p.id === r.product_id) }));
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}`, "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" }, body: JSON.stringify(rows) });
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1000); };
const now = new Date().toISOString();

function seed() {
  const db = makeDb();
  db.profiles.push({ id: WH, name: "أمين المخزن", username: "wh", tenant_id: T, is_active: true });
  db.user_roles.push({ user_id: WH, role: "warehouse", tenant_id: T });
  db.branch_users.push({ user_id: WH, branch_id: B1, access_level: "manage", tenant_id: T });
  db.user_permissions.push(
    { user_id: WH, tenant_id: T, permission_key: "transfers.view", allowed: true, branch_id: null },
    { user_id: WH, tenant_id: T, permission_key: "transfers.update", allowed: true, branch_id: null });
  db.approval_requests = [1, 2].map((i) => ({ id: `ar${i}`, tenant_id: T, branch_id: B1, entity_type: "voucher", entity_id: `v${i}`, entity_label: `PV-900${i}`,
    action: "edit", status: "pending", requested_by: CASH, requester_name: "mohayassr07", reason: "تصحيح المبلغ", changes: {}, created_at: now }));
  db.discount_approval_requests = []; db.advance_requests = []; db.below_cost_requests = []; db.cashier_shifts = []; db.treasury_transfers = [];
  // a send from B2 waiting at B1
  db.stock_transfers = [{ id: "st1", group_id: "g1", tenant_id: T, from_branch_id: B2, to_branch_id: B1, product_id: "p1", quantity: 2, status: "pending",
    transferred_by: MGR, created_at: now, transfer_date: now.slice(0, 10) },
    // and one the cashier sent from B1 to B2 (his «الصادر» in B1)
    { id: "st2", group_id: "g2", tenant_id: T, from_branch_id: B1, to_branch_id: B2, product_id: "p1", quantity: 1, status: "pending",
    transferred_by: CASH, created_at: now, transfer_date: now.slice(0, 10) }];
  return db;
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

  // 1) the owner: every kind, the voucher edit requests in «تعديل وإلغاء المستندات», a red badge in the sidebar
  { const db = seed(); const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/admin/inbox`); await settle(page);
    const cats = await page.locator('[data-testid^="inbox-cat-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid").replace("inbox-cat-", "")));
    check("المالك: كل الأنواع ظاهرة", ["docs", "below_cost", "discounts", "voids", "advances", "stock_in", "money_in", "shift_diffs"].every((k) => cats.includes(k)), cats.join(","));
    check("المالك: يفتح على تعديل المستندات (فيه طلبات)", await vis(page.getByTestId("inbox-body-docs")));
    check("المالك: طلبات تعديل السندات ظاهرة", await vis(page.getByText("PV-9001")) && await vis(page.getByText("PV-9002")));
    const total = (await page.getByTestId("inbox-total").textContent().catch(() => "")) || "";
    check("المالك: عداد الوارد = 4 (2 مستندات + 2 نقلة بضاعة)", total.trim() === "4", `«${total}»`);
    const side = page.locator("a", { hasText: "صندوق الوارد" }).first();
    const sideTxt = ((await side.textContent().catch(() => "")) || "").replace(/\s+/g, " ");
    check("المالك: البادج الأحمر في القائمة الجانبية", /4/.test(sideTxt), `«${sideTxt}»`);
    check("المالك: «طلبات الموافقة» القديمة اختفت من القائمة", !(await vis(page.locator("aside a, nav a", { hasText: "طلبات الموافقة" }))));
    await page.getByTestId("inbox-cat-stock_in").click(); await page.waitForTimeout(800);
    const link = await page.locator('[data-testid="inbox-body-stock_in"] a', { hasText: "استلام / رفض" }).first().getAttribute("href").catch(() => null);
    check("المالك: استلام البضاعة بيفتح نافذة الاستلام في الفرع", link === `/branch/${B1}/transfers?receive=g1`, String(link));
    await page.screenshot({ path: `${OUT}/inbox-owner.png` });
    // old addresses land on the same kind
    await page.goto(`${BASE}/admin/approvals-hub?tab=discounts`); await settle(page);
    check("الرابط القديم approvals-hub?tab=discounts → الخصم", page.url().endsWith("/admin/inbox?cat=discounts") && await vis(page.getByTestId("inbox-body-discounts")), page.url());
    await page.goto(`${BASE}/admin/approval-requests`); await settle(page);
    check("الرابط القديم approval-requests → المستندات", page.url().endsWith("/admin/inbox?cat=docs"), page.url());
    const errs = db.calls.filter((c) => c.pageerror);
    check("المالك: لا أخطاء في الصفحة", !errs.length, errs.map((e) => e.pageerror).join(" | "));
    await ctx.close(); }

  // 2) the warehouse man: only «استلام بضاعة», for his branch
  { const db = seed(); const { ctx, page } = await open(browser, db, WH);
    await page.goto(`${BASE}/branch/${B1}/inbox`); await settle(page);
    const cats = await page.locator('[data-testid^="inbox-cat-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid").replace("inbox-cat-", "")));
    // he also sends goods (warehouse default) → he answers «طلبات من الفروع» too (0321)
    check("أمين المخزن: يشوف استلام البضاعة وطلبات الفروع بس", cats.join(",") === "branch_requests,stock_in", cats.join(","));
    check("أمين المخزن: النقلة ظاهرة", await vis(page.getByText(/نقلة من .* إلى/)));
    check("أمين المخزن: مش شايف طلبات تعديل السندات", !(await vis(page.getByText("PV-9001"))));
    await page.locator('[data-testid="inbox-body-stock_in"] a', { hasText: "استلام / رفض" }).first().click(); await settle(page);
    check("أمين المخزن: زر الاستلام بيفتح نافذة الاستلام", /\/branch\/.*\/transfers/.test(page.url()) && await vis(page.getByRole("dialog")), page.url());
    await page.screenshot({ path: `${OUT}/inbox-warehouse.png` });
    const errs = db.calls.filter((c) => c.pageerror);
    check("أمين المخزن: لا أخطاء في الصفحة", !errs.length, errs.map((e) => e.pageerror).join(" | "));
    await ctx.close(); }

  // 3) the cashier: nothing to decide; «الصادر» has his send waiting; the old «طلباتي» address opens «الصادر»
  { const db = seed(); const { ctx, page } = await open(browser, db, CASH);
    await page.goto(`${BASE}/branch/${B1}/approval-requests`); await settle(page);
    check("الكاشير: الرابط القديم «طلباتي» → الصادر", /\/branch\/.*\/inbox\?box=out$/.test(page.url()), page.url());
    check("الكاشير: الصادر فيه طلبات التعديل اللي بعتها", await vis(page.getByText(/PV-9001/)));
    check("الكاشير: الصادر فيه نقل البضاعة اللي بعته", await vis(page.getByText("نقل بضاعة")));
    check("الكاشير: حالتها «بانتظار الرد»", await vis(page.getByText("بانتظار الرد")));
    await page.screenshot({ path: `${OUT}/inbox-cashier-out.png` });
    await page.getByRole("tab", { name: /الوارد/ }).click(); await page.waitForTimeout(600);
    const cats = await page.locator('[data-testid^="inbox-cat-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid").replace("inbox-cat-", "")));
    check("الكاشير: الوارد فاضي (مالوش قرار)", await vis(page.getByTestId("inbox-nothing")), cats.join(","));
    const errs = db.calls.filter((c) => c.pageerror);
    check("الكاشير: لا أخطاء في الصفحة", !errs.length, errs.map((e) => e.pageerror).join(" | "));
    await ctx.close(); }

  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

// Owner 2026-12-04 (0321) «طلب من فرع»: a branch manager asks another branch for goods (sees its quantities) or money;
// the asked branch's warehouse man sees it in «صندوق الوارد ← طلبات من الفروع», rejects with a reason or «إرسال» opens the
// normal send window filled with the request (capped at his stock, branch locked) and the send is linked back; the asker
// sees it in «الصادر» and may take it back. Database faked in the browser.
// Run: build + vite preview :4173, then node e2e/branch-requests.ui.cjs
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
const errsOf = (db) => db.calls.filter((c) => c.pageerror).map((e) => e.pageerror);

function seed() {
  const db = makeDb();
  db.profiles.push({ id: WH, name: "أمين مخزن عبدالمنعم", username: "wh", tenant_id: T, is_active: true });
  db.user_roles.push({ user_id: WH, role: "warehouse", tenant_id: T });
  db.branch_users.push({ user_id: WH, branch_id: B2, access_level: "manage", tenant_id: T });
  db.products.push({ id: "p2", name: "شاشة 32 تجربة", sku: "SKU-2", branch_id: B2, tenant_id: T, quantity: 2, low_stock_alert: 1, cost_price: 3000, selling_price: 3500, market_price: 3600, created_at: "2026-10-01T10:00:00Z" });
  db.approval_requests = []; db.discount_approval_requests = []; db.advance_requests = []; db.below_cost_requests = [];
  db.cashier_shifts = []; db.treasury_transfers = []; db.stock_transfers = []; db.treasury = []; db.vouchers = [];
  db.branch_requests = [];
  db.rpc = {
    branch_request_source_products: () => [{ id: "p2", name: "شاشة 32 تجربة", sku: "SKU-2", quantity: 2 }],
    create_branch_request: { id: "r-new", number: "BR00009" },
    transfer_stock_multi_atomic: "g-new",
    fulfill_branch_request: { id: "r1", status: "partial" },
    reject_branch_request: { id: "r1", status: "rejected" },
    cancel_branch_request: { id: "r1", status: "cancelled" },
  };
  return db;
}
const REQ = (o = {}) => ({ id: "r1", tenant_id: T, request_number: "BR00001", kind: "goods", from_branch_id: B2, to_branch_id: B1, requested_by: MGR,
  items: [{ product_id: "p2", product_name: "شاشة 32 تجربة", sku: "SKU-2", quantity: 3 }], amount: null, reason: "زبون حاجز", status: "pending", created_at: now, ...o });

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

  // 1) the branch manager of B1 asks B2 for goods, then for money
  { const db = seed(); const { ctx, page } = await open(browser, db, MGR);
    await page.goto(`${BASE}/branch/${B1}/inbox`); await settle(page);
    check("المدير: زر «طلب بضاعة من فرع» ظاهر", await vis(page.getByTestId("br-open-goods")));
    check("المدير: زر «طلب أموال من فرع» ظاهر", await vis(page.getByTestId("br-open-money")));
    await page.getByTestId("br-open-goods").click(); await page.waitForTimeout(500);
    const opts = await page.getByTestId("br-from").locator("option").allTextContents();
    check("المدير: الفروع المتاحة من غير فرعه", opts.includes("معرض عبدالمنعم الغربى") && !opts.includes("معرض سكة تلة"), opts.join("|"));
    await page.getByTestId("br-from").selectOption(B2); await page.waitForTimeout(800);
    check("المدير: شايف كمية الفرع التاني", await vis(page.getByTestId("br-hit-p2").getByText("المتاح 2")));
    await page.getByTestId("br-hit-p2").click();
    await page.getByTestId("br-qty").fill("3");
    await page.getByTestId("br-reason").fill("زبون حاجز");
    await page.getByTestId("br-submit").click(); await page.waitForTimeout(1200);
    const c = db.calls.find((x) => x.rpc === "create_branch_request");
    check("المدير: الطلب اتبعت بالفرعين والصنف والكمية", !!c && c.body.p_kind === "goods" && c.body.p_from === B2 && c.body.p_to === B1
      && c.body.p_items?.[0]?.product_id === "p2" && c.body.p_items?.[0]?.quantity === 3 && c.body.p_reason === "زبون حاجز", JSON.stringify(c?.body ?? null));
    await page.getByTestId("br-open-money").click(); await page.waitForTimeout(500);
    await page.getByTestId("br-from").selectOption(B2);
    await page.getByTestId("br-amount").fill("20000");
    await page.getByTestId("br-submit").click(); await page.waitForTimeout(1200);
    const m = db.calls.filter((x) => x.rpc === "create_branch_request")[1];
    check("المدير: طلب الأموال اتبعت بالمبلغ", !!m && m.body.p_kind === "money" && Number(m.body.p_amount) === 20000 && m.body.p_items === null, JSON.stringify(m?.body ?? null));
    check("المدير: لا أخطاء", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close(); }

  // 2) the cashier cannot ask (no switch)
  { const db = seed(); const { ctx, page } = await open(browser, db, CASH);
    await page.goto(`${BASE}/branch/${B1}/inbox`); await settle(page);
    check("الكاشير: مفيش زر طلب من فرع", !(await vis(page.getByTestId("br-open-goods"))) && !(await vis(page.getByTestId("br-open-money"))));
    await ctx.close(); }

  // 3) the warehouse man of B2: sees it, rejects with a reason
  { const db = seed(); db.branch_requests = [REQ()]; const { ctx, page } = await open(browser, db, WH);
    await page.goto(`${BASE}/branch/${B2}/inbox?cat=branch_requests`); await settle(page);
    check("أمين المخزن: نوع «طلبات من الفروع» ظاهر", await vis(page.getByTestId("inbox-cat-branch_requests")));
    check("أمين المخزن: الطلب ظاهر بالصنف والسبب", await vis(page.getByText("BR00001", { exact: false })) && await vis(page.getByText("شاشة 32 تجربة × 3")) && await vis(page.getByText(/زبون حاجز/)));
    const href = await page.getByTestId("br-send").first().getAttribute("href");
    check("أمين المخزن: «إرسال» بيفتح نافذة الإرسال على الطلب", href === `/branch/${B2}/transfers?fulfill=r1`, String(href));
    await page.getByTestId("br-reject").first().click(); await page.waitForTimeout(300);
    await page.getByTestId("br-reject-confirm").click(); await page.waitForTimeout(400);
    check("أمين المخزن: الرفض من غير سبب ممنوع", !db.calls.some((x) => x.rpc === "reject_branch_request"));
    await page.getByTestId("br-reject-note").fill("مش عندنا غير 2");
    await page.getByTestId("br-reject-confirm").click(); await page.waitForTimeout(1000);
    const r = db.calls.find((x) => x.rpc === "reject_branch_request");
    check("أمين المخزن: الرفض اتبعت بالسبب", !!r && r.body.p_id === "r1" && r.body.p_note === "مش عندنا غير 2", JSON.stringify(r?.body ?? null));
    await page.screenshot({ path: `${OUT}/br-warehouse-inbox.png` });
    check("أمين المخزن: لا أخطاء", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close(); }

  // 4) the warehouse man sends from the request: window filled, capped at his stock, branch locked, then linked
  { const db = seed(); db.branch_requests = [REQ()]; const { ctx, page } = await open(browser, db, WH);
    await page.goto(`${BASE}/branch/${B2}/transfers?fulfill=r1`); await settle(page);
    check("الإرسال: النافذة اتفتحت على الطلب", await vis(page.getByTestId("fulfill-banner")));
    const sel = page.getByRole("dialog").locator("select").first();
    check("الإرسال: الفرع المستلم = الفرع الطالب ومقفول", (await sel.inputValue()) === B1 && await sel.isDisabled());
    const qty = await page.getByRole("dialog").getByPlaceholder("الكمية").first().inputValue();
    check("الإرسال: الكمية = المتاح (2 من 3)", qty === "2", qty);
    await page.screenshot({ path: `${OUT}/br-fulfill.png` });
    await page.getByRole("dialog").getByRole("button", { name: "إرسال الطلب" }).click(); await page.waitForTimeout(1500);
    const t = db.calls.find((x) => x.rpc === "transfer_stock_multi_atomic");
    const f = db.calls.find((x) => x.rpc === "fulfill_branch_request");
    check("الإرسال: نقلة عادية من الفرع للفرع الطالب", !!t && t.body.p_from_branch === B2 && t.body.p_to_branch === B1 && t.body.p_items?.[0]?.quantity === 2, JSON.stringify(t?.body ?? null));
    check("الإرسال: اتربطت بالطلب", !!f && f.body.p_id === "r1" && f.body.p_stock_group === "g-new", JSON.stringify(f?.body ?? null));
    check("الإرسال: لا أخطاء", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close(); }

  // 5) money: «إرسال» opens «تحويل لفرع» with the amount, branch locked
  { const db = seed(); db.branch_requests = [REQ({ id: "r2", request_number: "BR00002", kind: "money", items: null, amount: 20000 })];
    const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/branch/${B2}/treasury?tab=transfers&fulfill=r2`); await settle(page);
    check("أموال: نافذة التحويل اتفتحت على الطلب", await vis(page.getByTestId("fulfill-banner")));
    const dlg = page.getByRole("dialog");
    const amt = await dlg.locator('input[type="number"]').first().inputValue().catch(() => "");
    const sel = dlg.locator("select").first();
    check("أموال: المبلغ والفرع جاهزين", amt === "20000" && (await sel.inputValue()) === B1 && await sel.isDisabled(), `amount=${amt}`);
    await page.screenshot({ path: `${OUT}/br-money-fulfill.png` });
    check("أموال: لا أخطاء", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close(); }

  // 6) the asker's «الصادر»: waiting with «إلغاء الطلب»
  { const db = seed(); db.branch_requests = [REQ()]; const { ctx, page } = await open(browser, db, MGR);
    await page.goto(`${BASE}/branch/${B1}/inbox?box=out`); await settle(page);
    check("الصادر: الطلب ظاهر «بانتظار الرد»", await vis(page.getByText("طلب بضاعة من فرع")) && await vis(page.getByText(/BR00001 من معرض عبدالمنعم الغربى/)));
    await page.getByTestId("br-cancel").first().click(); await page.waitForTimeout(1000);
    const c = db.calls.find((x) => x.rpc === "cancel_branch_request");
    check("الصادر: إلغاء الطلب", !!c && c.body.p_id === "r1");
    check("الصادر: لا أخطاء", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close(); }

  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

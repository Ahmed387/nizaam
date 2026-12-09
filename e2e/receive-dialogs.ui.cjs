// Run: build + vite preview :4173, then node e2e/receive-dialogs.ui.cjs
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


// Owner 2026-12-09: receive windows (money + goods) are one FormShell with «تأكيد الاستلام» and «رفض» side by side,
// reject reason with the common-reason chips; «الأسباب الشائعة» settings are owner-only. Database faked in the browser.
function seed() {
  const db = makeDb();
  db.approval_requests = []; db.discount_approval_requests = []; db.advance_requests = []; db.below_cost_requests = [];
  db.cashier_shifts = []; db.treasury = []; db.vouchers = []; db.branch_requests = [];
  db.common_reasons = [{ tenant_id: T, kind: "reject", reasons: ["البضاعة تالفة", "المبلغ ناقص"] }];
  db.treasury_transfers = [{ id: "t1", tenant_id: T, transfer_number: "TR00001", from_branch_id: B2, to_branch_id: B1, amount: 5000, fee: 0, status: "pending",
    payment_method: "cash", reason: "تغذية الخزينة", created_at: now, transfer_date: now, transferred_by: "مدير", from_branch: { name: "معرض عبدالمنعم الغربى" }, to_branch: { name: "معرض سكة تلة" } }];
  db.products.push({ id: "p2", name: "شاشة 32 تجربة", sku: "SKU-2", branch_id: B2, tenant_id: T, quantity: 2, low_stock_alert: 1, cost_price: 3000, selling_price: 3500, market_price: 3600, created_at: "2026-10-01T10:00:00Z" });
  db.stock_transfers = [{ id: "s1", tenant_id: T, group_id: "g1", product_id: "p2", from_branch_id: B2, to_branch_id: B1, quantity: 4, status: "pending", created_at: now, from_branch: { name: "معرض عبدالمنعم الغربى" } }];
  db.rpc = {
    receive_treasury_transfer: { ok: true }, reject_treasury_transfer: { ok: true },
    partial_confirm_transfer: (b) => ({ received: b.p_received, returned: 4 - b.p_received, total: 4 }), reject_transfer: 1, reject_transfer_group: 1,
    set_common_reasons: (b) => b.p_reasons,
  };
  return db;
}
const rpcs = (db, n) => db.calls.filter((c) => c.rpc === n);

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

  // 1) money: receive window has both buttons; reject mode with chips
  {
    const db = seed(); const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/branch/${B1}/treasury?tab=transfers&receive=t1`); await settle(page);
    const dlg = page.getByTestId("receive-transfer-dialog");
    check("1a. نافذة استلام الأموال تفتح", await vis(dlg));
    check("1b. فيها «تأكيد الاستلام» و«رفض» معاً", await vis(page.getByTestId("receive-confirm")) && await vis(page.getByTestId("receive-reject")));
    await page.screenshot({ path: `${OUT}/recv-money.png` });
    await page.getByTestId("receive-reject").click(); await page.waitForTimeout(400);
    check("1c. «رفض» يحوّل لخانة السبب", await vis(page.getByTestId("receive-reject-reason")));
    const chip = page.getByRole("button", { name: "المبلغ ناقص" });
    check("1d. الأسباب الشائعة للرفض ظاهرة", await vis(chip));
    await chip.first().click();
    check("1e. الضغط على السبب يكتبه", (await page.getByTestId("receive-reject-reason").inputValue()).includes("المبلغ ناقص"));
    await page.screenshot({ path: `${OUT}/recv-money-reject.png` });
    await page.getByTestId("receive-reject-confirm").click(); await page.waitForTimeout(600);
    const r = rpcs(db, "reject_treasury_transfer")[0];
    check("1f. الرفض يُرسل بالسبب", !!r && r.body.p_transfer_id === "t1" && String(r.body.p_reason).includes("المبلغ ناقص"));
    await page.goto(`${BASE}/branch/${B1}/treasury?tab=transfers&receive=t1`); await settle(page);
    await page.getByTestId("receive-confirm").click(); await page.waitForTimeout(600);
    const a = rpcs(db, "receive_treasury_transfer")[0];
    check("1g. «تأكيد الاستلام» يستلم المبلغ كاملاً", !!a && Number(a.body.p_received) === 5000);
    check("1h. لا أخطاء في الصفحة", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close();
  }

  // 2) goods: one window, receive less, then reject with chips
  {
    const db = seed(); const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/branch/${B1}/transfers?receive=g1`); await settle(page);
    check("2a. نافذة استلام البضاعة تفتح", await vis(page.getByTestId("receive-stock-dialog")));
    check("2b. فيها «تأكيد الاستلام» و«رفض» معاً", await vis(page.getByTestId("stock-receive-confirm")) && await vis(page.getByTestId("stock-reject")));
    await page.getByTestId("receive-stock-dialog").locator('input[type="number"]').first().fill("3");
    await page.waitForTimeout(200);
    check("2c. يوضّح أن الناقص يعود للمرسل", await vis(page.getByText("يعود 1 للمرسل")));
    await page.screenshot({ path: `${OUT}/recv-stock.png` });
    await page.getByTestId("stock-reject").click(); await page.waitForTimeout(400);
    check("2d. «رفض» يفتح خانة السبب في نفس النافذة", await vis(page.getByTestId("stock-reject-reason")));
    await page.getByRole("button", { name: "البضاعة تالفة" }).first().click();
    await page.screenshot({ path: `${OUT}/recv-stock-reject.png` });
    await page.getByTestId("stock-receive-back").click(); await page.waitForTimeout(300);
    check("2e. «رجوع للاستلام» يرجع لشاشة الكميات", await vis(page.getByTestId("stock-receive-confirm")));
    await page.getByTestId("stock-receive-confirm").click(); await page.waitForTimeout(800);
    const c = rpcs(db, "partial_confirm_transfer")[0];
    check("2f. الاستلام يُرسل الكمية", !!c && c.body.p_transfer_id === "s1");
    await page.goto(`${BASE}/branch/${B1}/transfers?receive=g1`); await settle(page);
    await page.getByTestId("stock-reject").click(); await page.waitForTimeout(300);
    await page.getByRole("button", { name: "البضاعة تالفة" }).first().click();
    await page.getByTestId("stock-reject-confirm").click(); await page.waitForTimeout(800);
    const rj = rpcs(db, "reject_transfer")[0] || rpcs(db, "reject_transfer_group")[0];
    check("2g. الرفض يُرسل بالسبب المختار", !!rj && String(rj.body.p_reason).includes("البضاعة تالفة"));
    check("2h. لا أخطاء في الصفحة", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close();
  }

  // 3) settings «الأسباب الشائعة»: owner edits + saves; cashier read-only
  {
    const db = seed(); const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/admin/settings?tab=common-reasons`); await settle(page);
    check("3a. صفحة الأسباب الشائعة فيها ٣ قوائم", await vis(page.getByTestId("reasons-edit")) && await vis(page.getByTestId("reasons-cancel")) && await vis(page.getByTestId("reasons-reject")));
    check("3b. المالك يرى زر الحفظ", await vis(page.getByTestId("reasons-save-reject")));
    await page.screenshot({ path: `${OUT}/common-reasons.png`, fullPage: true });
    await page.getByTestId("reasons-save-reject").click(); await page.waitForTimeout(600);
    const s = rpcs(db, "set_common_reasons")[0];
    check("3c. الحفظ يُرسل القائمة", !!s && s.body.p_kind === "reject" && Array.isArray(s.body.p_reasons));
    await ctx.close();
  }

  await browser.close();
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
})();

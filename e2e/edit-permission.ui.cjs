// Owner 2026-12-05 «صلاحية التعديل علي الفواتير ايا كانت (بيع شراء مرتجع سندات)»: a storekeeper (not a manager) the owner gave
// «يعدل مباشرة» on purchases sees «التعديل على الفاتورة» on the purchase invoice and the edit page opens for him (even with
// no «إضافة فاتورة شراء»); «ينتظر موافقتك» shows «طلب تعديل»; with nothing the button is not there; the same for a sale.
// Database faked in the browser (harness of invoice-purchase-design). Run: build + vite preview :4173, then node e2e/edit-permission.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a", WH = "22bd79c0-ba02-4775-9e93-7b95ae2ae453";
const B1 = "f2b47364-0000-0000-0000-000000000001";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const future = new Date(Date.now() + 3600e3).toISOString();
function makeDb(keys, deny = []) {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }, { id: WH, name: "ا/محمد طه", username: "m.taha", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }, { user_id: WH, role: "warehouse", tenant_id: T }],
    branch_users: [{ user_id: WH, branch_id: B1, access_level: "manage", tenant_id: T }],
    branches: [{ id: B1, name: "مكتب ومخزن شلبى", code: "FR-005", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], permission_templates: [],
    user_permissions: ["shipments.view", "sales.view", ...keys].map((k) => ({ user_id: WH, tenant_id: T, permission_key: k, allowed: true, branch_id: null }))
      .concat(deny.map((k) => ({ user_id: WH, tenant_id: T, permission_key: k, allowed: false, branch_id: null }))),
    transfer_fees: [],
    shipments: [{ id: "sh-1", tenant_id: T, branch_id: B1, shipment_number: "PO25252", status: "active", contact_id: "s1", contacts: { name: "شركة فريش", phone: null, address: null },
      total_cost: 30596, goods_cost: 30596, shipping_cost: 0, admin_cost: 0, invoice_date: "2026-12-03", arrival_date: "2026-12-02", created_at: "2026-12-03T08:10:00Z", received_by: "ا/محمد طه" }],
    shipment_items: [{ id: "si-1", shipment_id: "sh-1", product_id: "p1", product_name: "غسالة فريش", quantity: 1, unit_cost: 30596, total: 30596 }],
    invoices: [{ id: "inv-1", tenant_id: T, branch_id: B1, invoice_number: "IN47900", status: "active", contact_id: null, customer_name: "زبون", total_amount: 1000, subtotal: 1000,
      invoice_date: "2026-12-03", created_at: "2026-12-03T08:10:00Z", created_by: OWNER, payment_status: "paid", payment_method: "cash" }],
    invoice_items: [], invoice_payments: [], products: [],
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

async function open(browser, db, me, viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({ viewport, locale: "ar-EG" });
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
      if (name === "get_open_shift") return json({ id: "sh-open", branch_id: B1, cashier_id: me, status: "open" });
      if (name === "reserve_stock") return json({ ok: true, reservation_id: "r-" + body.p_product_id, expires_at: future });
      if (name === "search_branch_contacts") return json([{ id: "s1", name: "كريازي", type: "supplier", branch_id: B1, branch_name: "معرض سكة تلة", phone: null }]);
      if (name === "record_shipment_with_credit") { const n = db.calls.filter((c) => c.rpc === name).length; return json({ shipment_id: "sh-" + n, payment_plan_id: "pl-" + n, credit_applied: 0 }); }
      if (name === "process_sale_once") return json("inv-" + db.calls.filter((c) => c.rpc === "process_sale_once").length);
      if (name === "get_branch_wallet_balances") return json([{ total_balance: 500000, cash_balance: 480000, vodafone_balance: 20000 }]);
      if (name === "branch_limit_status") return json({ limit: 3, used: 1, at_limit: false, pending: null });
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { let body = null; try { body = req.postDataJSON(); } catch {} db.calls.push({ table, method, body }); return json([]); }
      let rows = filt(db[table] ?? [], url);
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1200); };
const editBtn = (page) => page.getByRole("button", { name: /التعديل على الفاتورة|طلب تعديل على الفاتورة/ });

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  try {
    {
      const db = makeDb(["doc_edit_purchases.direct"], ["shipments.create"]);
      const { ctx, page } = await open(browser, db, WH);
      await page.goto(`${BASE}/branch/${B1}/shipments/sh-1`); await settle(page);
      const t = await editBtn(page).first().innerText().catch(() => "");
      await page.screenshot({ path: `${OUT}/edit-perm-purchase.png` });
      check("1 أمين مخازن معاه «يعدل مباشرة» في الشراء: زرار «التعديل على الفاتورة» ظاهر في فاتورة الشراء", /التعديل على الفاتورة/.test(t) && !/طلب/.test(t), t);
      if (t) { await editBtn(page).first().click(); await settle(page); }
      check("2 صفحة تعديل الشراء بتفتح له (من غير صلاحية إضافة فاتورة شراء)", /\/shipments\/sh-1\/edit/.test(page.url()), page.url().replace(BASE, ""));
      const errs = db.calls.filter((x) => x.pageerror);
      check("2b مفيش أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" | ").slice(0, 200));
      await ctx.close();
    }
    {
      const db = makeDb(["doc_edit_purchases.update"]);
      const { ctx, page } = await open(browser, db, WH);
      await page.goto(`${BASE}/branch/${B1}/shipments/sh-1`); await settle(page);
      const t = await editBtn(page).first().innerText().catch(() => "");
      check("3 «ينتظر موافقتك»: الزرار «طلب تعديل على الفاتورة»", /طلب تعديل على الفاتورة/.test(t), t);
      await ctx.close();
    }
    {
      const db = makeDb([], ["shipments.create"]);
      const { ctx, page } = await open(browser, db, WH);
      await page.goto(`${BASE}/branch/${B1}/shipments/sh-1`); await settle(page);
      check("4 من غير صلاحية التعديل: مفيش زرار تعديل", !(await vis(editBtn(page))) && /PO25252/.test(await page.locator("body").innerText()));
      await page.goto(`${BASE}/branch/${B1}/shipments/sh-1/edit`); await settle(page);
      check("4b وصفحة التعديل مقفولة عليه", !/\/edit/.test(page.url()), page.url().replace(BASE, ""));
      await ctx.close();
    }
    {
      const db = makeDb(["doc_edit_sales.direct"]);
      const { ctx, page } = await open(browser, db, WH);
      await page.goto(`${BASE}/branch/${B1}/sales/inv-1`); await settle(page);
      await page.screenshot({ path: `${OUT}/edit-perm-sale.png` });
      check("5 نفس الشخص مع «يعدل مباشرة» في المبيعات: زرار التعديل ظاهر في فاتورة البيع", await vis(page.getByRole("button", { name: /التعديل على الفاتورة/ })));
      await ctx.close();
    }
  } catch (e) { results.push("❌ crash " + String(e).slice(0, 300)); }
  await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

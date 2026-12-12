// Owner 2026-12-03 «كل شاشات التعديل تفتح بالبيانات المحفوظة»: each edit screen opened on a document with EVERY field filled,
// and every field must show its saved value. Database faked in the browser (nothing is saved).
// Run: build + vite preview :4173, then node e2e/edit-screens.ui.cjs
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
    const i = /^in\.\((.*)\)$/.exec(v);
    if (i) { const set = i[1].split(",").map((x) => x.replace(/^"|"$/g, "")); rows = rows.filter((r) => r[k] === undefined || set.includes(String(r[k]))); }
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
      // embeds the screens read: the contact of a document, the lines of a purchase invoice
      const sel = url.searchParams.get("select") || "";
      if (sel.includes("contacts:contact_id(")) rows = rows.map((r) => ({ ...r, contacts: (db.contacts ?? []).find((c) => c.id === r.contact_id) ?? null }));
      const br = (id) => { const b = db.branches.find((x) => x.id === id); return b ? { name: b.name } : null; };
      if (sel.includes("to_branch:")) rows = rows.map((r) => ({ ...r, to_branch: br(r.to_branch_id) }));
      if (sel.includes("from_branch:")) rows = rows.map((r) => ({ ...r, from_branch: br(r.from_branch_id) }));
      if (table === "stock_transfers" && sel.includes("products(")) rows = rows.map((r) => ({ ...r, products: (db.products ?? []).find((x) => x.id === r.product_id) ?? null }));
      if (table === "shipments" && sel.includes("shipment_items(")) rows = rows.map((r) => ({ ...r, shipment_items: (db.shipment_items ?? []).filter((x) => x.shipment_id === r.id) }));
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

const today = new Date().toISOString().slice(0, 10);
const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1500); };
/** every input / textarea value + the visible text of the page */
const snapshot = async (page) => ({
  inputs: await page.$$eval("input, textarea", (els) => els.map((e) => e.value)),
  text: await page.locator("body").innerText(),
});
const has = (s, v) => s.inputs.some((x) => String(x) === String(v));
const shows = (s, t) => s.text.includes(t);

const CUST = { id: "c1", name: "أحمد عميل التجربة", type: "customer", branch_id: B1, tenant_id: T, phone: "01000000001", balance: 0 };
const SUPP = { id: "s1", name: "مورد التجربة", type: "supplier", branch_id: B1, tenant_id: T, phone: "01000000002", balance: 0 };
const P1 = { id: "p1", name: "غسالة تجربة", sku: "SKU-1", branch_id: B1, tenant_id: T, quantity: 3, low_stock_alert: 1, cost_price: 1000, selling_price: 1500, market_price: 1600, created_at: "2026-10-01T10:00:00Z", avg_cost: 1000 };
const P2 = { id: "p2", name: "ثلاجة تجربة", sku: "SKU-2", branch_id: B1, tenant_id: T, quantity: 5, low_stock_alert: 1, cost_price: 8000, selling_price: 9500, market_price: 9900, created_at: "2026-10-01T10:00:00Z", avg_cost: 8000 };

function baseDb() {
  const db = makeDb();
  db.products = [P1, P2];
  db.contacts = [CUST, SUPP];
  db.rpc = {
    search_branch_contacts: (b) => [CUST, SUPP].filter((c) => !b.p_ids || b.p_ids.includes(c.id)),
  };
  return db;
}

async function saleInvoice(browser) {
  const db = baseDb();
  db.invoices = [{ id: "i1", invoice_number: "IN09001", branch_id: B1, contact_id: "c1", subtotal: 12500, discount_amount: 50, discount_percent: 0, total: 14079,
    payment_method: "cash", status: "completed", tenant_id: T, vat_rate: 14, vat_amount: 399, notes: "ملاحظة الفاتورة", invoice_date: "2026-11-20T09:30:00+00:00",
    created_at: "2026-11-20T09:30:00+00:00", recipient_name: "محمود المستلم" }];
  db.invoice_items = [
    { id: "ii1", invoice_id: "i1", product_id: "p1", product_name: "غسالة تجربة", quantity: 2, cost_price: 1000, selling_price: 1500, market_price: 1600, line_discount: 100, tenant_id: T },
    { id: "ii2", invoice_id: "i1", product_id: "p2", product_name: "ثلاجة تجربة", quantity: 1, cost_price: 8000, selling_price: 9500, market_price: 9900, line_discount: 0, tenant_id: T },
  ];
  db.invoice_payments = [{ id: "ip1", invoice_id: "i1", tenant_id: T, branch_id: B1, payment_method: "cash", amount: 1000, created_at: "2026-11-20T09:31:00+00:00" }];
  db.payment_plans = [];
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/sales/i1/edit`); await settle(page);
  const s = await snapshot(page);
  const L = "تعديل فاتورة بيع";
  check(`${L}: العميل`, shows(s, CUST.name));
  check(`${L}: التاريخ والوقت`, has(s, "2026-11-20") && has(s, "11:30"), s.inputs.filter((x) => /2026/.test(x)).join(" | "));
  check(`${L}: البند الأول (الصنف، الكمية، السعر، خصم البند)`, has(s, "غسالة تجربة") || shows(s, "غسالة تجربة"));
  check(`${L}: الكميات`, has(s, "2") && has(s, "1"));
  check(`${L}: الأسعار`, has(s, "1500") && has(s, "9500"), s.inputs.join(" | "));
  check(`${L}: خصم البند`, has(s, "100"));
  check(`${L}: خصم الفاتورة`, has(s, "50"));
  check(`${L}: الضريبة 14%`, has(s, "14") || /14\s*%/.test(s.text));
  check(`${L}: الدفعة المسجلة`, /1,000|1000/.test(s.text));
  // Owner 2026-12-05: same look as «فاتورة بيع جديدة» — banner, work on the right, summary on the left, «قبل ← بعد»
  const vis = async (id) => page.getByTestId(id).first().isVisible().catch(() => false);
  check(`${L}: شريط وضع التعديل`, await vis("edit-banner") && /IN09001/.test(await page.getByTestId("edit-banner").innerText()));
  check(`${L}: ملخص جانبي بالإجمالي`, await vis("sale-total"));
  check(`${L}: «لا توجد تغييرات بعد» قبل أي تعديل`, await vis("edit-no-changes") && !(await vis("edit-delta")));
  const lay = await page.evaluate(() => {
    const m = document.querySelector('[data-testid="sale-lines"]')?.getBoundingClientRect();
    const a = document.querySelector('[data-testid="sale-total"]')?.getBoundingClientRect();
    return m && a ? { mainRight: m.right, asideRight: a.right } : null;
  });
  check(`${L}: البنود يمين والملخص يسار`, !!lay && lay.mainRight > lay.asideRight, JSON.stringify(lay));
  await page.screenshot({ path: `${OUT}/edit-sale.png`, fullPage: true });
  const qty = page.locator('[data-testid="sale-lines"] input').filter({ hasNot: page.locator("[disabled]") });
  const qIdx = await qty.evaluateAll((els) => els.findIndex((e) => e.value === "2"));
  if (qIdx >= 0) { await qty.nth(qIdx).fill("3"); await page.waitForTimeout(600); }
  check(`${L}: تغيير الكمية يظهر في «قبل ← بعد»`, await vis("edit-changes") && /غسالة تجربة/.test(await page.getByTestId("edit-changes").innerText().catch(() => "")),
    await page.getByTestId("edit-changes").innerText().catch(() => "no list"));
  check(`${L}: فرق الإجمالي عن المحفوظ`, await vis("edit-delta") && /زيادة/.test(await page.getByTestId("edit-delta").innerText()));
  check(`${L}: زر «حفظ التعديلات» يفتح التأكيد`, await (async () => { await page.getByTestId("save-invoice").first().click(); await page.waitForTimeout(500); return page.getByRole("alertdialog").isVisible().catch(() => false); })());
  await page.screenshot({ path: `${OUT}/edit-sale-changed.png`, fullPage: true });
  await ctx.close();
}

async function purchaseInvoice(browser) {
  const db = baseDb();
  db.shipments = [{ id: "sh1", branch_id: B1, contact_id: "s1", received_by: "علي المخزن", arrival_date: "2026-11-18", shipping_cost: 300, admin_cost: 40,
    total_cost: 0, notes: "ملاحظة الشراء", tenant_id: T, shipment_number: "PO09001", customs_cost: 120, other_cost: 60, other_cost_description: "تحميل",
    invoice_date: "2026-11-18T08:15:00+00:00", discount_type: "percent", discount_value: 5, vat_type: "percent", vat_value: 14, status: "active", created_at: "2026-11-18T08:15:00+00:00" }];
  db.shipment_items = [
    { id: "si1", shipment_id: "sh1", product_id: "p1", product_name: "غسالة تجربة", quantity: 4, cost_price: 1100, discount_percent: 2, discount_amount: 0, tenant_id: T },
    { id: "si2", shipment_id: "sh1", product_id: "p2", product_name: "ثلاجة تجربة", quantity: 1, cost_price: 8200, discount_percent: 0, discount_amount: 150, tenant_id: T },
  ];
  db.product_batches = [];
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/shipments/sh1/edit`); await settle(page);
  // open every collapsed section so its fields are on the page
  for (const t of await page.locator("button[aria-expanded='false']").all()) await t.click().catch(() => {});
  // each product line is folded (one open at a time): open them one by one and keep every value seen
  const s = await snapshot(page);
  for (const name of ["غسالة تجربة", "ثلاجة تجربة"]) {
    // the new purchase screen (2026-12-04) lists the lines in a table; a click on the name opens that line's details
    const inTable = page.getByTestId("ship-lines-table").getByText(name, { exact: true });
    await ((await inTable.count()) ? inTable.first() : page.getByText(name, { exact: true }).last()).click().catch(() => {}); await page.waitForTimeout(400);
    s.inputs.push(...(await snapshot(page)).inputs);
  }
  const L = "تعديل فاتورة شراء";
  check(`${L}: المورد`, shows(s, SUPP.name));
  check(`${L}: تاريخ الفاتورة`, has(s, "2026-11-18") && has(s, "10:15") , s.inputs.filter((x) => /2026/.test(x)).join(" | "));
  check(`${L}: المستلم`, has(s, "علي المخزن"));
  check(`${L}: الأصناف والكميات والأسعار`, shows(s, "غسالة تجربة") || has(s, "غسالة تجربة"));
  check(`${L}: الكميات / الأسعار`, has(s, "4") && has(s, "1100") && has(s, "8200"), s.inputs.join(" | "));
  check(`${L}: خصم البند % و مبلغ`, has(s, "2") && has(s, "150"));
  check(`${L}: الشحن / الجمارك / الإدارية / أخرى`, has(s, "300") && has(s, "120") && has(s, "40") && has(s, "60"), "");
  check(`${L}: وصف المصاريف الأخرى`, has(s, "تحميل"));
  check(`${L}: خصم الفاتورة 5%`, has(s, "5"));
  check(`${L}: الضريبة 14`, has(s, "14"));
  check(`${L}: الملاحظات`, has(s, "ملاحظة الشراء"));
  await page.screenshot({ path: `${OUT}/edit-purchase.png`, fullPage: true });
  await ctx.close();
}

async function saleReturn(browser) {
  const db = baseDb();
  db.invoices = [{ id: "i1", invoice_number: "IN09001", branch_id: B1, contact_id: "c1", total: 11000, status: "completed", tenant_id: T, created_at: "2026-11-20T09:30:00+00:00", invoice_date: "2026-11-20T09:30:00+00:00" }];
  db.invoice_items = [
    { id: "ii1", invoice_id: "i1", product_id: "p1", product_name: "غسالة تجربة", quantity: 2, selling_price: 1500, line_discount: 0, total: 3000, tenant_id: T },
    { id: "ii2", invoice_id: "i1", product_id: "p2", product_name: "ثلاجة تجربة", quantity: 1, selling_price: 8000, line_discount: 0, total: 8000, tenant_id: T },
  ];
  db.returns = [{ id: "r1", invoice_id: "i1", branch_id: B1, tenant_id: T, return_number: "SR09001", status: "active", invoice_date: "2026-11-25T10:00:00+00:00",
    created_at: "2026-11-25T10:00:00+00:00", reason: "عيب صناعة", notes: "ملاحظة المرتجع", refund_method: "vodafone", refund_reference: "REF-55", refund_account: "01066565891",
    total_refund: 1400, refund_cash_amount: 0, refund_transfer_amount: 900, refund_balance_amount: 500 }];
  db.return_items = [{ id: "ri1", return_id: "r1", product_id: "p1", quantity: 1, refund: 1400, tenant_id: T }];
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/sale-returns/new?edit=r1`); await settle(page);
  const s = await snapshot(page);
  const L = "تعديل مرتجع بيع";
  check(`${L}: الفاتورة والعميل`, shows(s, "IN09001") && shows(s, CUST.name));
  check(`${L}: الكمية المرتجعة 1 بسعر 1,400`, has(s, "1") && has(s, "1400"), s.inputs.join(" | "));
  check(`${L}: السبب`, shows(s, "عيب صناعة") || has(s, "عيب صناعة"));
  check(`${L}: الملاحظات`, has(s, "ملاحظة المرتجع"));
  // new return screen (2026-12-04): the money part is a typed row, the rest «على حسابه» is shown as «المتبقي»
  check(`${L}: طريقة الرد مختلط 900 تحويل + 500 على حسابه`, has(s, "900") && (has(s, "500") || shows(s, "500")), "");
  check(`${L}: رقم العملية والحساب`, has(s, "REF-55"));
  await page.screenshot({ path: `${OUT}/edit-sale-return.png`, fullPage: true });
  await ctx.close();
}

async function purchaseReturn(browser) {
  const db = baseDb();
  db.shipments = [{ id: "sh1", branch_id: B1, contact_id: "s1", arrival_date: "2026-11-18", total_cost: 12600, notes: "", tenant_id: T, shipment_number: "PO09001", status: "active" }];
  db.shipment_items = [
    { id: "si1", shipment_id: "sh1", product_id: "p1", product_name: "غسالة تجربة", quantity: 4, cost_price: 1100, tenant_id: T },
    { id: "si2", shipment_id: "sh1", product_id: "p2", product_name: "ثلاجة تجربة", quantity: 1, cost_price: 8200, tenant_id: T },
  ];
  db.purchase_returns = [{ id: "pr1", branch_id: B1, contact_id: "s1", shipment_id: "sh1", return_number: "PR09001", status: "active", invoice_date: "2026-11-26T10:00:00+00:00",
    created_at: "2026-11-26T10:00:00+00:00", reason: "تالف", notes: "ملاحظة مرتجع الشراء", refund_method: "mixed", refund_reference: null, refund_account: null,
    total_amount: 2200, refund_cash_amount: 1200, refund_transfer_amount: 0, refund_balance_amount: 1000, tenant_id: T }];
  db.purchase_return_items = [{ id: "pri1", purchase_return_id: "pr1", product_id: "p1", product_name: "غسالة تجربة", quantity: 2, unit_cost: 1100, total: 2200 }];
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/purchase-returns/new?edit=pr1`); await settle(page);
  const s = await snapshot(page);
  const L = "تعديل مرتجع شراء";
  check(`${L}: الفاتورة والمورد`, shows(s, SUPP.name));
  check(`${L}: الكمية 2 بسعر 1,100`, has(s, "2") && has(s, "1100"), s.inputs.join(" | "));
  check(`${L}: السبب`, shows(s, "تالف") || has(s, "تالف"));
  check(`${L}: الملاحظات`, has(s, "ملاحظة مرتجع الشراء"));
  check(`${L}: مختلط 1,200 نقدي + 1,000 من حسابنا`, has(s, "1200") && (has(s, "1000") || shows(s, "1,000")));
  await page.screenshot({ path: `${OUT}/edit-purchase-return.png`, fullPage: true });
  await ctx.close();
}

async function paymentEdit(browser) {
  const db = baseDb();
  db.shipments = [{ id: "sh1", branch_id: B1, contact_id: "s1", received_by: "علي المخزن", arrival_date: "2026-11-18", total_cost: 12600, tenant_id: T,
    shipment_number: "PO09001", invoice_date: "2026-11-18T08:15:00+00:00", status: "active", created_at: "2026-11-18T08:15:00+00:00" }];
  db.shipment_items = [{ id: "si1", shipment_id: "sh1", product_id: "p1", product_name: "غسالة تجربة", quantity: 4, cost_price: 1100, discount_percent: 0, discount_amount: 0, tenant_id: T }];
  db.transfer_fees = [{ payment_method: "vodafone", label: "فودافون كاش", fee_type: "fixed", fee_value: 0, is_enabled: true, kind: "wallet", show_in_payments: true, tenant_id: T }];
  db.payment_plans = [{ id: "pl1", reference_type: "shipment", reference_id: "sh1", tenant_id: T, branch_id: B1, total_amount: 12600, paid_amount: 5000, status: "partial", plan_type: "open" }];
  db.payment_transactions = [{ id: "t1", payment_plan_id: "pl1", tenant_id: T, branch_id: B1, direction: "out", amount: 5000, payment_method: "vodafone", fee_amount: 10,
    reference_number: "TX-77", transfer_from_account: "01066565891", received_by_name: "سامي المورد", created_at: "2026-11-19T09:00:00+00:00" }];
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/shipments/sh1/edit`); await settle(page);
  await page.getByRole("button", { name: /^تعديل$/ }).first().click({ timeout: 10000 }); await page.waitForTimeout(1200);
  const dlg = page.getByRole("dialog");
  const s = { inputs: await dlg.locator("input, textarea").evaluateAll((els) => els.map((e) => e.value)), text: await dlg.innerText() };
  const L = "تعديل دفعة";
  check(`${L}: المبلغ 5000`, has(s, "5000"), s.inputs.join(" | "));
  check(`${L}: طريقة الدفع فودافون`, /فودافون/.test(s.text));
  check(`${L}: رقم الحساب المحوَّل منه`, has(s, "01066565891") || shows(s, "01066565891"));
  check(`${L}: الرقم المرجعي`, has(s, "TX-77"));
  check(`${L}: المستلم`, has(s, "سامي المورد"));
  check(`${L}: العمولة 10`, has(s, "10") || /10/.test(s.text));
  await page.screenshot({ path: `${OUT}/edit-payment.png`, fullPage: false });
  await ctx.close();
}

async function fixedAssetEdit(browser) {
  const db = baseDb();
  db.transfer_fees = [{ payment_method: "vodafone", label: "فودافون كاش", fee_type: "fixed", fee_value: 0, is_enabled: true, kind: "wallet", show_in_payments: true, tenant_id: T }];
  db.vessel_accounts = [
    { id: "va1", payment_method: "vodafone", holder_name: "احمد", account_number: "01066565891", is_active: true, sort_order: 1, tenant_id: T },
    { id: "va2", payment_method: "vodafone", holder_name: "محمد", account_number: "01032890092", is_active: true, sort_order: 2, tenant_id: T },
  ];
  db.fixed_assets = [{ id: "fa1", tenant_id: T, code: "FA-0001", name: "تكييف المعرض", category: "أجهزة", acquisition_date: "2026-10-05", cost: 24000, salvage_value: 1000,
    useful_life_months: 48, status: "active", notes: "ملاحظة الأصل", payment_method: "vodafone", funding: "paid", branch_id: B1, treasury_id: "tr-fa",
    created_at: "2026-10-05T10:00:00Z" }];
  db.treasury = [{ id: "tr-fa", tenant_id: T, branch_id: B1, type: "expense", category: "fixed_asset_purchase", amount: 24000, payment_method: "vodafone", transfer_from_account: "01066565891" }];
  db.depreciation_entries = [];
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/admin/accounting/fixed-assets`); await settle(page);
  await page.getByRole("button", { name: /تعديل/ }).first().click({ timeout: 10000 }); await page.waitForTimeout(1200);
  const dlg = page.getByRole("dialog");
  const s = { inputs: await dlg.locator("input, textarea").evaluateAll((els) => els.map((e) => e.value)), text: await dlg.innerText() };
  const L = "تعديل أصل ثابت";
  check(`${L}: الاسم والفئة`, has(s, "تكييف المعرض") && has(s, "أجهزة"), s.inputs.join(" | "));
  check(`${L}: التاريخ والتكلفة والخردة والعمر`, has(s, "2026-10-05") && has(s, "24000") && has(s, "1000") && has(s, "48"));
  check(`${L}: الملاحظات`, has(s, "ملاحظة الأصل"));
  check(`${L}: الفرع`, /معرض سكة تلة/.test(s.text));
  check(`${L}: اتدفع من فودافون`, /فودافون/.test(s.text));
  check(`${L}: الحساب اللي اتحول منه`, /01066565891/.test(s.text), s.text.replace(/\n/g, " ").slice(0, 400));
  check(`${L}: مفيش تنبيه «يغيّر الأموال» من غير تغيير`, !/يُلغى FA-0001/.test(s.text));
  await page.screenshot({ path: `${OUT}/edit-asset.png`, fullPage: false });
  await ctx.close();
}

async function moneyTransferEdit(browser) {
  const db = baseDb();
  db.transfer_fees = [{ payment_method: "vodafone", label: "فودافون كاش", fee_type: "fixed", fee_value: 0, is_enabled: true, kind: "wallet", show_in_payments: true, tenant_id: T }];
  db.treasury_transfers = [{ id: "mt1", from_branch_id: B1, to_branch_id: B2, amount: 7000, reason: "تحويل تجربة", tenant_id: T, payment_method: "vodafone",
    fee_amount: 15, fee_mode: "fixed", fee_value: 15, reference_number: "TT-1", transfer_date: today, created_at: new Date().toISOString(), approval_status: null }];
  db.treasury = []; db.vouchers = [];
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  await page.getByRole("tab", { name: /تحويلات بين الفروع/ }).click(); await page.waitForTimeout(1000);
  // the row's actions sit behind «⋮» when the table is narrow
  await page.locator("tbody tr", { hasText: "TT-1" }).first().locator("button").last().click();
  await page.waitForTimeout(400);
  await page.locator("[role=menuitem]:visible, button:visible", { hasText: /^تعديل$/ }).first().click({ timeout: 10000 }); await page.waitForTimeout(800);
  const dlg = page.getByRole("dialog");
  const s = { inputs: await dlg.locator("input, textarea").evaluateAll((els) => els.map((e) => e.value)), text: await dlg.innerText() };
  const L = "تعديل تحويل فلوس لفرع";
  check(`${L}: المبلغ 7000`, has(s, "7000"), s.inputs.join(" | "));
  check(`${L}: العمولة 15`, has(s, "15") || /15/.test(s.text));
  check(`${L}: الفرع المستلم في العنوان`, /عبدالمنعم/.test(s.text));
  await ctx.close();
}

async function stockTransferEdit(browser) {
  const db = baseDb();
  db.stock_transfers = [{ id: "st1", from_branch_id: B1, to_branch_id: B2, product_id: "p1", quantity: 3, status: "pending", tenant_id: T, group_id: "g1",
    created_at: new Date().toISOString(), transfer_date: today }];
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/transfers`); await settle(page);
  await page.getByRole("tab", { name: /صادرة/ }).click(); await page.waitForTimeout(800);
  // the line's button is now «تعديل» (it opens «تعديل الكمية»)
  await page.locator("button:visible", { hasText: /^تعديل( الكمية)?$/ }).first().click({ timeout: 10000 }); await page.waitForTimeout(800);
  const dlg = page.getByRole("dialog");
  const s = { inputs: await dlg.locator("input, textarea").evaluateAll((els) => els.map((e) => e.value)), text: await dlg.innerText() };
  const L = "تعديل تحويل بضاعة";
  check(`${L}: الكمية 3`, has(s, "3"), s.inputs.join(" | "));
  check(`${L}: اسم الصنف`, /غسالة تجربة/.test(s.text));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  for (const fn of (process.env.ONLY ? [eval(process.env.ONLY)] : [saleInvoice, purchaseInvoice, saleReturn, purchaseReturn, paymentEdit, fixedAssetEdit, moneyTransferEdit, stockTransferEdit])) {
    try { await fn(browser); } catch (e) { check(`${fn.name}: الشاشة اشتغلت`, false, String(e).slice(0, 200)); }
  }
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

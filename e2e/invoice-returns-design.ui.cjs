// The new return screens (owner design PDF 2026-12-04): amber «مرتجع بيع» / violet «مرتجع شراء» tabs, the original
// invoice (F2) lists its items with ✓ and «كمية المرتجع», «طريقة الاسترداد» = one money vessel + the rest on the
// account («المتبقي»), F10 save & new. Database faked in the browser. Run: build + vite preview :4173, then
// node e2e/invoice-returns-design.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "1329f6cc-0000-0000-0000-000000000001";

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const future = new Date(Date.now() + 3600e3).toISOString();

function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [],
    transfer_fees: [{ payment_method: "vodafone", label: "فودافون كاش", fee_type: "fixed", fee_value: 0, is_enabled: true, kind: "transfer", show_in_payments: true }],
    invoices: [{ id: "i1", invoice_number: "IN09001", branch_id: B1, tenant_id: T, total: 19600, created_at: "2026-12-03T10:00:00Z", invoice_date: "2026-12-03T10:00:00Z", contact_id: "c1", status: "completed",
      contacts: { id: "c1", name: "محمد علي", phone: "01000000000" } }],
    invoice_items: [
      { id: "ii1", invoice_id: "i1", product_id: "p2", product_name: "بوتاجاز ريال تك بلس", quantity: 1, selling_price: 8800, line_discount: 0, total: 8800, tenant_id: T },
      { id: "ii2", invoice_id: "i1", product_id: "p1", product_name: "بوتاجاز دراجون", quantity: 1, selling_price: 10800, line_discount: 0, total: 10800, tenant_id: T },
    ],
    returns: [], return_items: [], purchase_returns: [], purchase_return_items: [],
    shipments: [{ id: "sh1", shipment_number: "PO09001", branch_id: B1, tenant_id: T, arrival_date: "2026-12-01", total_cost: 44000, notes: "", contact_id: "s1", status: "active",
      contacts: { id: "s1", name: "كريازي", phone: null },
      shipment_items: [{ id: "si1", product_id: "p1", product_name: "بوتاجاز دراجون", quantity: 4, cost_price: 11000 }] }],
    products: [
      { id: "p1", name: "بوتاجاز دراجون", sku: "1512", branch_id: B1, tenant_id: T, quantity: 3, low_stock_alert: 1, cost_price: 9000, selling_price: 10800, market_price: 0, created_at: "2026-10-01T10:00:00Z" },
      { id: "p2", name: "بوتاجاز ريال تك بلس", sku: "1513", branch_id: B1, tenant_id: T, quantity: 7, low_stock_alert: 1, cost_price: 7000, selling_price: 8800, market_price: 0, created_at: "2026-10-01T10:00:00Z" },
    ],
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
      if (name === "reserve_stock") return json({ ok: true, reservation_id: "r-" + body.p_product_id, expires_at: future });
      if (name === "register_sale_return_full") return json({ id: "sr-1", return_number: "SR09009", applied_to_debt: body._refund_balance_amount, cash_refund: body._refund_cash_amount, transfer_refund: 0 });
      if (name === "create_purchase_return") return json({ id: "pr-1", return_number: "PR09009", refund_balance_amount: body.p_header.refund_balance_amount, refund_cash_amount: body.p_header.refund_cash_amount, refund_transfer_amount: 0 });
      if (name === "process_sale_once") return json("inv-" + db.calls.filter((c) => c.rpc === "process_sale_once").length);
      if (name === "get_branch_wallet_balances") return json([{ cash_balance: 23150, vodafone_balance: 4210 }]);
      if (name === "branch_limit_status") return json({ limit: 3, used: 1, at_limit: false, pending: null });
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { let body = null; try { body = req.postDataJSON(); } catch {} db.calls.push({ table, method, body }); return json([]); }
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
/** owner 2026-12-12: the header row of a document — titles and boxes on one line with the same size */
async function headerRow(page, testId) {
  return page.evaluate((id) => {
    const h = document.querySelector(`[data-testid="${id}"] [data-doc-header]`);
    if (!h) return null;
    return [...h.children].map((c) => {
      const l = c.querySelector("label"); const t = l?.getBoundingClientRect();
      const b = c.querySelector("button[role=combobox], input, [data-readonly-box], .h-10")?.getBoundingClientRect();
      return { title: Math.round(t?.top ?? -1), box: Math.round(b?.top ?? -1), h: Math.round(b?.height ?? 0), font: l ? getComputedStyle(l).fontSize : "" };
    });
  }, testId);
}
const oneLine = (cells, n) => !!cells && cells.length === n && ["title", "box", "h", "font"].every((k) => new Set(cells.map((c) => c[k])).size === 1);
const vis = (loc) => loc.first().isVisible().catch(() => false);
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1000); };
const num = (t) => t.replace(/٬/g, ",");

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  // ---- sale return
  const db = makeDb();
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/sale-returns/new`); await settle(page);
  check("1. تبويب «مرتجع بيع | جديد» هو المختار", (await page.getByTestId("doc-type-tabs").getByRole("link", { name: /مرتجع بيع \| جديد/ }).first().getAttribute("aria-current")) === "page");
  check("2. «اختر فاتورة البيع الأصلية (F2)»", await vis(page.getByTestId("pick-original").getByText(/اختر فاتورة البيع الأصلية/)));
  await page.keyboard.press("F2"); await page.waitForTimeout(600);
  check("3. F2 فتح اختيار الفاتورة", await vis(page.getByRole("dialog")));
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);

  await page.goto(`${BASE}/branch/${B1}/sale-returns/new?invoice=i1`); await settle(page);
  { const r = await headerRow(page, "sr-party"); check("0. صف الرأس (مرتجع بيع): العميل، السبب، التاريخ على خط واحد", oneLine(r, 3), JSON.stringify(r)); }
  check("4. العميل اتملى من الفاتورة", await vis(page.getByTestId("sr-party").getByText("محمد علي")));
  const boxes = page.getByTestId("sr-lines-table").getByRole("checkbox");
  check("5. الأصناف ظاهرة ومحدش متعلّم عليه (كمية 0)", (await boxes.count()) === 2 && !(await boxes.nth(0).isChecked()) && /0/.test(num(await page.getByTestId("sr-total").innerText())));
  await boxes.nth(0).check(); await page.waitForTimeout(300);
  check("6. ✓ ريال تك → كمية 1 والمسترد 8,800", /8,800/.test(num(await page.getByTestId("sr-total").innerText())));
  check("7. الاسترداد نقدي (الدرج) كامل → مكتمل", /مكتمل/.test(await page.getByTestId("pay-rest").innerText()));
  await page.getByTestId("pay-chips").getByRole("button", { name: "خصم من رصيده" }).click(); await page.waitForTimeout(300);
  check("8. «خصم من رصيده» → المتبقي كله على حسابه", /8,800/.test(num(await page.getByTestId("pay-rest").innerText())) && /خصم من رصيده/.test(await page.getByTestId("pay-rest").innerText()));
  await page.getByTestId("pay-chips").getByRole("button", { name: "نقدي (الدرج)" }).click(); await page.waitForTimeout(200);
  await page.locator("[data-pay-amount='0']").fill("3000"); await page.waitForTimeout(300);
  const rest = num(await page.getByTestId("pay-rest").innerText());
  check("9. نقدي 3,000 → الباقي 5,800 خصم من رصيده، ومفيش «إضافة وعاء آخر» (وعاء واحد)", /5,800/.test(rest) && !(await vis(page.getByText("إضافة وعاء آخر"))), rest.replace(/\s+/g, " "));
  await page.screenshot({ path: `${OUT}/ird1-sale-return.png` });
  await page.keyboard.press("F10"); await page.waitForTimeout(1500);
  const sr = db.calls.filter((c) => c.rpc === "register_sale_return_full");
  check("10. F10 حفظ: 3,000 نقدي + 5,800 من حسابه، ريال تك × 1", sr.length === 1 && sr[0].body._refund_cash_amount === 3000 && sr[0].body._refund_balance_amount === 5800
    && sr[0].body._items.length === 1 && sr[0].body._items[0].product_id === "p2" && sr[0].body._items[0].quantity === 1, JSON.stringify(sr[0]?.body));
  check("11. بعد F10 المرتجع اتفضّى لمرتجع جديد", await vis(page.getByTestId("pick-original").getByText(/اختر فاتورة البيع الأصلية/)) && !(await vis(page.getByRole("dialog"))));
  await ctx.close();

  // ---- purchase return
  const db2 = makeDb();
  const p2 = await open(browser, db2, OWNER);
  await p2.page.goto(`${BASE}/branch/${B1}/purchase-returns/new?shipment=sh1`); await settle(p2.page);
  { const r = await headerRow(p2.page, "pr-party"); check("0. صف الرأس (مرتجع شراء): المورد، السبب، التاريخ على خط واحد", oneLine(r, 3), JSON.stringify(r)); }
  const pg = p2.page;
  check("12. تبويب «مرتجع شراء | جديد» والمورد من الفاتورة", (await pg.getByTestId("doc-type-tabs").getByRole("link", { name: /مرتجع شراء \| جديد/ }).first().getAttribute("aria-current")) === "page"
    && await vis(pg.getByTestId("pr-party").getByText("كريازي")));
  await pg.getByTestId("pr-lines-table").getByRole("checkbox").first().check(); await pg.waitForTimeout(300);
  await pg.getByLabel(/كمية المرتجع — بوتاجاز دراجون/).fill("2"); await pg.waitForTimeout(300);
  check("13. ✓ دراجون × 2 = 22,000 والفلوس داخلة (المورد هيرجّع)", /22,000/.test(num(await pg.getByTestId("pr-total").innerText())) && await vis(pg.getByText("المورد هيرجّع (يدخل إلينا)")));
  await pg.getByTestId("pay-chips").getByRole("button", { name: "على حساب المورد" }).click(); await pg.waitForTimeout(300);
  let asked = "";
  pg.on("dialog", (d) => { asked = d.message(); d.accept(); }); // the screen asks before putting more on his account than we owe him
  await pg.getByTestId("save-invoice").click(); await pg.waitForTimeout(1500);
  const pr = db2.calls.filter((c) => c.rpc === "create_purchase_return");
  check("14. حفظ: كله على حساب المورد (22,000)، 2 قطعة", pr.length === 1 && pr[0].body.p_header.refund_balance_amount === 22000 && pr[0].body.p_header.refund_cash_amount === 0 && pr[0].body.p_items[0].quantity === 2, JSON.stringify(pr[0]?.body?.p_header));
  check("14b. سأل قبل ما يحط على حساب المورد أكتر من اللي علينا له", /حساب|علينا|ل/.test(asked), asked.slice(0, 80));
  await p2.ctx.close();

  const errs = db.calls.concat(db2.calls).filter((c) => c.pageerror);
  check("15. لا أخطاء في الصفحات", errs.length === 0, errs.map((e) => e.pageerror).join(" | "));
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

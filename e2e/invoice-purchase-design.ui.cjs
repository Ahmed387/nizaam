// The new purchase screen (owner design PDF 2026-12-04 «نفّذ التصميم كاملاً»): red tab, supplier / arrival / recipient,
// search → quantity → purchase price → back to search, «صنف جديد» details, shipping / admin / discount / VAT in the
// summary, «الدفع (يخرج منا)» with «المتاح», F10 save & new and F9 save (opens the purchase).
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/invoice-purchase-design.ui.cjs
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(900); };
const focusedAttr = (page, a) => page.evaluate((x) => document.activeElement?.getAttribute(x), a);
const num = (t) => t.replace(/٬/g, ",");

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/shipments/new`); await settle(page);
  const tabs = page.getByTestId("doc-type-tabs");
  check("1. تبويب «شراء | جديد» هو المختار", (await tabs.getByRole("link", { name: /شراء \| جديد/ }).first().getAttribute("aria-current")) === "page");
  check("2. المورد * وتاريخ الوصول واسم المستلم", await vis(page.getByText("المورد", { exact: true })) && await vis(page.getByText("تاريخ الوصول")) && await vis(page.getByText("المستلم", { exact: true })));
  // owner 2026-12-12: ONE header row — supplier, arrival, invoice date — same titles and boxes on one line; the recipient sits with the notes
  const row = await page.evaluate(() => {
    const h = document.querySelector('[data-testid="ship-party"] [data-doc-header]');
    if (!h) return null;
    const cells = [...h.children].map((c) => {
      const t = c.querySelector("label")?.getBoundingClientRect(); const b = c.querySelector("button[role=combobox], input")?.getBoundingClientRect();
      return { title: Math.round(t?.top ?? -1), box: Math.round(b?.top ?? -1), h: Math.round(b?.height ?? 0), font: c.querySelector("label") ? getComputedStyle(c.querySelector("label")).fontSize : "" };
    });
    const notes = document.querySelector('[data-testid="ship-notes"]')?.textContent ?? "";
    return { cells, recipientBelow: notes.includes("المستلم") };
  });
  const same = (k) => row && new Set(row.cells.map((c) => c[k])).size === 1;
  check("2ب. صف واحد: العناوين والخانات على نفس الخط وبنفس المقاس، والمستلم تحت مع الملاحظات",
    !!row && row.cells.length === 3 && same("title") && same("box") && same("h") && same("font") && row.recipientBelow, JSON.stringify(row));
  const sum = await page.getByTestId("invoice-summary").boundingBox(); const ln = await page.getByTestId("ship-lines").boundingBox();
  check("3. الملخص على الشمال", !!sum && !!ln && sum.x < ln.x);

  const search = page.getByTestId("ship-search");
  await search.fill("دراجون"); await page.waitForTimeout(300);
  check("4. نتايج البحث بسعر الشراء", await vis(page.getByTestId("ship-results").getByText("بوتاجاز دراجون")));
  await search.press("Enter"); await page.waitForTimeout(500);
  check("5. Enter → الكمية", (await focusedAttr(page, "data-line-qty")) === "0");
  await page.keyboard.type("4"); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
  check("6. Enter → سعر الشراء", (await focusedAttr(page, "data-line-price")) === "0");
  await page.keyboard.type("11000"); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
  check("7. Enter → رجع للبحث", (await focusedAttr(page, "data-testid")) === "ship-search");
  check("8. الإجمالي 44,000", /44,000/.test(num(await page.getByTestId("ship-total").innerText())));
  check("9. نقدي (الدرج) بالإجمالي + المتاح ظاهر + مكتمل", /مكتمل/.test(await page.getByTestId("pay-rest").innerText()) && await vis(page.getByText(/المتاح 480,000/)));

  await page.getByLabel("مصاريف الشحن").fill("300");
  await page.getByLabel("ضريبة القيمة المضافة").fill("14"); await page.waitForTimeout(300);
  const t2 = num(await page.getByTestId("ship-total").innerText());
  check("10. شحن 300 + ضريبة 14% (على البضاعة) = 50,460", /50,460/.test(t2), t2.replace(/\s+/g, " "));
  check("11. الدفع النقدي اتبع الإجمالي الجديد", (await page.locator("[data-pay-amount='0']").inputValue()) === "50460");

  await page.getByTestId("pay-chips").getByRole("button", { name: "فودافون كاش" }).click(); await page.waitForTimeout(300);
  check("12. فودافون: «حسابنا اللي بنحوّل منه (المتاح تبعته)»", await vis(page.getByText(/حسابنا اللي بنحوّل منه/)) && await vis(page.getByText(/المتاح 20,000/)));
  await page.getByTestId("pay-chips").getByRole("button", { name: "نقدي (الدرج)" }).click(); await page.waitForTimeout(200);

  await page.getByRole("button", { name: /صنف جديد/ }).click(); await page.waitForTimeout(400);
  check("13. «صنف جديد» بيفتح تفاصيله (الكود والماركة والموديل)", await vis(page.getByTestId("ship-line-details")) && await vis(page.getByText("الكود (SKU)")));
  await page.getByTestId("ship-line-details").getByRole("button", { name: "تم" }).click();
  await page.locator("[data-line-qty='1']").focus(); await page.keyboard.press("F8"); await page.waitForTimeout(300);
  check("14. F8 حذف السطر المحدد (الصنف الجديد الفاضي)", (await page.locator("[data-line-qty]").count()) === 1);

  await page.keyboard.press("F10"); await page.waitForTimeout(600);
  check("15. من غير مورد: مفيش حفظ", !db.calls.some((c) => c.rpc === "record_shipment_with_credit"));
  await page.locator("#ship-supplier [role=combobox]").first().click(); await page.waitForTimeout(400);
  await page.getByRole("option", { name: /كريازي/ }).first().click(); await page.waitForTimeout(400);
  await page.keyboard.press("F10"); await page.waitForTimeout(1500);
  const r1 = db.calls.filter((c) => c.rpc === "record_shipment_with_credit");
  const pays = r1[0]?.body?.p_plan?.payments ?? [];
  check("16. F10 حفظ مرة: المورد + الشحن 300 + الضريبة 14% + دفع نقدي 50,460", r1.length === 1 && r1[0].body.p_header.contact_id === "s1"
    && r1[0].body.p_header.shipping_cost === 300 && r1[0].body.p_header.vat_value === 14 && pays.length === 1 && pays[0].method === "cash" && Number(pays[0].amount) === 50460 && !("follow" in pays[0]),
    JSON.stringify(r1[0]?.body?.p_plan));
  check("17. بعد F10 الشاشة فاضية وفضلت في الشراء", (await page.locator("[data-line-qty]").count()) === 0 && page.url().endsWith("/shipments/new"));

  await search.fill("ريال"); await search.press("Enter"); await page.waitForTimeout(500);
  await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
  await page.getByTestId("pay-chips").getByRole("button", { name: "آجل", exact: true }).click(); await page.waitForTimeout(200);
  await page.locator("#ship-supplier [role=combobox]").first().click(); await page.waitForTimeout(400);
  await page.getByRole("option", { name: /كريازي/ }).first().click(); await page.waitForTimeout(300);
  await page.keyboard.press("F9"); await page.waitForTimeout(1500);
  const r2 = db.calls.filter((c) => c.rpc === "record_shipment_with_credit")[1];
  check("18. «آجل» = مفيش دفعات", !!r2 && (r2.body.p_plan.payments ?? []).length === 0 && r2.body.p_plan.paid_now === 0, JSON.stringify(r2?.body?.p_plan));
  check("19. F9 حفظ وفتح فاتورة الشراء", /\/shipments\/sh-2/.test(page.url()), page.url().replace(BASE, ""));
  await page.goto(`${BASE}/branch/${B1}/shipments/new`); await settle(page);
  await page.getByTestId("ship-search").fill("دراجون"); await page.getByTestId("ship-search").press("Enter"); await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/ipd1-purchase.png`, fullPage: false });
  await ctx.close();

  const errs = db.calls.filter((c) => c.pageerror);
  check("20. لا أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" | "));
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

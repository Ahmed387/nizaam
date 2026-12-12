// The new sale screen (owner design PDF 2026-12-04 «نفّذ التصميم كاملاً»): coloured type tabs, two columns (lines on the
// right, summary + payment fixed on the left), keyboard flow search → quantity → price → back to search, Esc cancels the
// line being added, «نقدي (الدرج)» / «آجل» / vessels, «المتبقي», F9 save (opens the invoice) and F10 save & new.
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/invoice-sale-design.ui.cjs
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(900); };
const shot = (page, n) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: false });
const focusedAttr = (page, a) => page.evaluate((x) => document.activeElement?.getAttribute(x), a);

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/sales/new`); await settle(page);
  { const r = await headerRow(page, "sale-party"); check("0. صف الرأس: العميل ثم التاريخ والوقت على خط واحد وبنفس المقاس", oneLine(r, 2), JSON.stringify(r)); }

  // ---- layout
  const tabs = page.getByTestId("doc-type-tabs");
  check("1. أربع تبويبات ملونة فوق والبيع هو المختار", (await tabs.getByRole("link").count()) === 4
    && (await tabs.getByRole("link", { name: /بيع \| جديد/ }).first().getAttribute("aria-current")) === "page");
  check("2. زرار «اختصارات» واحد فوق", (await page.getByRole("button", { name: /اختصارات/ }).count()) === 1);
  const sumBox = await page.getByTestId("invoice-summary").boundingBox();
  const linesBox = await page.getByTestId("sale-lines").boundingBox();
  check("3. الملخص على الشمال والأصناف على اليمين", !!sumBox && !!linesBox && sumBox.x < linesBox.x, `${sumBox?.x} < ${linesBox?.x}`);
  check("4. أقسام الملخص: الحساب · الإجمالي · الدفع · الحفظ", await vis(page.getByTestId("invoice-summary").getByText(/^1\s*الحساب$/)) && await vis(page.getByTestId("sale-total"))
    && await vis(page.getByText("الدفع (يدخل إلينا)")) && await vis(page.getByTestId("save-new")));

  // ---- keyboard flow
  const search = page.getByTestId("sale-search");
  await search.click(); await search.fill("دراجون"); await page.waitForTimeout(300);
  check("5. نتايج البحث في قايمة صغيرة", await vis(page.getByTestId("sale-results").getByText("بوتاجاز دراجون")));
  await search.press("Enter"); await page.waitForTimeout(700);
  check("6. Enter ضاف السطر والمؤشر راح للكمية", (await focusedAttr(page, "data-line-qty")) === "p1");
  await page.keyboard.type("2"); await page.keyboard.press("Enter"); await page.waitForTimeout(400);
  check("7. Enter من الكمية → السعر", (await focusedAttr(page, "data-line-price")) === "p1");
  await page.keyboard.type("10500"); await page.keyboard.press("Enter"); await page.waitForTimeout(400);
  check("8. Enter من السعر → رجع للبحث", (await focusedAttr(page, "data-testid")) === "sale-search");
  const totalTxt = await page.getByTestId("sale-total").innerText();
  check("9. الإجمالي 21,000 (2 × 10,500)", /21,000/.test(totalTxt.replace(/٬/g, ",")), totalTxt.replace(/\s+/g, " "));
  check("10. نقدي (الدرج) اختيار تلقائي والمتبقي 0 ✓ مكتمل", /مكتمل/.test(await page.getByTestId("pay-rest").innerText()));
  const rq = db.calls.filter((c) => c.rpc === "reserve_stock").map((c) => c.body.p_quantity);
  check("11. الكمية اتحجزت مرة لما اتأكدت (1 ثم 2) مش مع كل حرف", JSON.stringify(rq) === "[1,2]", JSON.stringify(rq));

  await search.fill("ريال"); await search.press("Enter"); await page.waitForTimeout(700);
  check("12. صنف تاني — المؤشر في كميته", (await focusedAttr(page, "data-line-qty")) === "p2");
  await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  check("13. Esc لغى الصنف اللي بتضيفه ورجع للبحث", (await page.locator("[data-line-qty]").count()) === 1 && (await focusedAttr(page, "data-testid")) === "sale-search");
  await shot(page, "isd1-sale-desktop");

  // ---- payment chips
  await page.getByTestId("pay-chips").getByRole("button", { name: "آجل", exact: true }).click(); await page.waitForTimeout(300);
  check("14. «آجل» شال الدفعات والمتبقي كله آجل + تنبيه اختيار العميل", (await page.locator("[data-testid^=pay-row-]").count()) === 0
    && /آجل/.test(await page.getByTestId("pay-rest").innerText()) && await vis(page.getByText(/اختر العميل \(F4\)/)));
  await page.getByTestId("pay-chips").getByRole("button", { name: "فودافون كاش" }).click(); await page.waitForTimeout(300);
  check("15. وعاء مباشر «فودافون كاش» ظاهر كزرار وبيفتح الرقم والمحوَّل منه", await vis(page.getByTestId("pay-row-0").getByText("فودافون كاش"))
    && await vis(page.getByText(/حسابنا اللي وصلت عليه/)) && await vis(page.getByText(/رصيد 4,210/)));
  await page.getByTestId("pay-chips").getByRole("button", { name: "نقدي (الدرج)" }).click(); await page.waitForTimeout(300);
  check("16. نقدي رجع بدل فودافون", await vis(page.getByTestId("pay-row-0").getByText("نقدي (الدرج)")) && /مكتمل/.test(await page.getByTestId("pay-rest").innerText()));
  await page.locator("[data-pay-amount='0']").fill("15000"); await page.waitForTimeout(300);
  check("17. دفع جزء → «إضافة وعاء آخر» والمتبقي 6,000 آجل", await vis(page.getByText("إضافة وعاء آخر")) && /6,000/.test(await page.getByTestId("pay-rest").innerText()));
  await page.getByText("إضافة وعاء آخر").click(); await page.waitForTimeout(300);
  check("18. السطر التاني اتضاف بالباقي 6,000 → مكتمل", (await page.locator("[data-pay-amount='1']").inputValue()) === "6000" && /مكتمل/.test(await page.getByTestId("pay-rest").innerText()));
  await page.locator("[data-testid=pay-row-1] button[aria-label='حذف الدفعة']").click();
  await page.locator("[data-pay-amount='0']").fill("21000"); await page.waitForTimeout(300);

  // ---- F10 save & new
  await page.keyboard.press("F10"); await page.waitForTimeout(1500);
  const s1 = db.calls.filter((c) => c.rpc === "process_sale_once");
  const pay = s1[0]?.body?.p_payments ?? [];
  check("19. F10 حفظ مرة واحدة بالدفع نقدي 21,000 (من غير حقول داخلية)", s1.length === 1 && pay.length === 1 && pay[0].payment_method === "cash" && Number(pay[0].amount) === 21000 && !("follow" in pay[0]), JSON.stringify(pay));
  check("20. بعد F10 الشاشة فاضية لعميل جديد وفضلت في البيع", (await page.locator("[data-line-qty]").count()) === 0 && page.url().endsWith("/sales/new"));

  // ---- F9 save opens the invoice
  await search.fill("ريال"); await search.press("Enter"); await page.waitForTimeout(700);
  await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
  check("21. فاتورة جديدة بدأت «نقدي» تلقائي تاني", /مكتمل/.test(await page.getByTestId("pay-rest").innerText()));
  await page.keyboard.press("F9"); await page.waitForTimeout(1500);
  check("22. F9 حفظ وفتح الفاتورة", /\/sales\/inv-2/.test(page.url()), page.url().replace(BASE, ""));

  // ---- shortcuts list
  await page.goto(`${BASE}/branch/${B1}/sales/new`); await settle(page);
  await page.getByRole("button", { name: /اختصارات/ }).click(); await page.waitForTimeout(400);
  const dlg = page.getByRole("dialog");
  check("23. الاختصارات: F3 / F6 / F7 / F8 / F10 «حفظ وجديد»", await vis(dlg.getByText("حفظ وجديد")) && await vis(dlg.getByText("حذف السطر المحدد")) && await vis(dlg.getByText("F7")));
  await ctx.close();

  // ---- phone
  const db2 = makeDb();
  const m = await open(browser, db2, OWNER, { width: 390, height: 844 });
  await m.page.goto(`${BASE}/branch/${B1}/sales/new`); await settle(m.page);
  check("24. الموبايل: تبويبات مختصرة (م.بيع / م.شراء)", await vis(m.page.getByText("م.بيع")) && await vis(m.page.getByText("م.شراء")));
  await m.page.getByTestId("sale-search").fill("دراجون"); await m.page.getByTestId("sale-search").press("Enter"); await m.page.waitForTimeout(700);
  check("25. الموبايل: شريط تحت فيه الإجمالي وحفظ", await vis(m.page.getByRole("button", { name: "حفظ", exact: true })));
  await shot(m.page, "isd2-sale-phone");
  await m.ctx.close();

  const errs = db.calls.concat(db2.calls).filter((c) => c.pageerror);
  check("26. لا أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" | "));
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

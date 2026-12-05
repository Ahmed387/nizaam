// «شكل الفاتورة والطباعة» (owner 2026-12-05 «اظبط كل حاجة بالفاتورة بنفسي من السيستم … اشيل أو اضيف حاجة … والخط و اية اللي
// يظهر واية اللي ميظهرش»; the A4 look «شكل بسيط و به جميع معلومات الفاتورة», both papers A4 and 80 mm).
// 1) the saved sale invoice shows the A4 paper with every part; 2) a saved layout hides / adds parts on BOTH papers;
// 3) the settings tab: switches, texts, font, paper switch and a live preview; save sends `invoice_layout`.
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/invoice-layout.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = process.env.BASE || "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "1329f6cc-0000-0000-0000-000000000001";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;

function makeDb(layout) {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "محمد طه", username: "an.ayoub98", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [],
    branches: [{ id: B1, name: "شلبى", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false, phone: "0102222222", address: "شارع الجيش" }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [],
    settings: [
      { scope: T, key: "company", value: { name: "A & N", phone: "0101111111", tax_number: "123-456-789", logo_url: "" } },
      ...(layout ? [{ scope: T, key: "invoice_layout", value: layout }] : []),
    ],
    transfer_fees: [{ payment_method: "vodafone", label: "فودافون كاش", fee_type: "fixed", fee_value: 0, is_enabled: true, kind: "transfer", show_in_payments: true }],
    invoices: [{ id: "inv1", invoice_number: "IN48386", branch_id: B1, tenant_id: T, contact_id: "c1",
      contacts: { name: "أحمد محمد", phone: "01155555555", address: null }, cashier_id: OWNER, invoice_date: "2026-12-05",
      created_at: "2026-12-05T15:40:00Z", subtotal: 9800, discount_amount: 200, discount_percent: 2, total: 9600, status: "active",
      payment_method: "cash", notes: "ضمان سنة من الوكيل", vat_amount: 0, vat_rate: 0 }],
    invoice_items: [
      { id: "ii1", invoice_id: "inv1", product_id: "p1", product_name: "موبايل X12 128GB", quantity: 1, selling_price: 9500, line_discount: 200, total: 9300 },
      { id: "ii2", invoice_id: "inv1", product_id: "p2", product_name: "جراب سيليكون", quantity: 2, selling_price: 150, line_discount: 0, total: 300 },
    ],
    products: [{ id: "p1", sku: "3569" }, { id: "p2", sku: "88" }],
    invoice_payments: [
      { id: "pay1", invoice_id: "inv1", amount: 5000, payment_method: "cash", created_at: "2026-12-05T15:40:00Z" },
      { id: "pay2", invoice_id: "inv1", amount: 4600, payment_method: "vodafone", created_at: "2026-12-05T15:40:00Z" },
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
      if (name === "branch_limit_status") return json({ limit: 3, used: 1, at_limit: false, pending: null });
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") {
        let body = null; try { body = req.postDataJSON(); } catch {}
        db.calls.push({ table, method, body });
        if (table === "settings" && body) {
          const rows = Array.isArray(body) ? body : [body];
          for (const r of rows) { db.settings = db.settings.filter((x) => x.key !== r.key); db.settings.push({ scope: T, ...r }); }
        }
        return json([]);
      }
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1200); };
const text = (loc) => loc.innerText().then((t) => t.replace(/\s+/g, " "), () => "");
const receiptText = (page) => page.evaluate(() => document.getElementById("invoice-print-area")?.textContent?.replace(/\s+/g, " ") ?? "");

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const errors = [];

  // ---- 1) the sale invoice with nothing saved: the A4 paper with every part
  const db1 = makeDb(null);
  let { ctx, page } = await open(browser, db1, OWNER);
  await page.goto(`${BASE}/branch/${B1}/sales/inv1`); await settle(page);
  const paper = page.getByTestId("invoice-a4");
  const t1 = await text(paper);
  check("1. الفاتورة بعد الحفظ = ورقة A4", await paper.isVisible().catch(() => false));
  check("2. فيها الشركة والفرع والتليفون والسجل الضريبي", /A & N/.test(t1) && /فرع شلبى/.test(t1) && /0102222222/.test(t1) && /123-456-789/.test(t1), t1.slice(0, 160));
  check("3. فيها الرقم والتاريخ والساعة", /IN48386/.test(t1) && /2026\/12\/05/.test(t1) && /05:40 م/.test(t1));
  check("4. فيها العميل وموبايله والبائع والحالة", /أحمد محمد/.test(t1) && /01155555555/.test(t1) && /محمد طه/.test(t1) && /مدفوعة بالكامل/.test(t1));
  check("5. الأصناف بالكود وعمود الخصم", /موبايل X12 128GB/.test(t1) && /كود 3569/.test(t1) && /خصم/.test(t1) && /9,300.00/.test(t1));
  check("6. الإجماليات: قبل الخصم 9,800 والخصم 200 والمطلوب 9,600 والمتبقي 0", /قبل الخصم 9,800.00/.test(t1) && /الخصم 200.00/.test(t1) && /المطلوب 9,600.00/.test(t1) && /المتبقي 0.00/.test(t1));
  check("7. الدفع: نقدي 5,000 · فودافون كاش 4,600", /نقدي 5,000.00/.test(t1) && /فودافون كاش 4,600.00/.test(t1));
  check("8. الملاحظات وسطر الشكر", /ضمان سنة من الوكيل/.test(t1) && /شكرًا لتعاملكم معنا/.test(t1));
  check("9. أزرار «طباعة A4» و«طباعة إيصال 80 مم»", await page.getByTestId("print-a4").isVisible() && await page.getByTestId("print-receipt").isVisible());
  check("10. شريط المدفوع فوق الورقة (مش جواها)", await page.getByTestId("invoice-pay-strip").isVisible() && !/ملف العميل/.test(t1));
  const r1 = await receiptText(page);
  check("11. إيصال الكاشير فيه موبايل العميل وسطر الشكر", /01155555555/.test(r1) && /شكرًا لتعاملكم معنا/.test(r1), r1.slice(0, 120));
  await page.screenshot({ path: `${OUT}/il1-invoice-a4.png`, fullPage: true });
  errors.push(...db1.calls.filter((c) => c.pageerror));
  await ctx.close();

  // ---- 2) a saved layout: phone / balance / code off on A4, the receipt keeps the phone; texts + font
  const layout = {
    a4: { show: { customer_phone: false, item_code: false, tax_number: false, thanks: true }, font: "cairo", size: "lg" },
    receipt: { show: { customer_phone: true, thanks: false }, font: "tahoma", size: "sm" },
    thanks_text: "نورتونا", return_policy_text: "الاسترجاع خلال 14 يوم بالفاتورة", extra_text: "",
  };
  const db2 = makeDb(layout);
  ({ ctx, page } = await open(browser, db2, OWNER));
  await page.goto(`${BASE}/branch/${B1}/sales/inv1`); await settle(page);
  const t2 = await text(page.getByTestId("invoice-a4"));
  check("12. A4: موبايل العميل والكود والسجل الضريبي اتشالوا", !/01155555555/.test(t2) && !/كود 3569/.test(t2) && !/123-456-789/.test(t2) && /أحمد محمد/.test(t2));
  check("13. A4: سطر الشكر الجديد وسياسة الاسترجاع", /نورتونا/.test(t2) && /الاسترجاع خلال 14 يوم بالفاتورة/.test(t2) && !/شكرًا لتعاملكم معنا/.test(t2));
  const font2 = await page.getByTestId("invoice-a4").evaluate((el) => getComputedStyle(el).fontFamily);
  check("14. A4 بخط Cairo", /Cairo/.test(font2), font2);
  const r2 = await receiptText(page);
  check("15. الكاشير ليه إعداداته: الموبايل ظاهر والشكر مقفول والسياسة ظاهرة", /01155555555/.test(r2) && !/نورتونا/.test(r2) && /الاسترجاع خلال 14 يوم/.test(r2), r2.slice(-120));
  const rfont = await page.evaluate(() => document.getElementById("invoice-print-area")?.style.getPropertyValue("--rcpt-font") ?? "");
  check("16. الكاشير بخط Tahoma وحجم صغير", /Tahoma/.test(rfont) && (await page.evaluate(() => document.getElementById("invoice-print-area")?.style.getPropertyValue("--rs"))) === "0.9", rfont);
  errors.push(...db2.calls.filter((c) => c.pageerror));
  await ctx.close();

  // ---- 3) the settings tab
  const db3 = makeDb(null);
  ({ ctx, page } = await open(browser, db3, OWNER));
  await page.goto(`${BASE}/admin/settings?tab=invoice`); await settle(page);
  const box = page.getByTestId("invoice-layout-settings");
  check("17. «شكل الفاتورة والطباعة» فيها المفاتيح والمعاينة", await box.isVisible().catch(() => false) && await box.getByTestId("invoice-a4").isVisible());
  await box.getByTestId("show-customer").click(); await page.waitForTimeout(300);
  check("18. قفل «اسم العميل» → اختفى من المعاينة فوراً", !/عميل تجريبي/.test(await text(box.getByTestId("invoice-a4"))));
  await box.getByTestId("text-thanks").fill("مع تحيات A & N"); await page.waitForTimeout(200);
  check("19. سطر الشكر بيتغير في المعاينة", /مع تحيات A & N/.test(await text(box.getByTestId("invoice-a4"))));
  await box.getByTestId("layout-font").click(); await page.getByRole("option", { name: "Cairo" }).click(); await page.waitForTimeout(300);
  const pf = await box.getByTestId("invoice-a4").evaluate((el) => getComputedStyle(el).fontFamily);
  check("20. تغيير الخط بيبان في المعاينة", /Cairo/.test(pf), pf);
  await box.getByTestId("paper-receipt").click(); await page.waitForTimeout(400);
  const rp = box.getByTestId("receipt-preview");
  check("21. ورق الكاشير ليه معاينة لوحده وإعداداته لوحده (العميل لسه ظاهر فيه)", await rp.isVisible() && /عميل تجريبي/.test(await text(rp)));
  await box.getByTestId("show-qr").click();
  await box.getByTestId("layout-save").click(); await page.waitForTimeout(1200);
  const up = db3.calls.filter((c) => c.table === "settings" && c.method === "POST").map((c) => (Array.isArray(c.body) ? c.body[0] : c.body)).find((b) => b?.key === "invoice_layout");
  check("22. الحفظ بعت invoice_layout بالاختيارات", !!up && up.value?.a4?.show?.customer === false && up.value?.a4?.font === "cairo"
    && up.value?.receipt?.show?.customer === true && up.value?.receipt?.show?.qr === false && up.value?.thanks_text === "مع تحيات A & N", JSON.stringify(up?.value ?? null).slice(0, 200));
  await page.screenshot({ path: `${OUT}/il2-settings.png`, fullPage: true });
  await box.getByTestId("layout-reset").click(); await page.waitForTimeout(300);
  await box.getByTestId("paper-a4").click(); await page.waitForTimeout(300);
  check("23. «رجّع الافتراضي» رجّع كل حاجة", /عميل تجريبي/.test(await text(box.getByTestId("invoice-a4"))) && /شكرًا لتعاملكم معنا/.test(await text(box.getByTestId("invoice-a4"))));
  errors.push(...db3.calls.filter((c) => c.pageerror));
  await ctx.close();

  check("24. لا أخطاء في الصفحات", errors.length === 0, errors.map((e) => e.pageerror).join(" | "));
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

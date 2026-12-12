// Batches 4 / 5 of «الأعمدة والصفوف» (owner 2026-12-03 «ابدا») on the real sale invoices page: ▲▼ column order, folding
// the payment-method columns into «طرق الدفع», grouping the rows by customer with counts / totals, saved layouts (kept
// after a reload) and the print preview. Same faked database as invoices-excel.ui.cjs.
// Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/table-tools-45.ui.cjs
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
const uuid = (p, i) => `${p}-0000-4000-8000-${String(i).padStart(12, "0")}`;

const CUSTOMERS = [
  { id: uuid("c0000001", 1), name: "اسامة الراعى الصالح", phone: "01000000001" },
  { id: uuid("c0000001", 2), name: "جارحي", phone: "01000000002" },
  null, // walk-in («نقدي»)
  { id: uuid("c0000001", 3), name: "المخزن الرئيسي", phone: "01000000003" },
];

/** 120 sales of one branch over October / September 2026 (three pages of 50) */
function makeInvoices() {
  const out = [];
  for (let i = 0; i < 120; i++) {
    const c = CUSTOMERS[i % 4];
    const total = (((i * 37) % 90) + 1) * 500;
    const month = i < 70 ? "10" : "09";
    const day = String((i % 28) + 1).padStart(2, "0");
    const status = i === 7 || i === 55 || i === 101 ? "cancelled" : "active";
    // every 4th fully paid at the sale («نقدي»), every 3rd half paid later, the rest open
    const paid = i % 4 === 0 ? total : i % 3 === 0 ? total / 2 : 0;
    const cash = i % 4 === 0 ? total : 0, instapay = i % 3 === 0 && i % 4 !== 0 ? total / 2 : 0;
    out.push({
      id: uuid("a0000001", i + 1), tenant_id: T, branch_id: B1, invoice_number: `IN0${5000 + i}`,
      contact_id: c ? c.id : null, contacts: c ? { name: c.name } : null,
      total, status, invoice_date: `2026-${month}-${day}T08:00:00+00:00`, created_at: `2026-${month}-${day}T08:00:00+00:00`,
      recipient_name: i % 5 === 0 ? "محمد" : null, notes: i % 6 === 0 ? "تسليم المخزن" : null,
      settle: {
        class: i % 4 === 0 ? "cash" : "credit", state: paid >= total ? "paid" : paid > 0 ? "partial" : "unpaid",
        at_sale: i % 4 === 0 ? total : 0, later_money: instapay, from_account: 0, from_return: 0,
        cash, instapay, wallet: 0, bank: 0, paid, remaining: total - paid,
      },
      __paid: paid,
    });
  }
  return out;
}

function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [],
    role_permissions: [],
    user_permissions: [],
    permission_templates: [],
    invoices: makeInvoices(),
    vouchers: makeVouchers(),
  };
}

/** 60 receipts: four payment methods, each settled one sale */
function makeVouchers() {
  const methods = ["cash", "instapay", "vodafone_cash", "bank_transfer"];
  return Array.from({ length: 60 }, (_, i) => ({
    id: uuid("b0000001", i + 1), tenant_id: T, branch_id: B1, type: "receipt", voucher_number: `RV-${String(i + 1).padStart(4, "0")}`,
    amount: (i + 1) * 250, payment_method: methods[i % 4], status: "active", source: i % 5 === 0 ? "manual" : "auto",
    voucher_date: `2026-10-${String((i % 28) + 1).padStart(2, "0")}`, created_at: `2026-10-${String((i % 28) + 1).padStart(2, "0")}T09:00:00+00:00`,
    treasury_id: uuid("d0000001", i + 1), party_name: null, description: `دفعة ${i + 1}`, recipient_name: null,
    voucher_categories: { name: "تحصيل من عميل", system_key: "customer_payment" }, party_type: "customer", flow_class: "customer",
  }));
}

/** the PostgREST filters this screen uses: eq / neq / gte / lte / in / is, offset + limit, count */
function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "or"].includes(k) || k.includes(".")) continue;
    const m = /^(eq|neq|gte|lte|gt|lt|is|in)\.(.*)$/.exec(v);
    if (!m) continue;
    const [, op, raw] = m;
    rows = rows.filter((r) => {
      const x = r[k];
      if (op === "eq") return x === undefined || String(x) === raw;
      if (op === "neq") return String(x) !== raw;
      if (op === "is") return raw === "null" ? x === null || x === undefined : String(x) === raw;
      if (op === "in") return raw.replace(/[()]/g, "").split(",").includes(String(x));
      const a = String(x ?? ""), b = raw;
      return op === "gte" ? a >= b : op === "lte" ? a <= b : op === "gt" ? a > b : a < b;
    });
  }
  return rows;
}

async function open(browser, db, me) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ar-EG", acceptDownloads: true });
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
      db.calls.push({ rpc: name, n: Array.isArray(body.p_ids) ? body.p_ids.length : undefined });
      if (name === "treasury_row_links") {
        return json((body.p_ids || []).map((tid) => {
          const v = db.vouchers.find((x) => x.treasury_id === tid);
          const n = v ? Number(v.voucher_number.slice(3)) : 0;
          return { id: tid, account_name: n % 2 ? "اسامة الراعى الصالح" : "جارحي", contact_id: null, src_type: "sale", src_id: uuid("a0000001", n), src_number: `IN0${5000 + n}` };
        }));
      }
      if (name === "voucher_money_split") {
        return json((body.p_ids || []).map((id) => {
          const v = db.vouchers.find((x) => x.id === id);
          return { voucher_id: id, in_ledger: true, allocated: v ? v.amount : 0, on_account: 0, docs: "IN05001" };
        }));
      }
      if (name === "ledger_document_status") {
        return json((body.p_ids || []).map((id) => {
          const x = db.invoices.find((r) => r.id === id);
          if (!x) return null;
          const paid = x.__paid;
          return { doc_id: id, total: x.total, paid, paid_money: paid, paid_by_returns: 0, paid_from_other_branches: 0, remaining: x.total - paid, state: paid >= x.total ? "paid" : paid > 0 ? "partial" : "credit" };
        }).filter(Boolean));
      }
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { db.calls.push({ table, method }); return json([]); }
      db.calls.push({ table, get: url.search.slice(0, 160) });
      let rows = filt(db[table] ?? [], url);
      if (table === "invoices") rows = [...rows].sort((a, b) => (a.invoice_date < b.invoice_date ? 1 : a.invoice_date > b.invoice_date ? -1 : a.id < b.id ? -1 : 1));
      if (table === "vouchers") rows = [...rows].sort((a, b) => (a.voucher_date < b.voucher_date ? 1 : a.voucher_date > b.voucher_date ? -1 : a.id < b.id ? -1 : 1));
      const total = rows.length;
      const off = Number(url.searchParams.get("offset") ?? 0), lim = url.searchParams.get("limit");
      if (lim !== null) rows = rows.slice(off, off + Number(lim));
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      const end = rows.length ? off + rows.length - 1 : 0;
      // the real API lets the page read the count (Content-Range) across origins
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `${off}-${end}/${total}`, "access-control-allow-origin": "*", "access-control-expose-headers": "Content-Range" }, body: JSON.stringify(rows) });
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
const shot = async (page, n) => { await page.evaluate(() => { const t = document.querySelector("[data-cols-host]"); if (t) { t.scrollIntoView({ block: "start" }); window.scrollBy(0, -70); } }); await page.waitForTimeout(150); await page.screenshot({ path: `${OUT}/${n}.png`, fullPage: false }); };
const num = (s) => Number(String(s).replace(/[^\d.-]/g, ""));
const fmt = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });


// the lists open on the current month; the fixture rows are of Sep / Oct → show every period
async function allPeriods(page) { const b = page.getByRole("button", { name: "مسح الكل" }); if (await b.first().isVisible().catch(() => false)) { await b.first().click(); await page.waitForTimeout(800); } }

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/invoices?tab=sale`); await settle(page); await allPeriods(page);
  const table = page.locator("table").filter({ has: page.getByRole("columnheader", { name: /العميل/ }) }).first();
  const heads = () => table.evaluate((t) => Array.from(t.querySelectorAll(":scope > thead > tr:last-child > th")).filter((th) => getComputedStyle(th).display !== "none").map((th) => th.dataset.xfCol || ""));
  const menuBtn = table.locator("xpath=preceding-sibling::*[@data-cols-host][1]").getByTestId("cols-button");
  const openMenu = async () => { if (!(await vis(page.getByTestId("cols-menu")))) await menuBtn.click(); await page.waitForTimeout(250); };
  const tab = async (id) => { await openMenu(); await page.getByTestId(`cols-tab-${id}`).click(); await page.waitForTimeout(200); };
  const before = await heads();
  check("الجدول اتفتح بأعمدته", before.length > 6, before.join(","));

  // ---- ١. ترتيب الأعمدة من القائمة
  await tab("columns");
  const amtIdx = before.indexOf("total");
  await page.getByTestId("col-up-المبلغ").click(); await page.waitForTimeout(300);
  const after1 = await heads();
  check("١. ▲ نقل «المبلغ» خطوة لليمين", after1.indexOf("total") === amtIdx - 1, `${amtIdx} → ${after1.indexOf("total")}`);
  await shot(page, "t45-1-order");
  await page.getByTestId("cols-reset-order").click(); await page.waitForTimeout(300);
  check("١. «أعد ترتيب الأعمدة الأصلي» رجّعه", JSON.stringify(await heads()) === JSON.stringify(before));

  // ---- ٢. طي طرق الدفع
  const payKeys = before.filter((k) => /^__b_(cash|instapay|wallet|bank)$/.test(k));
  check("٢. أعمدة الدفع الأربعة موجودة", payKeys.length === 4, payKeys.join(","));
  await page.getByTestId("cols-fold-pay").click(); await page.waitForTimeout(400);
  const folded = await heads();
  check("٢. اتطووا في عمود واحد «طرق الدفع»", folded.includes("__fold_pay") && !folded.some((k) => payKeys.includes(k)), folded.join(","));
  const cellTxt = await table.locator(":scope > tbody > tr:not([hidden])").first().locator("[data-fold-cell]").innerText();
  check("٢. الخلية بتعرض اللي فيه قيمة بس", /نقدي|انستاباي|—/.test(cellTxt) && !/محفظة\s*—/.test(cellTxt), cellTxt.replace(/\s+/g, " "));
  await page.keyboard.press("Escape");
  await shot(page, "t45-2-fold");

  // ---- ٤. تجميع الصفوف حسب العميل
  await tab("rows");
  await page.getByTestId("cols-group-by").selectOption({ label: "العميل" }); await page.waitForTimeout(800);
  const groups = await table.evaluate((t) => Array.from(t.querySelectorAll(":scope > tbody[data-dt-ghead] td")).map((td) => td.innerText.replace(/\s+/g, " ").trim()));
  const rowsIn = await table.evaluate((t) => Array.from(t.querySelectorAll(":scope > tbody[data-dt-gbody]")).map((b) => b.rows.length));
  check("٤. الصفوف اتجمعت حسب العميل (كل مجموعة بعنوانها وعددها)", groups.length >= 2 && groups.every((g) => /صف/.test(g)), groups.join(" | "));
  check("٤. مجموع صفوف المجموعات = صفوف الصفحة", rowsIn.reduce((a, b) => a + b, 0) === 50, rowsIn.join("+"));
  check("٤. عنوان المجموعة فيه إجمالي المبلغ", groups.some((g) => /المبلغ [\d,]+/.test(g)), groups[0] || "");
  await page.keyboard.press("Escape");
  await shot(page, "t45-4-group");
  await table.getByTestId("dt-group-toggle").first().click(); await page.waitForTimeout(300);
  const hiddenRows = await table.evaluate((t) => { const b = t.querySelector(":scope > tbody[data-dt-gbody]"); return b ? Array.from(b.rows).every((r) => getComputedStyle(r).display === "none") : false; });
  check("٤. قفل المجموعة الأولى خبّى صفوفها وفضل عنوانها", hiddenRows);
  await shot(page, "t45-4-group-closed");

  // ---- ٣. حفظ تخطيط
  await tab("layouts");
  await page.getByTestId("cols-layout-name").fill("مراجعة آخر اليوم");
  await page.getByTestId("cols-layout-save").click(); await page.waitForTimeout(200);
  check("٣. التخطيط اتحفظ ومتعلّم عليه", (await page.getByTestId("cols-layout-مراجعة آخر اليوم").getAttribute("aria-pressed")) === "true");
  await shot(page, "t45-3-layouts");
  // undo everything by hand
  await tab("rows"); await page.getByTestId("cols-group-by").selectOption(""); await page.waitForTimeout(300);
  await tab("columns"); await page.getByTestId("cols-fold-pay").click(); await page.waitForTimeout(300);
  check("٣. بعد الرجوع: مفيش تجميع ولا طي", (await table.locator(":scope > tbody[data-dt-ghead]").count()) === 0 && !(await heads()).includes("__fold_pay"));
  await tab("layouts");
  await page.getByTestId("cols-layout-مراجعة آخر اليوم").click(); await page.waitForTimeout(900);
  check("٣. تطبيق التخطيط رجّع الطي والتجميع", (await heads()).includes("__fold_pay") && (await table.locator(":scope > tbody[data-dt-ghead]").count()) >= 2);
  await page.keyboard.press("Escape");
  await page.reload(); await settle(page); await allPeriods(page);
  check("٣. بعد إعادة فتح الصفحة: زي ما هو", (await heads()).includes("__fold_pay") && (await table.locator(":scope > tbody[data-dt-ghead]").count()) >= 2);

  // ---- ٥. معاينة الطباعة
  await openMenu();
  await page.getByTestId("cols-print-preview").click(); await page.waitForTimeout(1500);
  const info = await page.getByTestId("pv-info").innerText();
  const pvHeads = await page.frameLocator('iframe[title="معاينة الطباعة"]').locator("thead th").allInnerTexts();
  check("٥. المعاينة اتفتحت بعدد الصفحات", /\d+ (صفحة|صفحات)/.test(info), info);
  check("٥. من غير ✓ ولا «إجراءات»، وفيها «طرق الدفع»", !pvHeads.some((h) => /إجراء/.test(h)) && pvHeads.some((h) => /طرق الدفع/.test(h)) && !pvHeads.some((h) => h.trim() === ""), pvHeads.join(" | ").replace(/\s+/g, " "));
  await shot(page, "t45-5-preview");
  await page.getByTestId("pv-landscape").click(); await page.waitForTimeout(1200);
  check("٥. عرضي بيغيّر عدد الصفحات أو يحافظ عليه", /\d+ (صفحة|صفحات)/.test(await page.getByTestId("pv-info").innerText()), await page.getByTestId("pv-info").innerText());
  await shot(page, "t45-5-preview-landscape");
  await page.getByTestId("pv-close").click();

  const errs = db.calls.filter((c) => c.pageerror);
  check("مفيش أخطاء في الصفحة", !errs.length, errs.map((x) => x.pageerror).join(" | "));
  await ctx.close(); await browser.close();
  console.log(results.join("\n"));
})();

// UI test of the contact file (owner 2026-12-13 «نفذ»): ONE top card (balance, branch chips, four figures, a line of extras),
// «تحصيل» / «سداد» on the page, empty details as «+ إضافة», and the tabs of the movements — كل الحركات · المقبوضات ·
// المدفوعات · فواتير بيع · فواتير شراء · مرتجع بيع · مرتجع شراء · أخرى — with counts, «المبلغ» instead of the balance,
// the ONE unified filter under every tab. Harness = e2e/unified-filters.ui.cjs (database faked in the browser).
// Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/contact-file.ui.cjs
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
      recipient_name: i < 6 ? (i % 2 ? "ا/محمود علاء ضيف" : "احمد ناصر") : i % 5 === 0 ? "محمد" : null,
      invoice_items: [{ product_name: i < 6 && i % 2 ? "سخان اوليمبيك 50 لتر" : "ثلاجة توشيبا 16 قدم" }], payment_method: "cash", notes: i % 6 === 0 ? "تسليم المخزن" : null,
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


const CONTACT = "c0000001-0000-4000-8000-000000000001";
const PRODUCT = "e0000001-0000-4000-8000-000000000001";
const CASHIER = "f0000001-0000-4000-8000-000000000001";
/** 40 till rows: income / expense alternate, recorded by the owner or the cashier */
function makeTreasury() {
  return Array.from({ length: 40 }, (_, i) => ({
    id: uuid("d1000001", i + 1), tenant_id: T, branch_id: B1, type: i % 2 ? "expense" : "income", amount: (i + 1) * 100,
    payment_method: i % 3 ? "cash" : "instapay", category: "other", description: i % 4 ? `حركة ${i + 1}` : `مصاريف كهربا ${i + 1}`,
    transaction_date: `2026-11-${String((i % 15) + 1).padStart(2, "0")}`, created_at: `2026-11-${String((i % 15) + 1).padStart(2, "0")}T09:00:00+00:00`,
    created_by: i % 2 ? CASHIER : OWNER, reference_number: null, reference_id: null, voucher_id: null,
  }));
}
/** the contact file: «المخزن الرئيسي»-like account, both sides: 2 receipts, 3 payments, 2 sales, 3 purchases, 1 sale return,
 * 2 purchase returns, 1 opening line («أخرى») — 14 movements; running balance as the ledger gives it */
const MIX = [
  ["contacts", "رصيد أول المدة", 0, 2097981.55], ["shipments", "فاتورة شراء", 0, 33100], ["vouchers", "سداد للمورد", 25000, 0],
  ["invoices", "فاتورة بيع", 18000, 0], ["shipments", "فاتورة شراء", 0, 73040], ["purchase_returns", "مرتجع شراء (خصم من المديونية)", 8150, 0],
  ["vouchers", "سداد للمورد", 10000, 0], ["returns", "مرتجع بيع", 0, 5200], ["vouchers", "تحصيل من العميل", 0, 3000],
  ["shipments", "فاتورة شراء", 0, 10400], ["invoices", "فاتورة بيع", 9000, 0], ["purchase_returns", "مرتجع شراء (خصم من المديونية)", 1200, 0],
  ["vouchers", "سداد للمورد", 4000, 0], ["vouchers", "استرداد من المورد", 0, 12000],
];
function contactLines() {
  let bal = 0;
  return MIX.map(([t, type, debit, credit], i) => {
    bal += debit - credit;
    const pfx = { contacts: "", shipments: "PO", vouchers: debit ? "PV-" : "RV-", invoices: "IN", purchase_returns: "PR", returns: "SR" }[t];
    return { line_no: i + 1, line_date: `2026-12-${String(i + 1).padStart(2, "0")}`, line_time: "10:00:00", reference: t === "contacts" ? null : `${pfx}${9000 + i}`,
      line_type: type, debit, credit, balance: bal, notes: i === 1 ? "من سجل شلبى: فاتورة بيع 8652" : null,
      src_table: t, src_id: t === "contacts" ? null : uuid("a0000001", i + 1), branch_id: B1, branch_name: "معرض سكة تلة" };
  });
}
function productLines() {
  return Array.from({ length: 6 }, (_, i) => ({
    line_no: i + 1, line_date: `2026-11-0${i + 1}`, line_time: "10:00:00", kind: "فاتورة بيع", doc_number: `IN0${5000 + i}`,
    contact_name: i % 2 ? "جارحي" : "اسامة الراعى الصالح", qty_in: 0, qty_out: 1, balance: 10 - i, unit_price: 18000,
    src_table: "invoices", src_id: uuid("a0000001", i + 1), branch_id: B1, branch_name: "معرض سكة تلة",
  }));
}

function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }, { id: CASHIER, name: "ا/محمود علاء ضيف", username: "cashier1", tenant_id: T, is_active: true }],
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
    treasury: makeTreasury(),
    contacts: [{ id: CONTACT, name: "اسامة الراعى الصالح", phone: "01000000001", type: "customer", branch_id: B1, tenant_id: T, opening_balance: 0 }],
    products: [
      { id: PRODUCT, name: "ثلاجة توشيبا 16 قدم", sku: "1001", branch_id: B1, tenant_id: T, quantity: 3, avg_cost: 15000, cost_price: 15000, selling_price: 18000, low_stock_alert: 1, initial_stock_date: "2026-01-01" },
      { id: uuid("e0000001", 2), name: "سخان اوليمبيك 50 لتر", sku: "1002", branch_id: B1, tenant_id: T, quantity: 5, avg_cost: 4000, cost_price: 4000, selling_price: 5200, low_stock_alert: 1, initial_stock_date: "2026-01-01" },
      { id: uuid("e0000001", 3), name: "غسالة فريش 8 ك", sku: "1003", branch_id: B1, tenant_id: T, quantity: 2, avg_cost: 9000, cost_price: 9000, selling_price: 11500, low_stock_alert: 1, initial_stock_date: "2026-01-01" },
    ],
    profiles_extra: [],
    stock_adjustments: [
      { id: uuid("e1000001", 1), branch_id: B1, tenant_id: T, adjustment_number: "ADJ-0001", reason: "كسر", notes: "اتكسرت في النقل", created_at: "2026-11-02T10:00:00+00:00", created_by: OWNER, stock_adjustment_items: [{ product_name: "ثلاجة توشيبا 16 قدم" }] },
      { id: uuid("e1000001", 2), branch_id: B1, tenant_id: T, adjustment_number: "ADJ-0002", reason: "عجز جرد", notes: null, created_at: "2026-11-05T10:00:00+00:00", created_by: CASHIER, stock_adjustment_items: [{ product_name: "سخان اوليمبيك 50 لتر" }] },
    ],
    inventory_sessions: [
      { id: uuid("e2000001", 1), branch_id: B1, tenant_id: T, status: "closed", notes: null, created_at: "2026-11-03T10:00:00+00:00", created_by: OWNER, branches: { name: "معرض سكة تلة" },
        inventory_session_items: [{ product_name: "ثلاجة توشيبا 16 قدم", product_code: "1001", unit_cost: 15000 }] },
      { id: uuid("e2000001", 2), branch_id: B1, tenant_id: T, status: "counting", notes: null, created_at: "2026-11-06T10:00:00+00:00", created_by: CASHIER, branches: { name: "معرض سكة تلة" },
        inventory_session_items: [{ product_name: "سخان اوليمبيك 50 لتر", product_code: "1002", unit_cost: 4000 }] },
    ],
    vessel_transfers: Array.from({ length: 4 }, (_, i) => ({ id: uuid("e3000001", i + 1), tenant_id: T, branch_id: B1, doc_number: `VT0000${i + 1}`,
      from_method: "cash", to_method: i % 2 ? "instapay" : "bank", amount: (i + 1) * 1000, fee_amount: 0, transfer_date: `2026-11-0${i + 1}`,
      notes: i === 3 ? "تحويل للبنك الأهلي" : null, status: "active", created_by: i % 2 ? CASHIER : OWNER, created_at: `2026-11-0${i + 1}T10:00:00+00:00` })),
    treasury_transfers: Array.from({ length: 4 }, (_, i) => ({ id: uuid("e4000001", i + 1), tenant_id: T, from_branch_id: i % 2 ? "b2000000-0000-0000-0000-000000000002" : B1,
      to_branch_id: i % 2 ? B1 : "b2000000-0000-0000-0000-000000000002", amount: (i + 1) * 2000, payment_method: "cash", fee_amount: 0, reference_number: `TT-${i + 1}`,
      reason: "تمويل", created_at: `2026-11-0${i + 1}T10:00:00+00:00`, transferred_by: i < 2 ? OWNER : CASHIER, acknowledged_at: i === 0 ? "2026-11-01T12:00:00+00:00" : null,
      rejected_at: null, returned_amount: 0, from_branch: { name: i % 2 ? "معرض شلبى" : "معرض سكة تلة" }, to_branch: { name: i % 2 ? "معرض سكة تلة" : "معرض شلبى" } })),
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
  // owner 2026-11-30: the filter starts closed (search pill + arrow) — these checks work on the open filter, so open each once
  await page.addInitScript(() => { const seen = new WeakSet(); setInterval(() => document.querySelectorAll('[data-testid="uf-toggle"][aria-expanded="false"]').forEach((b) => { if (!seen.has(b)) { seen.add(b); b.click(); } }), 100); });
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
      if (name === "branch_doc_users") return json([{ id: OWNER, name: "احمد ناصر" }, { id: CASHIER, name: "ا/محمود علاء ضيف" }]);
      if (name === "contact_account_movements") return json(contactLines());
      if (name === "ledger_contact_overview") return json({ contact: { id: CONTACT, name: "المخزن الرئيسي", type: "both", phone: null, contact_person: null, address: null, branch_id: B1,
        notes: "من سهل — سكة (رصيد 1/1: 2,081,606.62) — الموجب علينا والسالب له", branches: [{ id: B1, name: "معرض سكة تلة" }] },
        customer: { balance: 27000, debit: 27000, credit: 0 }, supplier: { balance: 1472363.2, debit: 0, credit: 1472363.2 } });
      if (name === "product_document_movements") return json(productLines());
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
      db.calls.push({ table, get: decodeURIComponent(url.search) });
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
const shot = (page, n) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: false });
const panel = (page) => page.locator("form[data-unified-filters]").first();

async function common(page, name) {
  const p = panel(page);
  await p.waitFor({ timeout: 15000 });
  check(`${name}: الفلتر الموحد ظاهر`, await vis(p));
  check(`${name}: زرار «بحث» و«مسح الفلتر»`, await vis(p.getByRole("button", { name: /^بحث$/ })) && await vis(p.getByRole("button", { name: "مسح الفلتر" })));
  // period list
  await p.getByRole("combobox", { name: "الفترة" }).click();
  const opts = await page.getByRole("option").allInnerTexts();
  const want = ["اليوم", "الأمس", "الأسبوع الحالي", "الأسبوع السابق", "الأسبوع الأسبق", "الشهر الحالي", "الشهر السابق", "الشهر الأسبق", "العام الحالي", "العام السابق", "العام الأسبق", "بداية العام الحالي", "بداية العام السابق", "نهاية العام السابق"];
  check(`${name}: قايمة الفترة (14 اختيار)`, want.every((w) => opts.some((o) => o.trim() === w)), opts.join("،"));
  await page.getByRole("option", { name: "العام السابق", exact: true }).click();
  const from = await p.locator('input[type="date"]').nth(0).inputValue(), to = await p.locator('input[type="date"]').nth(1).inputValue();
  check(`${name}: «العام السابق» ملا من / إلى`, from.endsWith("-01-01") && to.endsWith("-12-31") && from.slice(0, 4) === to.slice(0, 4), `${from} → ${to}`);
  check(`${name}: زرار البحث بيبيّن إن فيه تغيير مستني`, ((await p.getByRole("button", { name: /^بحث$/ }).getAttribute("title")) || "").includes("لم تُطبَّق"));
  // clear
  await p.getByRole("button", { name: "مسح الفلتر" }).click(); await settle(page);
  check(`${name}: «مسح الفلتر» فضّى التاريخ`, (await p.locator('input[type="date"]').nth(0).inputValue()) === "");
  return p;
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { page } = await open(browser, db, OWNER);

  // the page
  await page.goto(`${BASE}/branch/${B1}/contacts/${CONTACT}`); await settle(page);
  const sum = page.getByTestId("contact-summary");
  check("كارت واحد فوق (الرصيد + الفروع + الأرقام)", await vis(sum) && await vis(sum.getByTestId("account-balance")) && await vis(sum.getByTestId("contact-scope")) && await vis(sum.getByTestId("contact-stats")));
  const bal = (await sum.getByTestId("account-balance").innerText()).replace(/\s+/g, " ");
  check("الرصيد 1,445,363.20 دائن — علينا له", /1,445,363\.20/.test(bal) && /دائن — علينا له/.test(bal), bal);
  const stat = async (k) => (await page.getByTestId(`cs-${k}`).innerText()).replace(/\s+/g, " ");
  check("كارت المبيعات 27,000 · 2 فاتورة", /27,000/.test(await stat("sales")) && /2 فاتورة/.test(await stat("sales")), await stat("sales"));
  check("كارت المقبوضات 15,000 · 2 سند", /15,000/.test(await stat("receipts")) && /2 سند/.test(await stat("receipts")), await stat("receipts"));
  check("كارت المشتريات 116,540 · 3 فاتورة", /116,540/.test(await stat("purchases")) && /3 فاتورة/.test(await stat("purchases")), await stat("purchases"));
  check("كارت المدفوعات 39,000 · 3 سند", /39,000/.test(await stat("payments")) && /3 سند/.test(await stat("payments")), await stat("payments"));
  const foot = (await page.getByTestId("contact-footer").innerText()).replace(/\s+/g, " ");
  check("سطر تحت: الملاحظة + آخر حركة RV-9013", /من سهل/.test(foot) && /آخر حركة/.test(foot) && /RV-9013/.test(foot), foot.slice(0, 200));
  const info = (await page.getByTestId("contact-info").innerText()).replace(/\s+/g, " ");
  check("الخانات الفاضية «+ إضافة» مش شُرط", /\+ اسم المسؤول/.test(info) && /\+ رقم الموبايل/.test(info) && /\+ العنوان/.test(info) && !/—/.test(info), info);
  check("«تحصيل» و«سداد» برّه قايمة الإجراءات", await vis(page.getByTestId("contact-collect")) && await vis(page.getByTestId("contact-pay")));
  await page.screenshot({ path: `${OUT}/cf-1-all.png`, fullPage: true });

  // tabs
  const cnt = async (k) => (await page.getByTestId(`mt-count-${k}`).innerText()).trim();
  const want = { all: "14", receipts: "2", payments: "3", sales: "2", purchases: "3", sale_returns: "1", purchase_returns: "2", other: "1" };
  const got = {}; for (const k of Object.keys(want)) got[k] = await cnt(k).catch(() => "?");
  check("8 تابات بعددها", JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  const head = async () => (await page.locator('[data-testid="account-movements"] thead').first().innerText()).replace(/\s+/g, " ");
  check("«كل الحركات»: لنا / علينا / الرصيد", /لنا/.test(await head()) && /علينا/.test(await head()) && /الرصيد الحالى/.test(await head()), await head());
  const tot = async () => (await page.getByTestId("move-totals").innerText()).replace(/\s+/g, " ");
  check("«كل الحركات»: لنا / علينا والعدد 14", /لنا/.test(await tot()) && /14/.test(await tot()), await tot());

  await page.getByTestId("mt-purchases").click(); await settle(page);
  check("تاب «فواتير شراء» اتفتح وحفظ في الرابط", /mt=purchases/.test(page.url()), page.url());
  const rowsP = page.locator('[data-testid="account-movements"] tbody tr');
  const txP = (await rowsP.allInnerTexts()).join(" | ");
  check("«فواتير شراء»: 3 صفوف بس (PO)", (await rowsP.count()) === 3 && !/RV-|PV-|IN9/.test(txP), `${await rowsP.count()} — ${txP.slice(0, 160)}`);
  check("«فواتير شراء»: عمود «المبلغ» ومفيش رصيد", /المبلغ/.test(await head()) && !/الرصيد الحالى/.test(await head()) && !/علينا/.test(await head()), await head());
  check("«فواتير شراء»: الإجمالي 116,540 والعدد 3", /116,540/.test(await tot()) && /3 فاتورة/.test(await tot()), await tot());
  check("الفلتر الموحد نفسه تحت التاب", await vis(page.locator('[data-testid="account-movements"] form[data-unified-filters]')));
  await page.screenshot({ path: `${OUT}/cf-2-purchases.png`, fullPage: true });

  await page.getByTestId("mt-receipts").click(); await settle(page);
  check("«المقبوضات»: سندين RV بس", (await rowsP.count()) === 2 && /RV-9008/.test((await rowsP.allInnerTexts()).join(" ")), (await rowsP.allInnerTexts()).join(" | ").slice(0, 160));
  await page.getByTestId("mt-other").click(); await settle(page);
  check("«أخرى»: رصيد أول المدة", (await rowsP.count()) === 1 && /رصيد أول المدة/.test(await rowsP.first().innerText()));

  // a card opens its tab
  await page.getByTestId("cs-payments").click(); await settle(page);
  check("الضغط على كارت «المدفوعات» يفتح تابه", /mt=payments/.test(page.url()) && (await rowsP.count()) === 3, page.url());

  // the search works inside a tab and the counts follow it
  const mvp = page.locator('[data-testid="account-movements"] form[data-unified-filters]');
  await page.getByTestId("mt-all").click(); await settle(page);
  await mvp.getByPlaceholder(/رقم المستند أو اسم الصنف/).fill("PV-9012");
  await mvp.getByRole("button", { name: /^بحث$/ }).click(); await settle(page);
  check("البحث: العدادات بتتبع البحث (المدفوعات 1)", (await cnt("payments")) === "1" && (await cnt("purchases")) === "0", `${await cnt("payments")} / ${await cnt("purchases")}`);
  check("البحث مابيغيرش كروت فوق", /39,000/.test(await stat("payments")));
  await mvp.getByRole("button", { name: "مسح الفلتر" }).click(); await settle(page);

  // reload keeps the tab
  await page.getByTestId("mt-sale_returns").click(); await settle(page);
  await page.reload(); await settle(page);
  check("بعد إعادة التحميل فاضل على «مرتجع بيع»", (await page.getByTestId("mt-sale_returns").getAttribute("data-state")) === "active" && (await rowsP.count()) === 1);

  const errs = db.calls.filter((c) => c.pageerror);
  check("مفيش أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" | ").slice(0, 300));
  const writes = db.calls.filter((c) => c.method && c.table !== "user_presence");
  check("مفيش حاجة اتحفظت", writes.length === 0, JSON.stringify(writes).slice(0, 200));
  console.log(results.join("\n"));
  console.log(`pass=${results.filter((r) => r.startsWith("✅")).length} fail=${results.filter((r) => r.startsWith("❌")).length}`);
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

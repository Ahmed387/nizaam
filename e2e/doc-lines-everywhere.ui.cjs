// Owner 2026-12-04: the arrow next to a document number opens its lines with the SAME 8-column sub-table everywhere
// (# · تحديد · الصنف · الكمية · الربح · الكمية المتاحة بعد · السعر · الإجمالي) — here the contact file and the item page;
// no profit column on a purchase; a voucher has no arrow; ticking lines shows their sum. Harness from unified-filters.
// Run: build + vite preview :4173, then node e2e/doc-lines-everywhere.ui.cjs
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
/** the contact file: 6 invoices of this account, 3 with a fridge, 3 with a heater */
function contactLines() {
  return [{ line_no: 7, line_date: "2026-11-07", line_time: "11:00:00", reference: "PO09001", line_type: "فاتورة شراء", debit: 0, credit: 5000, balance: 16000, notes: null,
    src_table: "shipments", src_id: "51000001-0000-4000-8000-000000000001", branch_id: B1, branch_name: "معرض سكة تلة" },
  { line_no: 8, line_date: "2026-11-08", line_time: "12:00:00", reference: "RV-0001", line_type: "سند قبض", debit: 0, credit: 1000, balance: 15000, notes: null,
    src_table: "vouchers", src_id: "b0000001-0000-4000-8000-000000000001", branch_id: B1, branch_name: "معرض سكة تلة" }].concat(Array.from({ length: 6 }, (_, i) => ({
    line_no: i + 1, line_date: `2026-11-0${i + 1}`, line_time: "10:00:00", reference: `IN0${5000 + i}`, line_type: "فاتورة بيع",
    debit: (i + 1) * 1000, credit: 0, balance: (i + 1) * 1000, notes: i === 2 ? "تسليم يوم الخميس" : null,
    src_table: "invoices", src_id: uuid("a0000001", i + 1), branch_id: B1, branch_name: "معرض سكة تلة",
  })));
}
function productLines() {
  return Array.from({ length: 6 }, (_, i) => ({
    line_no: i + 1, line_date: `2026-11-0${i + 1}`, line_time: "10:00:00", kind: "فاتورة بيع", doc_number: `IN0${5000 + i}`,
    contact_name: i % 2 ? "جارحي" : "اسامة الراعى الصالح", qty_in: 0, qty_out: 1, balance: 10 - i, unit_price: 5600,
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
      { id: PRODUCT, name: "شاشة 32 فريش 32LH223", sku: "1520", branch_id: B1, tenant_id: T, quantity: 3, avg_cost: 5600, cost_price: 5600, selling_price: 5600, low_stock_alert: 1, initial_stock_date: "2026-01-01" },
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
      if (name === "ledger_contact_overview") return json({ contact: { id: CONTACT, name: "اسامة الراعى الصالح", type: "customer", phone: "01000000001" }, customer: { balance: 21000, debit: 21000, credit: 0 }, supplier: null });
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
const heads = (loc) => loc.locator("thead th").allInnerTexts().then((t) => t.map((x) => x.replace(/\s+/g, " ").trim()));

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const INV = uuid("a0000001", 1), SHIP = "51000001-0000-4000-8000-000000000001";
  db.invoice_items = [
    // IN47513 (owner 2026-12-10): listed 5,600, sold 5,589.30 after its share of the 350 discount, cost on 1/9 = 5,754.78
    { id: "ii1", invoice_id: INV, product_id: PRODUCT, product_name: "شاشة 32 فريش 32LH223", quantity: 1, final_price: 5600, selling_price: 5600, total: 5589.3, unit_cost_at_sale: 5754.7834 },
    { id: "ii2", invoice_id: INV, product_id: "p-x", product_name: "بوتاجاز ريال تك دراجون", quantity: 2, final_price: 5400, selling_price: 5400, total: 10800, unit_cost_at_sale: 5000 },
  ];
  db.shipment_items = [{ id: "si1", shipment_id: SHIP, product_id: PRODUCT, product_name: "بوتاجاز ريال تك بلس", quantity: 3, cost_price: 7000, total: 21000 }];
  db.stock_movements = [
    { reference_id: INV, product_id: PRODUCT, balance_after: 4, created_at: "2026-11-01T10:00:00Z" },
    { reference_id: INV, product_id: "p-x", balance_after: 9, created_at: "2026-11-01T10:00:00Z" },
    { reference_id: SHIP, product_id: PRODUCT, balance_after: 7, created_at: "2026-11-07T10:00:00Z" },
  ];
  const { page } = await open(browser, db, OWNER);

  // ===== contact file
  await page.goto(`${BASE}/branch/${B1}/contacts/${CONTACT}`); await settle(page);
  const mv = page.locator('[data-testid="account-movements"]');
  const rowOf = (ref) => mv.locator("tbody tr", { hasText: ref }).first();
  check("ملف العميل: سهم جنب رقم الفاتورة", await vis(rowOf("IN05000").getByRole("button", { name: "عرض أصناف المستند" })));
  check("ملف العميل: مفيش سهم على السند", !(await vis(rowOf("RV-0001").getByRole("button", { name: "عرض أصناف المستند" }))));
  await rowOf("IN05000").getByRole("button", { name: "عرض أصناف المستند" }).click(); await settle(page);
  const panel = page.locator('[data-testid="doc-lines-panel"]').first();
  const h = await heads(panel);
  check("فاتورة بيع: الأعمدة بالترتيب (بعد الخصم + التكلفة قبل الربح)", h.join("|") === "#|تحديد|الصنف / المنتج|الكمية|سعر البيع بعد الخصم|تكلفة القطعة وقت البيع|الربح|الكمية المتاحة بعد|السعر|الإجمالي", h.join("|"));
  const r1 = (await panel.locator("tbody tr").first().innerText()).replace(/\s+/g, " ");
  check("فاتورة بيع: بعد الخصم 5,589.30 والتكلفة 5,754.78 والربح −165.48 والرصيد بعدها", /5,589\.30/.test(r1) && /5,754\.78/.test(r1) && /165\.48/.test(r1) && /\b4\b/.test(r1), r1);
  await panel.locator("tbody tr").nth(1).getByRole("checkbox").check();
  check("فاتورة بيع: جمع المحدد بالربح", /المحدد: 1 — الكمية 2 — الإجمالي .*10,800.* — الربح .*800/.test(await panel.innerText()), (await page.getByTestId("sub-sum").innerText().catch(() => "")));
  await page.screenshot({ path: `${OUT}/doclines-contact-sale.png` });
  await rowOf("IN05000").getByRole("button", { name: "عرض أصناف المستند" }).click(); await settle(page);
  await rowOf("PO09001").getByRole("button", { name: "عرض أصناف المستند" }).click(); await settle(page);
  const hp = await heads(page.locator('[data-testid="doc-lines-panel"]').first());
  check("فاتورة شراء: مفيش عمود ربح ولا تكلفة البيع", !hp.includes("الربح") && !hp.includes("تكلفة القطعة وقت البيع") && hp.includes("الكمية المتاحة بعد"), hp.join("|"));

  // ===== item page
  await page.goto(`${BASE}/branch/${B1}/inventory/${PRODUCT}/movements`); await settle(page);
  const pm = page.locator('[data-testid="product-doc-movements"]');
  const prow = pm.locator("tbody tr", { hasText: "IN05000" }).first();
  const ph = await heads(pm.locator("table").first());
  check("حركة المخزون: عمودين بعد «سعر البيع»", ph.join("|").includes("سعر البيع|سعر البيع بعد الخصم|تكلفة القطعة وقت البيع|متوسط سعر الشراء"), ph.join("|"));
  const pr = (await prow.innerText()).replace(/\s+/g, " ");
  check("حركة المخزون: IN05000 بعد الخصم 5,589.30 وتكلفة يوم البيع 5,754.78", /5,589\.30/.test(pr) && /5,754\.78/.test(pr), pr);
  check("حركة المخزون: فاتورة من غير سطر للصنف = «—»", /—/.test((await pm.locator("tbody tr", { hasText: "IN05002" }).first().innerText())));
  await page.screenshot({ path: `${OUT}/stock-movements-cost.png` });
  check("صفحة الصنف: سهم جنب رقم الفاتورة", await vis(prow.getByRole("button", { name: "عرض أصناف المستند" })));
  await prow.getByRole("button", { name: "عرض أصناف المستند" }).click(); await settle(page);
  const h2 = await heads(page.locator('[data-testid="doc-lines-panel"]').first());
  check("صفحة الصنف: نفس الجدول الفرعي", h2.join("|") === "#|تحديد|الصنف / المنتج|الكمية|سعر البيع بعد الخصم|تكلفة القطعة وقت البيع|الربح|الكمية المتاحة بعد|السعر|الإجمالي", h2.join("|"));
  await page.screenshot({ path: `${OUT}/doclines-product.png` });

  const errs = db.calls.filter((c) => c.pageerror).map((c) => c.pageerror);
  check("لا أخطاء في الصفحات", !errs.length, errs.join(" | "));
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

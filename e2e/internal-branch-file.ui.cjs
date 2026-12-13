// «صفحة الفرع» + «الرصيد الحالى» في عمودين (owner 2026-12-13 «تمام … متنساش الفيتشرز»): the contacts list with «الرصيد الحالى»
// over «مدين» / «دائن», the «الفروع الداخلية» tab with the branches' cards only, a branch card that opens the branch page (balance,
// figures, tabs, the arrow that opens a transfer's goods) and the tab «حسابه كعميل/مورد». Numbers = عبدالمنعم on 2026-12-13.
// Nothing is saved: the database is faked in the browser. Run after a build + preview: node e2e/internal-branch-file.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const AB = "7a9f9e1b-d6ae-47c0-9965-bf23d0d31213", SH = "f2b47364-4837-4e1b-84b0-e39f78940d59", SK = "1329f6cc-a4a5-418c-9e91-cccd651b3142";
const STORE = "f409707e-e127-46f7-b53c-086e34c74a34";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const ACCOUNTS = [
  { other_branch_id: SK, name: "معرض سكة تلة", balance: -58264.73, gave: 20970.6, took: 79235.33, gave_stock: 20970.6, took_stock: 45408.33, gave_money: 0, took_money: 33827, gave_hawala: 0, took_hawala: 0, lines: 8, last_date: "2026-12-09" },
  { other_branch_id: SH, name: "مكتب ومخزن شلبى", balance: 55111.58, gave: 194236.94, took: 139125.36, gave_stock: 46932.86, took_stock: 82173.36, gave_money: 147304.08, took_money: 56952, gave_hawala: 0, took_hawala: 0, lines: 4, last_date: "2026-12-12" },
];
const STATEMENT = [
  { line_date: "2026-12-01", kind: "stock", reference: null, description: "تحويل بضاعة (2 صنف)", amount: 46932.86, balance: 46932.86, source_table: "stock_transfers", source_id: "g1", is_opening: false },
  { line_date: "2026-12-03", kind: "money", reference: null, description: "تحويل فلوس", amount: 147304.08, balance: 194236.94, source_table: "treasury_transfers", source_id: "t1", is_opening: false },
  { line_date: "2026-12-05", kind: "stock", reference: null, description: "تحويل بضاعة (1 صنف)", amount: -82173.36, balance: 112063.58, source_table: "stock_transfers", source_id: "g2", is_opening: false },
  { line_date: "2026-12-12", kind: "money", reference: null, description: "تحويل فلوس", amount: -56952, balance: 55111.58, source_table: "treasury_transfers", source_id: "t2", is_opening: false },
];
const ROWS = [
  { id: "c1", account_no: 2103, name: "ياسر ضاحي عبدالرحيم", type: "customer", phone: "01007231201", customer_balance: 14250, supplier_balance: 0, customer_balance_all: 14250, supplier_balance_all: 0 },
  { id: "c2", account_no: 2098, name: "محمد حسنين محمد", type: "customer", phone: "01003140824", customer_balance: 6650, supplier_balance: 0, customer_balance_all: 6650, supplier_balance_all: 0 },
  { id: STORE, account_no: 1001, name: "المخزن الرئيسي", type: "both", phone: null, customer_balance: 216467, supplier_balance: 1245750.51, customer_balance_all: 2769552, supplier_balance_all: 4214915.2 },
];
const MOVES = [
  { line_no: 1, line_date: "2026-12-02", line_time: "11:20:00", reference: "PO25110", line_type: "فاتورة شراء", debit: 0, credit: 95235, balance: -1124518.51, notes: null, src_table: "shipments", src_id: "s1", branch_id: AB, branch_name: "عبدالمنعم" },
  { line_no: 2, line_date: "2026-12-10", line_time: "13:05:00", reference: "PV-7311", line_type: "سند صرف", debit: 95235, credit: 0, balance: -1029283.51, notes: "تحويل للمخزن", src_table: "vouchers", src_id: "v1", branch_id: AB, branch_name: "عبدالمنعم" },
];
function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [],
    branches: [
      { id: AB, name: "معرض عبدالمنعم الغربى", code: "FR-004", tenant_id: T, is_active: true, is_system: false, platform_paused: false, created_at: "2026-01-01" },
      { id: SH, name: "مكتب ومخزن شلبى", code: "FR-005", tenant_id: T, is_active: true, is_system: false, platform_paused: false, created_at: "2026-01-01" },
      { id: SK, name: "معرض سكة تلة", code: "FR-003", tenant_id: T, is_active: true, is_system: false, platform_paused: false, created_at: "2026-01-01" }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], notifications: [],
    contacts: [{ id: STORE, name: "المخزن الرئيسي", internal_branch_id: SH, is_archived: false, branches: { name: "مكتب ومخزن شلبى" } }],
    stock_transfers: [
      { id: "st1", group_id: "g1", quantity: 5, received_quantity: 5, status: "confirmed", cost_price_at_transfer: 6349, total_value_at_transfer: 31745, products: { name: "غسالة فريش 8 ك الشبح اليجانت", sku: "1613" }, created_at: "2026-12-01T10:00:00Z" },
      { id: "st2", group_id: "g1", quantity: 7, received_quantity: 7, status: "confirmed", cost_price_at_transfer: 2169.69, total_value_at_transfer: 15187.86, products: { name: "مروحة فريش استاند الشبح 20 بوصة بالريموت", sku: "336" }, created_at: "2026-12-01T10:00:01Z" },
      { id: "st3", group_id: "g2", quantity: 12, received_quantity: 12, status: "confirmed", cost_price_at_transfer: 6847.78, total_value_at_transfer: 82173.36, products: { name: "شاشة سينكس 32 بوصة هاى كاست Syinx", sku: "1105" }, created_at: "2026-12-05T10:00:00Z" }],
    treasury_transfers: [{ id: "t1", amount: 147304.08, received_amount: 147304.08, payment_method: "cash", fee_amount: 0, reason: "توريد", acknowledged_at: "2026-12-03T12:00:00Z" },
      { id: "t2", amount: 56952, received_amount: 56952, payment_method: "instapay", fee_amount: 0, reason: "مصاريف", acknowledged_at: "2026-12-12T12:00:00Z" }],
  };
}
function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "or"].includes(k) || k.includes(".")) continue;
    const m = /^(eq|neq|is|in)\.(.*)$/.exec(v);
    if (!m) continue;
    const [, op, raw] = m;
    rows = rows.filter((r) => {
      const x = r[k];
      if (op === "eq") return x === undefined || String(x) === raw;
      if (op === "neq") return String(x) !== raw;
      if (op === "is") return raw === "null" ? x === null || x === undefined : String(x) === raw;
      return raw.replace(/[()"]/g, "").split(",").includes(String(x));
    });
  }
  return rows;
}

async function open(browser, db) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1000 }, locale: "ar-EG" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => db.calls.push({ pageerror: String(e).slice(0, 300) }));
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(`${SB}/**`, async (route) => {
    const req = route.request(); const url = new URL(req.url()); const path = url.pathname;
    const json = (d, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(d) });
    if (path.startsWith("/auth/v1/user")) return json({ id: OWNER, aud: "authenticated", app_metadata: {}, user_metadata: {} });
    if (path.startsWith("/auth/v1/")) return json({});
    if (path.startsWith("/functions/v1/")) return json({ ok: true });
    if (path.startsWith("/rest/v1/rpc/")) {
      const name = path.split("/").pop(); let body = {}; try { body = req.postDataJSON() || {}; } catch {}
      db.calls.push({ rpc: name, body });
      if (name === "ib_accounts") return json({ on: true, master: true, mode: "debt", rows: ACCOUNTS });
      if (name === "ib_statement") return json(body.p_other === SH ? STATEMENT : []);
      if (name === "contacts_page") return json({ rows: ROWS, total: ROWS.length, counts: { all: 3, customer: 3, supplier: 1, both: 1 },
        totals: { debit_total: 20900, debit_count: 2, credit_total: 1029283.51, credit_count: 1 }, sides: { customer: true, supplier: true } });
      if (name === "contact_side_balances") return json((body.p_contact_ids ?? []).map((id) => ({ contact_id: id, customer_balance: 216467, supplier_balance: 1245750.51 })));
      if (name === "contact_account_movements") { const off = Number(url.searchParams.get("offset") ?? 0); return json(off ? [] : MOVES); }
      return json(Array.isArray(null) ? [] : null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { db.calls.push({ write: table }); return json([]); }
      const rows = filt(db[table] ?? [], url);
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}` }, body: JSON.stringify(rows) });
    }
    return json({});
  });
  const sess = { access_token: jwt(OWNER), refresh_token: "r", token_type: "bearer", expires_in: 31536000, expires_at: 4102444800, user: { id: OWNER, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } };
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [`sb-${REF}-auth-token`, JSON.stringify(sess)]);
  return { ctx, page };
}

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1200); };
const shot = (page, n, loc) => (loc ? loc.screenshot({ path: `${OUT}/${n}.png` }) : page.screenshot({ path: `${OUT}/${n}.png`, fullPage: true })).catch((e) => console.log("shot", n, String(e).slice(0, 120)));
const text = async (loc) => ((await loc.innerText().catch(() => "")) || "").replace(/\s+/g, " ");

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { page } = await open(browser, db);
  // 1) the contacts list: «الرصيد الحالى» over مدين / دائن
  await page.goto(`${BASE}/branch/${AB}/contacts`); await settle(page);
  const groupRow = await text(page.locator("thead tr[data-head-group]").first());
  const lastHead = (await page.locator("thead tr:not([data-head-group])").first().locator("th").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  check("عنوان «الرصيد الحالى» فوق عمودين", groupRow.includes("الرصيد الحالى") && (await page.locator("thead tr[data-head-group] th[colspan='2']").count()) >= 1, groupRow);
  const iD = lastHead.findIndex((h) => h.startsWith("مدين")), iC = lastHead.findIndex((h) => h.startsWith("دائن"));
  check("العمودين «مدين» ثم «دائن» جنب بعض", iD >= 0 && iC === iD + 1, lastHead.join(" | "));
  const r1 = await text(page.locator("tbody tr", { hasText: "ياسر ضاحي" }).first());
  const r3 = await text(page.locator("tbody tr", { hasText: "المخزن الرئيسي" }).first());
  check("ياسر: 14,250 تحت مدين", /14,250/.test(r1) && !/دائن/.test(r1), r1.slice(0, 160));
  check("المخزن الرئيسي: 1,029,283.51 تحت دائن", /1,029,283\.51/.test(r3), r3.slice(0, 200));
  await shot(page, "ibf-1-contacts");
  await page.goto(`${BASE}/branch/${AB}/contacts?tab=internal`); await settle(page);
  check("كروت العملاء والموردين متشالة من التاب", !(await page.getByTestId("contacts-cards").isVisible()));
  const cards = await text(page.getByTestId("ib-cards"));
  check("كروت الفروع: مدين 55,111.58 · دائن 58,264.73 · الصافي 3,153.15 دائن", /55,111\.58/.test(cards) && /58,264\.73/.test(cards) && /3,153\.15/.test(cards) && /الصافي — دائن/.test(cards), cards);
  check("الفلتر والبحث مستخبيين في التاب ده", !(await page.getByPlaceholder("الاسم، التليفون، المسؤول، العنوان، الملاحظات...").isVisible()));
  await shot(page, "ibf-2-tab");
  // 3) a click on a branch card opens its page
  await page.getByTestId("ib-account").filter({ hasText: "مكتب ومخزن شلبى" }).click(); await settle(page);
  check("الكارت بيفتح صفحة الفرع", page.url().includes(`/internal-branches/${SH}`), page.url());
  const bal = await text(page.getByTestId("ibf-balance"));
  check("الرصيد 55,111.58 مدين", /55,111\.58/.test(bal) && /مدين/.test(bal), bal);
  const tabs = await text(page.getByTestId("ib-tabs"));
  check("تابات بعدد كل واحدة: الكل 4 · أعطيناها 1 · أخذناها 1 · فلوس 2", /كل الحركات 4/.test(tabs) && /بضاعة أعطيناها 1/.test(tabs) && /بضاعة أخذناها 1/.test(tabs) && /تحويلات الفلوس 2/.test(tabs), tabs);
  const tot = await text(page.getByTestId("ib-totals"));
  check("إجمالي مدين / دائن تحت الفلتر", /194,236\.94/.test(tot) && /139,125\.36/.test(tot), tot);
  await shot(page, "ibf-3-page");
  // 4) the arrow next to the number opens the goods of the transfer
  await page.locator("[data-testid=ib-movements] button[aria-label*='أصناف التحويل']").last().click(); await page.waitForTimeout(800);
  const det = await text(page.getByTestId("ib-line-details"));
  check("السهم بيفتح أصناف التحويل (الصنف والكمية والتكلفة)", /غسالة فريش 8 ك الشبح اليجانت/.test(det) && /31,745/.test(det), det.slice(0, 200));
  await shot(page, "ibf-4-arrow");
  // 5) a figure opens its tab
  await page.getByTestId("ibf-stock_out").click(); await page.waitForTimeout(600);
  check("كارت «البضاعة» بيفتح تاب «بضاعة أعطيناها»", page.url().includes("it=stock_out") && (await page.locator("[data-testid=ib-movements] tbody tr").filter({ hasText: "تحويل بضاعة" }).count()) === 1);
  // 6) «حسابه كعميل/مورد»: separate balance + the contact's movements
  await page.getByTestId("ibf-view-contact").click(); await settle(page);
  const ct = await text(page.getByTestId("ibf-contact"));
  check("تاب «حسابه كعميل/مورد»: «المخزن الرئيسي» 1,029,283.51 دائن ومنفصل", /المخزن الرئيسي/.test(ct) && /1,029,283\.51/.test(ct) && /منفصل/.test(ct), ct.slice(0, 220));
  check("حركات الحساب ظاهرة (نفس جدول صفحة العميل)", (await page.getByTestId("account-movements").count()) === 1 && /PO25110/.test(await text(page.getByTestId("account-movements"))));
  await shot(page, "ibf-5-contact");
  const writes = db.calls.filter((c) => c.write && c.write !== "user_presence");
  check("مفيش كتابة في الجداول", !writes.length, JSON.stringify(writes));
  const errs = db.calls.filter((c) => c.pageerror);
  check("مفيش أخطاء في الصفحة", !errs.length, JSON.stringify(errs).slice(0, 300));
  await browser.close();
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
})();

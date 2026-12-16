// «حوالة بين حسابين» (migration 0333, owner «نفذ» 2026-12-05): the till's «⋮ إجراءات» shows it only to the owner and to whoever
// the owner opened `contact_transfer.create` for in that branch; any customer / supplier is searchable, a «عميل ومورد» picks
// his side, the balances before → after show before saving, date / hour follow «التاريخ والوقت», and the list cancels with a
// reason. Database faked in the browser (harness of datetime-perms.ui.cjs).
// Run: build + vite preview :4173, then node e2e/contact-transfer.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = process.env.BASE || "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a", CASH = "a3174891-0000-0000-0000-000000000001";
const B1 = "1329f6cc-0000-0000-0000-000000000001", B2 = "f2b47364-0000-0000-0000-000000000002";
const ACC1 = "4830d903-00ed-4a79-b64a-fec7cc465bb2", ACC2 = "c7925658-c4c8-4244-b69c-1808c2001fdc";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const uuid = (i) => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}`;
const tr = (i, type, method, amount, date, extra = {}) => ({ id: uuid(i), branch_id: B1, tenant_id: T, type, category: type === "income" ? "sale" : "expense",
  amount, description: `حركة ${i}`, payment_method: method, transaction_date: date, created_at: `${date}T10:00:00Z`, reference_number: `R${i}`,
  vessel_account_id: null, transfer_to_account: null, transfer_from_account: null, is_fee: false, reference_id: null, created_by: OWNER, ...extra });
function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true },
      { id: CASH, name: "ا/محمد طه", username: "m.taha", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }, { user_id: CASH, role: "cashier", tenant_id: T }],
    branch_users: [{ user_id: CASH, branch_id: B1, access_level: "manage", tenant_id: T }],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 },
      { id: B2, name: "مكتب ومخزن شلبى", code: "B2", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [{ id: "e-cash", user_id: CASH, tenant_id: T, is_active: true }], role_permissions: [],
    // the employee opens the till but has no «أرصدة الخزينة والأوعية» (like the owner's screenshot 2026-12-03)
    user_permissions: [{ user_id: CASH, tenant_id: T, permission_key: "treasury.view", allowed: true, branch_id: null }], permission_templates: [], vessel_access: [],
    treasury: [
      tr(1, "income", "cash", 1000, "2026-11-20"), tr(2, "expense", "cash", 200, "2026-11-21"),
      tr(3, "income", "vodafone", 500, "2026-11-22", { vessel_account_id: ACC1, transfer_to_account: "01017144488" }),
      tr(4, "income", "vodafone", 300, "2026-11-23", { vessel_account_id: ACC2, transfer_to_account: "01080778055" }),
      tr(5, "income", "paymob", 900, "2026-11-24"), tr(6, "expense", "safe", 200, "2026-11-25"),
    ],
    treasury_transfers: [],
    // tr 1 = a manual receipt with no account (edit / category / cancel), tr 2 = a payment to a supplier (no category change)
    vouchers: [
      { id: "v-0001", treasury_id: uuid(1), voucher_number: "RV-1", status: "active", type: "receipt", source: "manual", source_type: null, party_id: null, party_name: null, amount: 1000, category_id: "c1", branch_id: B1, recipient_name: null, description: "حركة 1" },
      { id: "v-0002", treasury_id: uuid(2), voucher_number: "PV-2", status: "active", type: "payment", source: "manual", source_type: null, party_id: "sup-1", party_name: "مورد", amount: 200, category_id: "c2", branch_id: B1, recipient_name: null, description: "حركة 2" },
    ],
    voucher_categories: [],
    transfer_fees: [
      { payment_method: "paymob", label: "PayMob", kind: "wallet", is_enabled: true, show_in_payments: false, fee_type: "fixed", fee_value: 0 },
      { payment_method: "safe", label: "الخزينة", kind: "wallet", is_enabled: true, show_in_payments: false, fee_type: "fixed", fee_value: 0 },
      { payment_method: "company_offers", label: "خصومات / عروض الشركات", kind: "virtual", is_enabled: true, show_in_payments: false, fee_type: "fixed", fee_value: 0 },
    ],
    vessel_accounts: [
      { id: ACC1, payment_method: "vodafone", holder_name: "رقم الفرع", account_number: "01017144488", is_active: true, sort_order: 0, employee_id: null, notes: null, daily_limit: null, monthly_limit: null, tenant_id: T },
      { id: ACC2, payment_method: "vodafone", holder_name: "رقم المالك", account_number: "01080778055", is_active: true, sort_order: 1, employee_id: null, notes: null, daily_limit: null, monthly_limit: null, tenant_id: T }],
    vab: [
      { payment_method: "vodafone", vessel_account_id: ACC1, holder_name: "رقم الفرع", account_number: "01017144488", is_active: true, balance: 500, movements: 1 },
      { payment_method: "vodafone", vessel_account_id: ACC2, holder_name: "رقم المالك", account_number: "01080778055", is_active: true, balance: 300, movements: 1 },
    ],
  };
}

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
      if (op === "in") return raw.replace(/[()"]/g, "").split(",").includes(String(x));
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
  page.on("pageerror", (e) => db.calls.push({ pageerror: `${String(e).slice(0, 200)} @ ${db.step ?? ""} ${String(e.stack ?? "").split("\n").slice(0, 6).join(" | ").slice(0, 600)}` }));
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
      if (name === "create_stock_adjustment") { db.saved = body; return json({ id: "adj-1" }); }
      if (name === "search_branch_contacts") {
        const q = (body.p_query || "").trim();
        let rows = db.contacts;
        if (body.p_ids) rows = rows.filter((c) => body.p_ids.includes(c.id));
        else if (q) rows = rows.filter((c) => c.name.includes(q));
        return json(rows);
      }
      // a balance per branch (owner 2026-12-13): db.balances = B1; db.balancesB2 = the other branch
      // 0393: one call, every branch he may see (db.noReadB2 without db.keyAllBranches = the other branch left out)
      if (name === "contact_transfer_branch_balances") {
        if (db.oldServer) return json({ code: "PGRST202", message: "function not found" }, 404);
        const rows = [];
        for (const [br, src] of [[B1, db.balances || {}], [B2, db.balancesB2 || {}]]) {
          if (br === B2 && db.noReadB2 && !db.keyAllBranches) continue;
          const r = src[body.p_contact]; rows.push({ branch_id: br, customer_balance: r ? r.customer_balance : 0, supplier_balance: r ? r.supplier_balance : 0 });
        }
        return json(rows);
      }
      if (name === "contact_side_balances") { if (db.noReadB2 && body.p_branch_id === B2) return json({ code: "42501", message: "غير مصرح: ليس لديك صلاحية على هذا الفرع" }, 403);
        const src = body.p_branch_id === B2 ? (db.balancesB2 || {}) : db.balances; return json((body.p_contact_ids || []).map((id) => src[id]).filter(Boolean)); }
      if (name === "create_contact_transfer_x") { db.created = body; return json({ id: "ct-new", transfer_number: "HW00002", from_voucher_id: "v-from", to_voucher_id: "v-to",
        approval_status: body.p_from_branch !== body.p_to_branch && me !== OWNER ? "pending" : null }); }
      if (name === "create_contact_transfer") { db.created = body; return json({ id: "ct-new", transfer_number: "HW00002", from_voucher_id: "v-from", to_voucher_id: "v-to" }); }
      if (name === "cancel_contact_transfer") { db.cancelled = body; return json({ id: body.p_id, status: "cancelled" }); }
      if (name === "get_open_shift") return json({ id: "sh-1", branch_id: B1, cashier_id: me, status: "open" });
      if (name === "vessel_count_board") return json({ can_count: true, is_owner: me === OWNER, mode: "owner", vessels: [{ method: "cash", label: "النقد", balance: 1000 }], counts: db.counts });
      if (name === "vessel_count_edit_preview") { const c = db.counts.find((x) => x.id === body.p_id); return json({ id: c.id, number: c.number, status: c.status, date: c.date,
        system_before: c.system, system_now: c.system, actual: c.actual, difference: c.difference, treatment: c.treatment, employee_id: null, from_allocation: c.id === "c3" }); }
      if (name === "edit_vessel_count") { db.edited = body; return json({ number: "VC00099", status: "applied", difference: -27324.2, replaces: "VC00006" }); }
      if (name === "save_user_permissions") {
        db.user_permissions = db.user_permissions.filter((r) => r.user_id !== body.p_user)
          .concat(body.p_rows.map((r) => ({ user_id: body.p_user, tenant_id: T, permission_key: r.key, allowed: r.allowed, branch_id: r.branch ?? null })));
        return json(body.p_rows.length);
      }
      if (name === "get_branch_wallet_balances") return json([{ cash_balance: 1000, vodafone_balance: 500, instapay_balance: 0, bank_balance: 0, other_balance: 700, total_balance: 2200 }]);
      if (name === "vessel_account_balances") return json(db.vab);
      if (name === "vessel_account_usage" || name === "vessel_accounts_usage") return json([]);
      if (name === "treasury_balance_after") return json((body.p_ids || []).map((id, i) => ({ id, balance_after: 100000 - i })));
      if (name === "treasury_row_links") return json((body.p_ids || []).map((id) => ({ id, account_name: Number(id.slice(-3)) % 2 ? "جارحي" : "اسامة الراعى الصالح", src_type: null,
        ...(id === uuid(6) ? { cancelled_voucher_id: "v-0099", cancelled_voucher_number: "PV-99" } : {}) })));
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { db.calls.push({ table, method }); return json([]); }
      db.calls.push({ table, get: decodeURIComponent(url.search) });
      let rows = filt(db[table] ?? [], url);
      if (table === "branch_users" && (url.searchParams.get("select") || "").includes("branches(")) rows = rows.map((r) => ({ ...r, branches: db.branches.find((b) => b.id === r.branch_id) }));
      if (table === "treasury") rows = [...rows].sort((a, b) => (a.transaction_date < b.transaction_date ? 1 : a.transaction_date > b.transaction_date ? -1 : a.id < b.id ? 1 : -1));
      if (table === "shipments") rows = [...rows].sort((a, b) => (a.invoice_date < b.invoice_date ? 1 : a.invoice_date > b.invoice_date ? -1 : a.id < b.id ? -1 : 1));
      const total = rows.length;
      const off = Number(url.searchParams.get("offset") ?? 0), lim = url.searchParams.get("limit");
      if (lim !== null) rows = rows.slice(off, off + Number(lim));
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      const end = rows.length ? off + rows.length - 1 : 0;
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `${off}-${end}/${total}`, "access-control-allow-origin": "*", "access-control-expose-headers": "Content-Range" }, body: method === "HEAD" ? "" : JSON.stringify(rows) });
    }
    return json({});
  });
  const sess = { access_token: jwt(me), refresh_token: "r", token_type: "bearer", expires_in: 31536000, expires_at: 4102444800, user: { id: me, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } };
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [`sb-${REF}-auth-token`, JSON.stringify(sess)]);
  return { ctx, page };
}




const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(900); };
const vis = (loc) => loc.first().isVisible().catch(() => false);
const C1 = "c-cust-1", S1 = "c-supp-1", BOTH = "c-both-1";
function withContacts(db) {
  db.counts = [];
  db.contacts = [
    { id: C1, name: "زبون التجربة", phone: "01000000001", type: "customer", branch_id: B1, branch_name: "معرض سكة تلة" },
    { id: S1, name: "مورد التجربة", phone: "01000000002", type: "supplier", branch_id: B1, branch_name: "معرض سكة تلة" },
    { id: BOTH, name: "عميل ومورد التجربة", phone: "01000000003", type: "both", branch_id: B1, branch_name: "معرض سكة تلة" },
  ];
  db.balances = {
    [C1]: { contact_id: C1, customer_balance: 5000, supplier_balance: null },
    [S1]: { contact_id: S1, customer_balance: null, supplier_balance: 20000 },
    [BOTH]: { contact_id: BOTH, customer_balance: 100, supplier_balance: 900 },
  };
  db.contact_transfers = [{ id: "ct-1", branch_id: B1, transfer_number: "HW00001", transfer_date: "2026-12-04", transfer_time: "11:30:00", amount: 700, status: "active",
    notes: null, from_side: "customer", to_side: "supplier", from_contact: { name: "زبون التجربة" }, to_contact: { name: "مورد التجربة" }, created_at: "2026-12-04T09:30:00Z" }];
  return db;
}
const menuItem = (page) => page.getByTestId("treasury-actions-menu").locator("[role=menuitem]", { hasText: /حوالة بين حسابين/ });
async function openMenu(page) { if (!(await vis(page.getByTestId("treasury-actions")))) { await page.screenshot({ path: `${OUT}/ct-nomenu.png` }); throw new Error("no menu at " + page.url() + " :: " + (await page.locator("body").innerText()).slice(0, 300)); } await page.getByTestId("treasury-actions").click(); await page.waitForTimeout(300); }
async function pick(page, box, text) {
  await page.getByTestId(box).getByRole("combobox").click(); await page.waitForTimeout(300);
  await page.locator("[cmdk-input]").last().fill(text); await page.waitForTimeout(500);
  await page.locator("[cmdk-item]", { hasText: text }).first().click(); await page.waitForTimeout(700);
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  try {
    // 1 a cashier with no key: nothing in the menu
    {
      const db = withContacts(makeDb());
      db.user_permissions = ["treasury.view", "vessel_transfers.create", "payment_vouchers.create", "receipt_vouchers.create"].map((k) => ({ user_id: CASH, tenant_id: T, permission_key: k, allowed: true, branch_id: null }));
      const { ctx, page } = await open(browser, db, CASH);
      await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
      await openMenu(page);
      check("1 كاشير بدون الصلاحية: «حوالة بين حسابين» مش ظاهرة", !(await vis(menuItem(page))));
      await ctx.close();
    }
    // 2 the owner opened it for him in this branch: it shows; date and hour are shown but locked (no «التاريخ والوقت»)
    {
      const db = withContacts(makeDb());
      db.user_permissions = ["treasury.view", "vessel_transfers.create", "payment_vouchers.create", "receipt_vouchers.create", "contact_transfer.create"].map((k) => ({ user_id: CASH, tenant_id: T, permission_key: k, allowed: true, branch_id: k === "contact_transfer.create" ? B1 : null }));
      const { ctx, page } = await open(browser, db, CASH);
      await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
      await openMenu(page);
      check("2 بعد ما المالك فتحها: الزرار ظاهر", await vis(menuItem(page)));
      await menuItem(page).first().click(); await page.waitForTimeout(800);
      const dateLocked = await page.getByTestId("ct-day").isDisabled().catch(() => false);
      const timeLocked = await page.getByTestId("ct-time").isDisabled().catch(() => false);
      const dateVal = await page.getByTestId("ct-day").inputValue().catch(() => "");
      check("2 التاريخ والساعة ظاهرين ومقفولين (مفيش صلاحية «التاريخ والوقت»)", dateLocked && timeLocked && /^\d{4}-\d{2}-\d{2}$/.test(dateVal), dateVal);
      await ctx.close();
    }
    // 3 the owner: customer → supplier, balances before → after, the call
    {
      const db = withContacts(makeDb());
      const { ctx, page } = await open(browser, db, OWNER);
      await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
      await openMenu(page); await menuItem(page).first().click(); await page.waitForTimeout(800);
      check("3 المالك: التاريخ والساعة مفتوحين", !(await page.getByTestId("ct-day").isDisabled()) && !(await page.getByTestId("ct-time").isDisabled()));
      await pick(page, "ct-from", "زبون التجربة");
      await pick(page, "ct-to", "مورد التجربة");
      // one branch each → chosen for him, but confirmed by the person before saving (owner 2026-12-13)
      check("3 الحساب في فرع واحد: الفرع متختار ومستني «تأكيد الفرع»", await vis(page.getByTestId("ct-from-branch-confirm")) && await vis(page.getByTestId("ct-to-branch-confirm")));
      check("3 مفيش تبويبات «في نفس الفرع / مع فرع آخر»", (await page.getByTestId("ct-tab-same").count()) === 0 && (await page.getByTestId("ct-tab-cross").count()) === 0);
      await page.getByTestId("ct-method").selectOption("cash"); await page.getByTestId("ct-amount").fill("3000");
      db.created = null; await page.getByTestId("ct-save").click(); await page.waitForTimeout(600);
      check("3 من غير تأكيد الفرع: مرفوض من غير ما يكلم السيرفر", db.created === null && /أكّد فرع/.test(await page.getByTestId("ct-problem").innerText().catch(() => "")));
      await page.getByTestId("ct-from-branch-confirm").click(); await page.getByTestId("ct-to-branch-confirm").click(); await page.waitForTimeout(200);
      await page.getByTestId("ct-method").selectOption("");
      await page.getByTestId("ct-amount").fill("3000"); await page.waitForTimeout(400);
      // the method is required (owner 2026-12-05): no call without it
      db.created = null; await page.getByTestId("ct-save").click(); await page.waitForTimeout(600);
      check("3a من غير طريقة الدفع: مرفوض من غير ما يكلم السيرفر", db.created === null);
      await page.getByTestId("ct-method").selectOption("vodafone");
      await page.getByTestId("ct-from-acc").fill("01011111111"); await page.getByTestId("ct-ref").fill("OP-77");
      await page.getByTestId("ct-proof").locator("input[type=file]").setInputFiles({ name: "receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") });
      await page.waitForTimeout(300);
      const fa = await page.getByTestId("ct-from-after").innerText().catch(() => "");
      const ta = await page.getByTestId("ct-to-after").innerText().catch(() => "");
      await page.screenshot({ path: `${OUT}/contact-transfer-dialog.png` });
      check("3 الرصيد بعد الحوالة: العميل 5,000 مدين → 2,000 مدين، المورد 20,000 دائن → 17,000 دائن", /2,000.*مدين/.test(fa) && /17,000.*دائن/.test(ta), `${fa} | ${ta}`);
      await page.getByTestId("ct-save").click(); await page.waitForTimeout(900);
      const c = db.created || {};
      check("3 الحفظ: نفس الفرع (سكة تلة) للاتنين", c.p_from_branch === B1 && c.p_to_branch === B1 && c.p_req_branch === B1, JSON.stringify(c));
      check("3 الحفظ: create_contact_transfer بالعميل كـ«عميل» والمورد كـ«مورد» و3000 والتاريخ", c.p_from === C1 && c.p_to === S1 && c.p_from_side === "customer" && c.p_to_side === "supplier" && c.p_amount === 3000 && /^\d{4}-\d{2}-\d{2}$/.test(c.p_date || ""), JSON.stringify(c));
      check("3b طريقة الدفع إجباري والأرقام اختياري: فودافون، من 01011111111، إلى فاضي، عملية OP-77", c.p_method === "vodafone" && c.p_from_account === "01011111111" && c.p_to_account === null && c.p_reference === "OP-77", JSON.stringify(c));
      const att = db.calls.filter((x) => x.table === "attachments" && x.method === "POST");
      check("3c الإيصال اترفع على سندَي الحوالة", att.length >= 2, String(att.length));
      check("3d بعد الحفظ الشاشة بتقفل لوحدها", !(await vis(page.getByTestId("ct-dialog"))));
      await openMenu(page); await menuItem(page).first().click(); await page.waitForTimeout(800);
      // 4 a «عميل ومورد» as the receiver picks his side
      await pick(page, "ct-from", "زبون التجربة");
      await pick(page, "ct-to", "عميل ومورد التجربة");
      await page.getByTestId("ct-from-branch-confirm").click().catch(() => {}); await page.getByTestId("ct-to-branch-confirm").click().catch(() => {});
      const sides = await vis(page.getByTestId("ct-to-side"));
      check("4 «عميل ومورد»: يظهر اختيار حسابه كعميل / كمورد", sides);
      if (sides) { await page.getByTestId("ct-to-side").getByRole("button", { name: /كعميل/ }).click(); await page.waitForTimeout(200); }
      await page.getByTestId("ct-method").selectOption("cash");
      await page.getByTestId("ct-amount").fill("50"); await page.getByTestId("ct-save").click(); await page.waitForTimeout(900);
      check("4 الحفظ على حسابه كعميل", (db.created || {}).p_to === BOTH && (db.created || {}).p_to_side === "customer", JSON.stringify(db.created));
      await openMenu(page); await menuItem(page).first().click(); await page.waitForTimeout(800);
      // 5 the same account twice is refused on the screen
      await pick(page, "ct-from", "زبون التجربة"); await pick(page, "ct-to", "زبون التجربة");
      db.created = null; await page.getByTestId("ct-amount").fill("10"); await page.getByTestId("ct-save").click(); await page.waitForTimeout(600);
      check("5 نفس الحساب مرتين: مرفوض من غير ما يكلم السيرفر", db.created === null);
      // 6 the list + cancel with a reason
      check("6 آخر الحوالات: HW00001 ظاهرة", /HW00001/.test(await page.getByTestId("ct-list").innerText().catch(() => "")));
      await page.getByTestId("ct-list").getByRole("button", { name: "إلغاء" }).first().click(); await page.waitForTimeout(300);
      await page.getByTestId("ct-cancel-why").fill("تجربة"); await page.getByTestId("ct-cancel-confirm").click(); await page.waitForTimeout(600);
      const confirmBtn = page.getByRole("button", { name: /تأكيد|نعم|موافق/ }).last();
      if (await vis(confirmBtn)) { await confirmBtn.click(); await page.waitForTimeout(800); }
      check("6 الإلغاء بسبب: cancel_contact_transfer", (db.cancelled || {}).p_id === "ct-1" && (db.cancelled || {}).p_reason === "تجربة", JSON.stringify(db.cancelled));
      await page.screenshot({ path: `${OUT}/contact-transfer.png` });
      const errs = db.calls.filter((x) => x.pageerror);
      check("7 مفيش أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" || ").slice(0, 300));
      await ctx.close();
    }
    // 8 owner 2026-12-13 (choice أ): «إلغاء» on ONE voucher of a hawala opens «إلغاء الحوالة» with both vouchers, and cancels the whole transfer
    {
      const db = withContacts(makeDb());
      const d = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
      db.treasury.push(tr(41, "income", "hawala", 700, d, { category: "installment" }), tr(42, "expense", "hawala", 700, d, { category: "supplier_payment" }));
      db.vouchers.push(
        { id: "hv-r", treasury_id: uuid(41), voucher_number: "RV-8042", status: "active", type: "receipt", source: "manual", source_type: null, party_id: C1, party_name: "زبون التجربة", amount: 700, category_id: "c1", branch_id: B1, recipient_name: null, description: "حوالة", payment_method: "hawala" },
        { id: "hv-p", treasury_id: uuid(42), voucher_number: "PV-9802", status: "active", type: "payment", source: "manual", source_type: null, party_id: S1, party_name: "مورد التجربة", amount: 700, category_id: "c2", branch_id: B1, recipient_name: null, description: "حوالة", payment_method: "hawala" });
      Object.assign(db.contact_transfers[0], { from_voucher_id: "hv-r", to_voucher_id: "hv-p" });
      const { ctx, page } = await open(browser, db, OWNER);
      await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
      await page.screenshot({ path: `${OUT}/hawala-till.png`, fullPage: true });
      const row = page.locator("tr", { hasText: "PV-9802" }).first();
      if (!(await vis(row))) throw new Error("no PV-9802 row :: " + (await page.locator("main").innerText().catch(() => "")).slice(0, 600));
      await row.getByTestId("row-actions").click(); await page.waitForTimeout(300);
      await page.locator('[data-testid="row-actions-menu"] [role=menuitem]').filter({ hasText: "إلغاء السند" }).click(); await page.waitForTimeout(300);
      if (await vis(page.getByTestId("row-action-confirm-yes"))) await page.getByTestId("row-action-confirm-yes").click();
      await page.waitForTimeout(1200);
      const dlg = page.getByTestId("hawala-of-voucher-cancel");
      const shown = await vis(dlg);
      check("8 إلغاء سند حوالة يفتح «إلغاء الحوالة» مش «إلغاء السند»", shown && !(await vis(page.getByTestId("voucher-cancel"))));
      const txt = shown ? await dlg.innerText() : "";
      check("8 الشاشة فيها رقم الحوالة والسندين", /HW00001/.test(txt) && /RV-8042/.test(txt) && /PV-9802/.test(txt), txt.slice(0, 200));
      await page.screenshot({ path: `${OUT}/hawala-voucher-cancel.png` });
      if (shown) {
        await dlg.locator("textarea").first().fill("إدخال تجريبي");
        await page.getByTestId("hawala-of-voucher-cancel-save").click(); await page.waitForTimeout(700);
        const again = page.getByRole("button", { name: /تأكيد|إلغاء الحوالة كاملة/ }).last();
        if (await vis(again)) { await again.click(); await page.waitForTimeout(900); }
      }
      check("8 التأكيد = cancel_contact_transfer للحوالة كلها (مش cancel_voucher)", (db.cancelled || {}).p_id === "ct-1" && !db.calls.some((c) => /cancel_voucher/.test(c.rpc || "")), JSON.stringify(db.cancelled));
      const errs = db.calls.filter((x) => x.pageerror);
      check("8 مفيش أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" || ").slice(0, 300));
      await ctx.close();
    }
    // 9 an account with a balance in TWO branches: «في أنهي فرع؟» with each balance; another branch = the cross request (owner 2026-12-13)
    {
      const db = withContacts(makeDb());
      db.balancesB2 = { [S1]: { contact_id: S1, customer_balance: null, supplier_balance: 3000 } };
      db.user_permissions = ["treasury.view", "contact_transfer.create"].map((k) => ({ user_id: CASH, tenant_id: T, permission_key: k, allowed: true, branch_id: null }));
      const { ctx, page } = await open(browser, db, CASH);
      await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
      await openMenu(page); await menuItem(page).first().click(); await page.waitForTimeout(800);
      await pick(page, "ct-from", "زبون التجربة"); await pick(page, "ct-to", "مورد التجربة");
      const q = await page.getByTestId("ct-to-branch").innerText().catch(() => "");
      check("9 الحساب في فرعين: سؤال «في أنهي فرع؟» بالفرعين ورصيد كل فرع", /في أنهي فرع/.test(q) && /سكة تلة/.test(q) && /شلبى/.test(q) && /20,000/.test(q) && /3,000/.test(q), q.replace(/\n/g, " "));
      await page.getByTestId("ct-from-branch-confirm").click();
      await page.getByTestId(`ct-to-branch-${B2}`).click(); await page.waitForTimeout(300);
      const note = await page.getByTestId("ct-cross-note").innerText().catch(() => "");
      check("9 فرع تاني: ملحوظة «يصل طلب لفرع مكتب ومخزن شلبى» والتاريخ مقفول على النهارده", /يصل طلب لفرع «مكتب ومخزن شلبى»/.test(note) && await page.getByTestId("ct-day").isDisabled(), note);
      check("9 الزرار بقى «إرسال الطلب»", /إرسال الطلب/.test(await page.getByTestId("ct-save").innerText()));
      await page.getByTestId("ct-method").selectOption("cash"); await page.getByTestId("ct-amount").fill("1000");
      await page.screenshot({ path: `${OUT}/hawala-one-screen.png` });
      await page.getByTestId("ct-save").click(); await page.waitForTimeout(700);
      const okBtn = page.getByRole("button", { name: /تأكيد|نفذ|حفظ|إرسال/ }).last(); if (await vis(page.locator("[data-testid=review-before-save]"))) { await okBtn.click(); await page.waitForTimeout(700); }
      const c = db.created || {};
      check("9 الطلب: من سكة تلة لشلبى، والطلب من فرعنا", c.p_from_branch === B1 && c.p_to_branch === B2 && c.p_req_branch === B1 && c.p_to === S1, JSON.stringify(c));
      const errs = db.calls.filter((x) => x.pageerror);
      check("9 مفيش أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" || ").slice(0, 300));
      await ctx.close();
    }
    // 10 a branch manager who may not read the other branch (2026-12-16): the server refuses that branch's balances — before, the
    //    whole lookup failed: no «تأكيد الفرع» and the save said «اختر فرع الحساب». Now the account's branch is still offered.
    {
      const db = withContacts(makeDb());
      db.noReadB2 = true; db.oldServer = true;
      db.contacts = db.contacts.map((c) => c.id === S1 ? { ...c, branch_id: B2, branch_name: "مكتب ومخزن شلبى" } : c);
      db.balances = { ...db.balances }; delete db.balances[S1];
      db.user_permissions = ["treasury.view", "contact_transfer.create", "contact_transfer.update"].map((k) => ({ user_id: CASH, tenant_id: T, permission_key: k, allowed: true, branch_id: null }));
      const { ctx, page } = await open(browser, db, CASH);
      await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
      await openMenu(page); await menuItem(page).first().click(); await page.waitForTimeout(800);
      await pick(page, "ct-from", "زبون التجربة"); await pick(page, "ct-to", "مورد التجربة");
      const q = await page.getByTestId("ct-to-branch").innerText().catch(() => "");
      check("10 مدير فرع مش شايف الفرع التاني: فرع الحساب ظاهر و«تأكيد الفرع» ظاهر", /شلبى/.test(q) && await vis(page.getByTestId("ct-to-branch-confirm")), q.replace(/\n/g, " "));
      await page.getByTestId("ct-from-branch-confirm").click(); await page.getByTestId("ct-to-branch-confirm").click(); await page.waitForTimeout(300);
      check("10 بعد التأكيد: «✓ مؤكَّد»", await vis(page.getByTestId("ct-to-branch-ok")));
      await page.getByTestId("ct-method").selectOption("cash"); await page.getByTestId("ct-amount").fill("500"); await page.waitForTimeout(200);
      check("10 مفيش «اختر/أكّد فرع» تحت", !/فرع الحساب/.test(await page.getByTestId("ct-problem").innerText().catch(() => "")));
      await page.screenshot({ path: `${OUT}/hawala-manager-other-branch.png` });
      await page.getByTestId("ct-save").click(); await page.waitForTimeout(700);
      const okBtn = page.getByRole("button", { name: /تأكيد|نفذ|حفظ|إرسال/ }).last(); if (await vis(page.locator("[data-testid=review-before-save]"))) { await okBtn.click(); await page.waitForTimeout(700); }
      const c = db.created || {};
      check("10 الطلب اتبعت: من سكة تلة لشلبى من فرعنا", c.p_from_branch === B1 && c.p_to_branch === B2 && c.p_req_branch === B1 && c.p_to === S1, JSON.stringify(c));
      const errs = db.calls.filter((x) => x.pageerror);
      check("10 مفيش أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" || ").slice(0, 300));
      await ctx.close();
    }
    // 11 «زى المالك» (0393, owner 2026-12-16 «طبّق من غير التنفيذ الفوري»): the key holder SEES the other branch's balances,
    //    a hawala wholly in a branch not his is refused («لازم يكون فرعك»), and between his branch and another it waits.
    {
      const db = withContacts(makeDb());
      db.noReadB2 = true; db.keyAllBranches = true;
      db.balancesB2 = { [C1]: { contact_id: C1, customer_balance: 4000, supplier_balance: null }, [S1]: { contact_id: S1, customer_balance: null, supplier_balance: 6000 } };
      db.balances = { ...db.balances }; delete db.balances[C1]; delete db.balances[S1];
      db.contacts = db.contacts.map((c) => c.id === C1 || c.id === S1 ? { ...c, branch_id: B2, branch_name: "مكتب ومخزن شلبى" } : c);
      db.user_permissions = ["treasury.view", "contact_transfer.create", "contact_transfer.update"].map((k) => ({ user_id: CASH, tenant_id: T, permission_key: k, allowed: true, branch_id: null }));
      const { ctx, page } = await open(browser, db, CASH);
      await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
      await openMenu(page); await menuItem(page).first().click(); await page.waitForTimeout(800);
      await pick(page, "ct-from", "زبون التجربة"); await pick(page, "ct-to", "مورد التجربة");
      const q = await page.getByTestId("ct-from-branch").innerText().catch(() => "");
      check("11 صاحب الصلاحية: رصيد الفرع التاني ظاهر (4,000 في شلبى)", /شلبى/.test(q) && /4,000/.test(q), q.replace(/\n/g, " "));
      await page.getByTestId("ct-from-branch-confirm").click(); await page.getByTestId("ct-to-branch-confirm").click(); await page.waitForTimeout(200);
      await page.getByTestId("ct-method").selectOption("cash"); await page.getByTestId("ct-amount").fill("700"); await page.waitForTimeout(200);
      check("11 الحسابين في فرع مش فرعه: «أحد الفرعين لازم يكون فرعك»", /لازم يكون فرعك/.test(await page.getByTestId("ct-problem").innerText().catch(() => "")));
      await ctx.close();
    }
    {
      const db = withContacts(makeDb());
      db.noReadB2 = true; db.keyAllBranches = true;
      db.balancesB2 = { [C1]: { contact_id: C1, customer_balance: 4000, supplier_balance: null } };
      db.balances = { ...db.balances }; delete db.balances[C1];
      db.contacts = db.contacts.map((c) => c.id === C1 ? { ...c, branch_id: B2, branch_name: "مكتب ومخزن شلبى" } : c);
      db.user_permissions = ["treasury.view", "contact_transfer.create", "contact_transfer.update"].map((k) => ({ user_id: CASH, tenant_id: T, permission_key: k, allowed: true, branch_id: null }));
      const { ctx, page } = await open(browser, db, CASH);
      await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
      // 11b his branch ↔ the other branch, even with «يوافق»: a request that waits for the other branch
      await openMenu(page); await menuItem(page).first().click(); await page.waitForTimeout(800);
      await pick(page, "ct-from", "زبون التجربة"); await pick(page, "ct-to", "مورد التجربة");
      await page.getByTestId("ct-from-branch-confirm").click().catch(() => {}); await page.getByTestId("ct-to-branch-confirm").click().catch(() => {}); await page.waitForTimeout(300);
      const note = await page.getByTestId("ct-cross-note").innerText().catch(() => "");
      check("11b بين فرعه والفرع التاني حتى مع «يوافق»: يروح طلب وينتظر (مفيش تنفيذ فوري)", /يصل طلب لفرع/.test(note) && !/تُنفَّذ فوراً/.test(note), note);
      await page.getByTestId("ct-method").selectOption("cash"); await page.getByTestId("ct-amount").fill("700");
      await page.getByTestId("ct-save").click(); await page.waitForTimeout(700);
      const okBtn = page.getByRole("button", { name: /تأكيد|نفذ|حفظ|إرسال/ }).last(); if (await vis(page.locator("[data-testid=review-before-save]"))) { await okBtn.click(); await page.waitForTimeout(700); }
      const c = db.created || {};
      check("11b الطلب من فرعه (سكة تلة)", c.p_from_branch === B2 && c.p_to_branch === B1 && c.p_req_branch === B1, JSON.stringify(c));
      const errs = db.calls.filter((x) => x.pageerror);
      check("11 مفيش أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" || ").slice(0, 300));
      await ctx.close();
    }
  } catch (e) { results.push("❌ crash " + String(e).slice(0, 300)); }
  await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

// (header of treasury-cards.ui.cjs reused) 0287 (owner 2026-11-26): the branch till's cards open their movements. Balance = every row from the first day;
// income / expense = that type; net = the period; one card per vessel by its own name (PayMob / الخزينة, no more
// «وسائل أخرى») with a hint on the whole card; «حسابات الأوعية» closed per vessel until opened (an arrow), a number row
// opens its movements; a banner «بتعرض: …» with «اعرض الكل»; the search box finds a wallet number. Database faked.
// perm-balance-cards: «افتح الصفحة وظبطها» on the till — one switch per balance card opens «أرصدة الخزينة والأوعية»,
// «حفظ» shows the summary, the employee then sees exactly the cards chosen (owner 2026-12-03).
// Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/treasury-cards.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a", CASH = "a3174891-0000-0000-0000-000000000001";
const B1 = "1329f6cc-0000-0000-0000-000000000001";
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
    branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 }],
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
      // «الوردية قبل أي حاجة» (2026-12-03): employees here already have an open shift unless a test says otherwise
      if (name === "get_open_shift") return json(db.openShift === undefined ? { id: "shift-e2e", status: "open", opening_status: "accepted", opening_diff_state: "none", opened_at: new Date().toISOString(), opening_cash: 0 } : db.openShift);
      if (name === "set_vessel_access") return json(3);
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
const vis = (loc) => loc.first().isVisible().catch(() => false);
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(900); };
const BAL = "كارت «رصيد الخزينة الآن (كل الأوعية)»", NET = "كارت «صافي حركة الخزينة في الفترة (دخل − خرج)»";
// a card whose permission is closed says «فعّل …» (one press opens the permission and shows it), else «إظهار …»
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sw = (page, verb, card) => page.getByRole("button", { name: new RegExp(`^${verb === "إظهار" ? "(إظهار|فعّل)" : esc(verb)} ${esc(card)} عن ا/محمد طه$`) });

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  let { page, ctx } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/treasury?perm_for=${CASH}`); await settle(page); await page.waitForTimeout(800);
  check("المالك يرى الصفحة كاملة وشريط «تضبط ما يظهر لـ ا/محمد طه»", await vis(page.getByText(/تضبط ما يظهر لـ ا\/محمد طه/)) && await vis(page.getByTestId("card-balance")));
  check("كارت الرصيد مخفي عنه (الصلاحية مقفولة)", await vis(sw(page, "إظهار", BAL)));
  check("كارت الصافي مخفي عنه", await vis(sw(page, "إظهار", NET)));
  await page.screenshot({ path: `${OUT}/pb1-before.png` });
  await sw(page, "إظهار", BAL).first().click(); await page.waitForTimeout(400);
  check("ضغطة واحدة: كارت الرصيد بقى «ظاهر»", await vis(sw(page, "إخفاء", BAL)));
  check("باقي الكروت فضلت مخفية (اللي اخترته بس اللي يظهر)", await vis(sw(page, "إظهار", NET)));
  await page.screenshot({ path: `${OUT}/pb2-after-click.png` });
  await page.getByRole("button", { name: "حفظ", exact: true }).click(); await page.waitForTimeout(600);
  const dlg = page.getByTestId("perm-save-summary");
  const txt = await dlg.innerText().catch(() => "");
  check("«حفظ» يفتح شاشة التأكيد", await vis(dlg));
  check("التأكيد فيه «أرصدة الخزينة والأوعية: مخفي ← ظاهر»", /أرصدة الخزينة والأوعية[^\n]*مخفي ← ظاهر/.test(txt), txt.replace(/\n/g, " | ").slice(0, 400));
  check("التأكيد فيه «سيظهر» بكارت الرصيد و«سيختفي» بكارت الصافي", /سيظهر[\s\S]*رصيد الخزينة الآن/.test(txt) && /سيختفي[\s\S]*صافي حركة الخزينة/.test(txt));
  check("مفيش حفظ لسه قبل التأكيد", !db.calls.some((c) => c.rpc === "save_user_permissions"));
  await page.screenshot({ path: `${OUT}/pb3-confirm.png` });
  await page.getByRole("button", { name: "تأكيد الحفظ" }).click(); await page.waitForTimeout(1000);
  const save = db.calls.find((c) => c.rpc === "save_user_permissions");
  const rows = save?.body.p_rows ?? [];
  check("الحفظ فتح «أرصدة الخزينة والأوعية» له", rows.some((r) => r.key === "treasury_balances.view" && r.allowed === true), JSON.stringify(rows).slice(0, 300));
  // the other cards were already hidden for him by their own default (no row needed); only one card was opened
  // the other cards follow «الخزينة» (open for him), so they are saved hidden; no card but the balance one is opened
  check("الكروت التانية اتحفظت مخفية ومفيش كارت تاني اتفتح", rows.some((r) => /\.card_[a-z0-9]+\.view$/.test(r.key) && r.allowed === false)
    && rows.filter((r) => /\.card_[a-z0-9]+\.view$/.test(r.key) && r.allowed === true).length <= 1);
  const e1 = db.calls.filter((c) => c.pageerror); if (e1.length) check("مفيش أخطاء في الصفحة (المالك)", false, e1.map((x) => x.pageerror).join(" | "));
  await ctx.close();

  // the employee himself
  ({ page, ctx } = await open(browser, db, CASH));
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page); await page.waitForTimeout(800);
  check("الموظف: شايف كارت الرصيد", await vis(page.getByTestId("card-balance")));
  check("الموظف: مش شايف كارت الصافي", !(await vis(page.getByText("صافي حركة الخزينة في الفترة (دخل − خرج)"))));
  check("الموظف: مفيش «أرصدة الخزينة غير متاحة لدورك»", !(await vis(page.getByText(/غير متاحة لدورك/))));
  await page.screenshot({ path: `${OUT}/pb4-employee.png` });
  const e2 = db.calls.filter((c) => c.pageerror); if (e2.length) check("مفيش أخطاء في الصفحة (الموظف)", false, e2.map((x) => x.pageerror).join(" | "));
  await ctx.close();
  await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})().catch((e) => { console.error("FATAL", e); process.exit(1); });

// 0339 (owner «نفذ» 2026-12-08): shared / dedicated vessel numbers. The vessel's arrow opens the numbers table (الرقم ·
// الرصيد · دخل · خرج · العمولة · المتاح · الحالة · آخر حركة: الفرع · التاريخ · التوقيت · المبلغ · المستخدم); a number's arrow
// opens its card under it. A shared number shows the WHOLE number (every branch) with «منه <الفرع>», its period in every
// branch and «المتاح» on the whole number even when the setting is «نصيب الفرع»; a number dedicated to another branch is not
// shown; the last movement refreshes by itself (≈ 20 s). Database faked.
// Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/shared-numbers.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "1329f6cc-0000-0000-0000-000000000001";
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
const ACC1 = "4830d903-00ed-4a79-b64a-fec7cc465bb2", ACC2 = "c7925658-c4c8-4244-b69c-1808c2001fdc", ACC3 = "d1d1d1d1-0000-4000-8000-000000000003";
const B2 = "f2b47364-0000-0000-0000-000000000002";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const uuid = (i) => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}`;
const tr = (i, type, method, amount, date, extra = {}) => ({ id: uuid(i), branch_id: B1, tenant_id: T, type, category: type === "income" ? "sale" : "expense",
  amount, description: `حركة ${i}`, payment_method: method, transaction_date: date, created_at: `${date}T10:00:00Z`, reference_number: `R${i}`,
  vessel_account_id: null, transfer_to_account: null, transfer_from_account: null, is_fee: false, reference_id: null, created_by: OWNER, ...extra });
function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 },
      { id: B2, name: "مكتب ومخزن شلبى", code: "B2", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], vessel_access: [],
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
      { payment_method: "vodafone", label: "فودافون كاش", kind: "wallet", is_enabled: true, show_in_payments: true, fee_type: "fixed", fee_value: 0, tenant_id: T },
      { payment_method: "paymob", label: "PayMob", kind: "wallet", is_enabled: true, show_in_payments: false, fee_type: "fixed", fee_value: 0 },
      { payment_method: "safe", label: "الخزينة", kind: "wallet", is_enabled: true, show_in_payments: false, fee_type: "fixed", fee_value: 0 },
      { payment_method: "company_offers", label: "خصومات / عروض الشركات", kind: "virtual", is_enabled: true, show_in_payments: false, fee_type: "fixed", fee_value: 0 },
    ],
    settings: [{ scope: T, tenant_id: T, key: "vessel_available_basis", value: "branch" }],
    vessel_accounts: [
      { id: ACC1, payment_method: "vodafone", holder_name: "ا/محمود علاء ضيف", account_number: "01032890092", is_active: true, sort_order: 0, employee_id: null, notes: null, daily_limit: 60000, monthly_limit: 200000, tenant_id: T, branch_id: null },
      { id: ACC2, payment_method: "vodafone", holder_name: "احمد ناصر A&N", account_number: "01080778055", is_active: true, sort_order: 1, employee_id: null, notes: null, daily_limit: null, monthly_limit: null, tenant_id: T, branch_id: B1 },
      { id: ACC3, payment_method: "vodafone", holder_name: "رقم شلبى", account_number: "01011111111", is_active: true, sort_order: 2, employee_id: null, notes: null, daily_limit: null, monthly_limit: null, tenant_id: T, branch_id: B2 }],
    vab: [
      { payment_method: "vodafone", vessel_account_id: ACC1, holder_name: "ا/محمود علاء ضيف", account_number: "01032890092", is_active: true, balance: 7000, movements: 7 },
      { payment_method: "vodafone", vessel_account_id: ACC2, holder_name: "احمد ناصر A&N", account_number: "01080778055", is_active: true, balance: 4700, movements: 4 },
      { payment_method: "vodafone", vessel_account_id: ACC3, holder_name: "رقم شلبى", account_number: "01011111111", is_active: true, balance: 0, movements: 0 },
    ],
    usage: [
      { id: ACC1, payment_method: "vodafone", holder_name: "ا/محمود علاء ضيف", account_number: "01032890092", is_active: true, daily_limit: 60000, monthly_limit: 200000, sent_today: 0, sent_month: 41904, balance: 18338.5, sent_count_today: 0, last_sent_at: null },
      { id: ACC2, payment_method: "vodafone", holder_name: "احمد ناصر A&N", account_number: "01080778055", is_active: true, daily_limit: null, monthly_limit: null, sent_today: 0, sent_month: 0, balance: 4700 },
    ],
    moves: [
      { id: ACC1, scope_branch_id: null, scope_branch_name: null, last_branch_id: B2, last_branch_name: "مكتب ومخزن شلبى", last_date: "2026-12-08", last_at: "2026-12-08T17:41:00Z", last_amount: 2500, last_user: "ا/محمد طه", period_in: 193299.98, period_out: 174953.98, period_fee: 7.5, fee_count: 2 },
      { id: ACC2, scope_branch_id: B1, scope_branch_name: "معرض سكة تلة", last_branch_id: B1, last_branch_name: "معرض سكة تلة", last_date: "2026-12-07", last_at: "2026-12-07T12:15:00Z", last_amount: -600, last_user: "ا/محمود علاء ضيف", period_in: 4700, period_out: 0, period_fee: 0, fee_count: 0 },
      { id: ACC3, scope_branch_id: B2, scope_branch_name: "مكتب ومخزن شلبى", last_branch_id: null, last_branch_name: null, last_date: null, last_at: null, last_amount: null, last_user: null, period_in: 0, period_out: 0, period_fee: 0, fee_count: 0 },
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
      if (name === "set_vessel_access") return json(3);
      if (name === "get_branch_wallet_balances") return json([{ cash_balance: 1000, vodafone_balance: 500, instapay_balance: 0, bank_balance: 0, other_balance: 700, total_balance: 2200 }]);
      if (name === "vessel_account_balances") return json(db.vab);
      // 0364: «كشف حركة الرقم» with the number's balance after every row (owner's chain of 10/12)
      if (name === "vessel_account_statement") {
        const row = (vn, br, type, amount, bal, hh) => ({ id: vn, transaction_date: TODAY, created_at: `${TODAY}T${hh}:00+02:00`, moved_at: `${TODAY}T${hh}:00+02:00`,
          branch_name: br, type, category: type === "income" ? "تحصيل" : "مدفوعات", amount, is_fee: false, description: null, reference_number: null, other_account: null, voucher_number: vn, balance_after: bal });
        return json([row("PV-9726", "عبدالمنعم", "expense", 3000, 5238.58, "15:14"), row("PV-9727", "سكة", "expense", 5000, 238.58, "15:15"),
          row("RV-7995", "شلبى", "income", 8000, 8238.58, "15:44"), row("PV-9728", "سكة", "expense", 1840, 6398.58, "15:45"), row("PV-9730", "شلبى", "expense", 525, 5873.58, "15:48")]);
      }
      // 0363: the shared wallet = one balance for every branch
      if (name === "branch_spendable") return json([
        { payment_method: "cash", shared: false, spendable: 1000, branch_part: 1000 },
        { payment_method: "vodafone", shared: true, spendable: 25000, branch_part: 500 }]);
      if (name === "vessel_account_usage" || name === "vessel_accounts_usage") return json(db.usage);
      if (name === "vessel_account_last_moves") return json(db.moves);
      if (name === "vessel_account_branch_parts") return json((body.p_ids || []).flatMap((id) => [
        { account_id: id, branch_id: "b-sk", branch: "معرض سكة تلة", balance: 7000 },
        { account_id: id, branch_id: "b-ab", branch: "معرض عبدالمنعم الغربى", balance: -1661.5 },
        { account_id: id, branch_id: "b-sh", branch: "مكتب ومخزن شلبى", balance: 13000 }]));
      if (name === "treasury_balance_after") return json((body.p_ids || []).map((id, i) => ({ id, balance_after: 100000 - i })));
      if (name === "treasury_row_links") return json((body.p_ids || []).map((id) => ({ id, account_name: Number(id.slice(-3)) % 2 ? "جارحي" : "اسامة الراعى الصالح", src_type: null,
        ...(id === uuid(6) ? { cancelled_voucher_id: "v-0099", cancelled_voucher_number: "PV-99" } : {}) })));
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { let b = null; try { b = req.postDataJSON(); } catch {} db.calls.push({ table, method, body: b, q: decodeURIComponent(url.search) }); return json([]); }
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
const txt = (loc) => loc.first().innerText().catch(() => "");

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { page, ctx } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  const tog = page.getByTestId("vessels-toggle-all");
  check("«إظهار باقي الأوعية» sits next to Excel / PDF", await tog.isVisible().catch(() => false)
    && (await tog.evaluate((b) => b.parentElement?.querySelector('[data-testid="vessels-export-excel"]') != null)), await txt(tog));
  check("before: only the cash drawer, the empty vessels are not listed", !(await page.getByTestId("card-channel-company_offers").isVisible().catch(() => false)));
  await tog.click(); await page.waitForTimeout(400);
  check("after: every vessel, also an empty one (خصومات / عروض الشركات)", await page.getByTestId("card-channel-company_offers").isVisible().catch(() => false)
    && await page.getByTestId("card-channel-vodafone").isVisible().catch(() => false));
  check("the button now says «إخفاء الباقي»", (await txt(tog)).includes("إخفاء الباقي"));
  // 0363 (owner «طبق» 2026-12-10): a shared vessel shows the WHOLE wallet, with this branch's own part under it
  const vb = (await txt(page.getByTestId("vessel-balance-vodafone"))).replace(/\s+/g, " ");
  check("shared vessel: whole wallet 25,000 + «مشتركة — منها في الفرع 500»", vb.includes("25,000") && vb.includes("مشتركة") && vb.includes("500"), vb);
  check("cash keeps the branch's own balance, no shared line", (await page.getByTestId("vessel-shared-cash").count()) === 0);
  await page.getByTestId("vessels-card").screenshot({ path: `${OUT}/shared-wallet-card.png` }).catch(() => {});
  check("closed vessel shows no numbers table", !(await page.getByTestId("numbers-table").isVisible().catch(() => false)));
  await page.getByTestId("vessel-toggle-vodafone").click(); await page.waitForTimeout(500);
  const table = page.getByTestId("numbers-table");
  check("the vessel arrow opens the numbers table", await table.isVisible().catch(() => false));
  const head = await txt(table.locator("thead"));
  check("headers incl. «آخر حركة» with 5 columns", ["الرقم", "الرصيد / المتاح", "دخل", "خرج", "العمولة", "الحالة", "آخر حركة", "الفرع", "التاريخ", "التوقيت", "المبلغ", "المستخدم"].every((w) => head.includes(w)), head.replace(/\s+/g, " "));
  check("a number dedicated to another branch is not shown", !(await page.getByTestId(`number-row-${ACC3}`).isVisible().catch(() => false)));
  const r1 = page.getByTestId(`number-row-${ACC1}`), r2 = page.getByTestId(`number-row-${ACC2}`);
  // owner «طبق» 2026-12-09: ONE column «الرصيد / المتاح» = the whole wallet (a shared number); each branch's part is in the card
  check("shared: «الرصيد / المتاح» = whole number 18,338.5", (await txt(r1.getByTestId("number-balance"))).includes("18,338.5"), await txt(r1.getByTestId("number-balance")));
  check("shared: no «منه …» line and no «المتاح» column", (await r1.getByTestId("number-share").count()) === 0 && (await r1.getByTestId("number-left").count()) === 0);
  check("shared: status «مشترك»", (await txt(r1.getByTestId("number-scope"))) === "مشترك");
  const rowText = (await txt(r1)).replace(/\s+/g, " ");
  check("shared: period of every branch (193,300 in / 174,954 out / fee 8)", rowText.includes("193,300") && rowText.includes("174,954"), rowText);
  check("last movement: branch / date / time / amount / user", (await txt(r1.getByTestId("last-branch"))) === "شلبى" && (await txt(r1.getByTestId("last-date"))) === "08/12/2026"
    && (await txt(r1.getByTestId("last-time"))) === "7:41 م" && (await txt(r1.getByTestId("last-amount"))) === "+2,500" && (await txt(r1.getByTestId("last-user"))) === "ا/محمد طه",
    [await txt(r1.getByTestId("last-branch")), await txt(r1.getByTestId("last-date")), await txt(r1.getByTestId("last-time")), await txt(r1.getByTestId("last-amount")), await txt(r1.getByTestId("last-user"))].join(" | "));
  check("dedicated: «مخصص لـ معرض سكة تلة», branch balance, no share line", (await txt(r2.getByTestId("number-scope"))).includes("مخصص لـ سكة تلة")
    && (await txt(r2.getByTestId("number-balance"))).trim() === "4,700" && (await txt(r2.getByTestId("last-amount"))) === "−600");
  // the number's arrow opens its card under it
  check("number card closed at first", !(await page.getByTestId(`number-card-${ACC1}`).isVisible().catch(() => false)));
  await page.getByTestId(`number-toggle-${ACC1}`).click(); await page.waitForTimeout(400);
  const card = page.getByTestId(`number-card-${ACC1}`);
  check("the number's arrow opens its card", await card.isVisible().catch(() => false));
  const sb = await txt(card.getByTestId("shared-balance"));
  check("card of a shared number: «رصيد الرقم في كل الفروع» 18,338.50 + «منه معرض سكة تلة»", sb.includes("رصيد الرقم في كل الفروع") && sb.includes("18,338.5") && sb.includes("منه معرض سكة تلة"), sb.replace(/\s+/g, " "));
  check("card shows limits and «المتاح للإرسال الآن»", (await txt(card.getByTestId("allowed-now"))).includes("18,339"), await txt(card.getByTestId("allowed-now")));
  // owner 2026-12-09 «لما ندخل بالتفاصيل نعرف الفرع دة له اية وعليه اية»: the card lists every branch's part (دخّل / صرف — owner «تمام» 2026-12-12: no negative per branch)
  const parts = (await txt(page.getByTestId(`number-parts-${ACC1}`))).replace(/\s+/g, " ");
  check("card: each branch دخّل / صرف and the whole wallet", /معرض سكة تلة 7,000.*دخّل/.test(parts) && /عبدالمنعم.*1,661.5.*صرف/.test(parts) && /المحفظة كلها 18,338.5/.test(parts), parts);
  // 0364 (owner «نفذ» 2026-12-10): «كشف حركة الرقم» — the balance after every row, line by line
  await page.getByTestId(`number-statement-${ACC1}`).scrollIntoViewIfNeeded().catch(() => {});
  await page.getByTestId(`number-statement-${ACC1}`).locator("xpath=ancestor::td[1]").screenshot({ path: `${OUT}/number-statement-place.png` }).catch(() => {});
  await page.getByTestId(`number-statement-${ACC1}`).click(); await page.waitForTimeout(800);
  const sum = (await txt(page.getByTestId("number-statement-summary"))).replace(/\s+/g, " ");
  check("statement: opening 8,238.58 and closing 5,873.58", sum.includes("8,238.58") && sum.includes("5,873.58"), sum);
  const chain = [];
  for (const vn of ["PV-9726", "PV-9727", "RV-7995", "PV-9728", "PV-9730"]) chain.push((await txt(page.getByTestId(`ns-bal-${vn}`))).replace(/\s+/g, ""));
  check("statement: balance after each row 5,238.58 → 238.58 → 8,238.58 → 6,398.58 → 5,873.58", chain.join("|").replace(/ج\.م/g, "") === "5,238.58|238.58|8,238.58|6,398.58|5,873.58", chain.join(" | "));
  await page.getByRole("dialog").screenshot({ path: `${OUT}/number-statement.png` }).catch(() => {});
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  const wraps = await table.locator("tbody tr").first().evaluate((tr) => [...tr.querySelectorAll("td")].some((td) => td.getClientRects().length && td.innerText.includes("\n") && !td.querySelector("[data-testid=number-share]") && !td.querySelector(".block")));
  check("cells do not wrap (one line each)", !wraps);
  const fit = await table.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
  check("at 1440 px (≈1,000 px for the table) it scrolls sideways", fit.sw > fit.cw, JSON.stringify(fit));
  const cardBox = await card.locator("[data-testid^=vessel-row-]").boundingBox(), tb = await table.boundingBox();
  check("the open card stays inside the visible width", cardBox && tb && cardBox.width <= tb.width + 1, `${cardBox?.width} / ${tb?.width}`);
  await page.screenshot({ path: `${OUT}/shared-numbers.png`, fullPage: false, clip: await table.boundingBox().then((b) => ({ x: 0, y: Math.max(0, b.y - 60), width: 1440, height: Math.min(900, b.height + 420) })) }).catch(() => {});
  // scrolled to the far end, the card is still where you look
  await table.evaluate((el) => { el.scrollLeft = -10000; }); await page.waitForTimeout(200);
  const cb2 = await card.locator("[data-testid^=vessel-row-]").boundingBox();
  check("scrolled sideways, the open card stays in view", cb2 && tb && cb2.x >= tb.x - 1 && cb2.x + cb2.width <= tb.x + tb.width + 1, `${Math.round(cb2?.x)}..${Math.round((cb2?.x ?? 0) + (cb2?.width ?? 0))} in ${Math.round(tb?.x)}..${Math.round((tb?.x ?? 0) + (tb?.width ?? 0))}`);
  await table.evaluate((el) => { el.scrollLeft = 0; });
  await page.setViewportSize({ width: 1920, height: 1000 }); await page.waitForTimeout(500);
  const wide = await table.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, card: Math.round(el.querySelector("[data-testid^=vessel-row-]")?.getBoundingClientRect().width ?? 0), tbl: Math.round(el.querySelector("table").getBoundingClientRect().width) }));
  check("on a wide screen (1920) the whole table fits, no sideways scroll", wide.sw <= wide.cw + 1, JSON.stringify(wide));
  await page.screenshot({ path: `${OUT}/shared-numbers-wide.png`, clip: await table.boundingBox().then((b) => ({ x: b.x - 10, y: Math.max(0, b.y - 50), width: b.width + 20, height: Math.min(700, b.height + 60) })) }).catch(() => {});
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.waitForTimeout(300);
  await page.getByTestId(`number-toggle-${ACC1}`).click(); await page.waitForTimeout(300);
  check("the arrow closes the card again", !(await page.getByTestId(`number-card-${ACC1}`).isVisible().catch(() => false)));
  // «على الخط»: another branch moves the number → the row follows by itself
  db.moves[0] = { ...db.moves[0], last_branch_name: "معرض عبدالمنعم الغربى", last_at: "2026-12-08T18:15:00Z", last_amount: -10000, last_user: "منى" };
  db.usage[0] = { ...db.usage[0], balance: 8338.5 };
  await page.waitForTimeout(21500);
  check("a movement of another branch shows by itself (≈ 20 s)", (await txt(r1.getByTestId("last-user"))) === "منى" && (await txt(r1.getByTestId("last-amount"))) === "−10,000" && (await txt(r1.getByTestId("last-time"))) === "8:15 م",
    `${await txt(r1.getByTestId("last-user"))} ${await txt(r1.getByTestId("last-amount"))}`);
  check("and the whole balance follows (8,338.5)", (await txt(r1.getByTestId("number-balance"))).includes("8,338.5"));
  // settings → طرق الدفع: each number says who uses it; a new one cannot be saved without the choice
  await page.goto(`${BASE}/admin/settings?tab=payments`); await settle(page); await page.waitForTimeout(800);
  const badges = await page.getByTestId("scope-badge").allInnerTexts().catch(() => []);
  check("settings: every number shows «مشترك لكل الفروع» / «مخصص لـ …»", badges.includes("مشترك لكل الفروع") && badges.some((b) => b.includes("مخصص لـ مكتب ومخزن شلبى")), badges.join(" | "));
  await page.getByRole("button", { name: "ضيف حساب" }).first().click(); await page.waitForTimeout(400);
  await page.getByText("اختر موظف أو «رقم من خارج الشركة»").first().click(); await page.waitForTimeout(300);
  await page.getByRole("option", { name: /رقم من خارج الشركة/ }).click(); await page.waitForTimeout(300);
  check("the scope question shows once the holder is chosen", await page.getByTestId("scope-choice").isVisible().catch(() => false));
  await page.getByPlaceholder("مثلًا: رقم أحمد").fill("رقم جديد"); await page.getByPlaceholder("010… أو IBAN").fill("01099999999");
  const before = db.calls.length;
  await page.getByRole("button", { name: "حفظ الحساب" }).click(); await page.waitForTimeout(600);
  const toastText = await page.locator("[data-sonner-toast]").allInnerTexts().catch(() => []);
  check("no choice → refused with a message, nothing saved", toastText.some((t) => t.includes("اختر من يستخدم الرقم")) && !db.calls.slice(before).some((c) => c.table === "vessel_accounts" && c.method === "POST"), toastText.join(" | "));
  await page.getByTestId("scope-branch").click(); await page.waitForTimeout(300);
  check("«مخصص لفرع» shows the branch list", await page.getByTestId("scope-branch-pick").isVisible().catch(() => false));
  await page.getByTestId("scope-branch-pick").click(); await page.waitForTimeout(200);
  await page.getByRole("option", { name: "مكتب ومخزن شلبى" }).click(); await page.waitForTimeout(200);
  await page.getByRole("button", { name: "حفظ الحساب" }).click(); await page.waitForTimeout(700);
  const ins = db.calls.slice(before).find((c) => c.table === "vessel_accounts" && c.method === "POST");
  check("saved with the chosen branch", ins && (Array.isArray(ins.body) ? ins.body[0] : ins.body)?.branch_id === B2, JSON.stringify(ins?.body ?? null).slice(0, 200));
  page.once("dialog", (d) => d.accept());
  const b2 = db.calls.length;
  await page.getByTestId(`scope-${ACC1}`).click(); await page.waitForTimeout(200);
  await page.getByRole("option", { name: "مخصص لـ مكتب ومخزن شلبى" }).click(); await page.waitForTimeout(700);
  const upd = db.calls.slice(b2).find((c) => c.table === "vessel_accounts" && c.method === "PATCH");
  check("changing a number's scope asks first, then saves it", upd && upd.body?.branch_id === B2 && upd.q.includes(ACC1), JSON.stringify(upd ?? null).slice(0, 200));
  const errs = db.calls.filter((c) => c.pageerror);
  check("no page errors", errs.length === 0, errs.map((e) => e.pageerror).join(" || ").slice(0, 400));
  console.log(results.join("\n"));
  console.log(results.filter((r) => r.startsWith("❌")).length === 0 ? "ALL PASS" : "SOME FAILED");
  await ctx.close(); await browser.close();
})();

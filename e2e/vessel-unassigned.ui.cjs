// 0418 «اختار الوعاء والرقم» (owner 2026-12-19): money on a vessel with no number opens a window by itself for the owner, with every
// movement that made it; he picks the number + reason, sees «ما سيحدث», then «راجع قبل التنفيذ», then it saves. Database faked.
// Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/vessel-unassigned.ui.cjs
// (base copied from shared-numbers) 0339 (owner «نفذ» 2026-12-08): shared / dedicated vessel numbers. The vessel's arrow opens the numbers table (الرقم ·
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
      { payment_method: "vodafone", vessel_account_id: null, holder_name: null, account_number: null, is_active: true, balance: -3950, movements: 3 },
    ],
    usage: [
      { id: ACC1, payment_method: "vodafone", holder_name: "ا/محمود علاء ضيف", account_number: "01032890092", is_active: true, daily_limit: 60000, monthly_limit: 200000, sent_today: 0, sent_month: 41904, balance: 18338.5, sent_count_today: 0, last_sent_at: null },
      { id: ACC2, payment_method: "vodafone", holder_name: "احمد ناصر A&N", account_number: "01080778055", is_active: true, daily_limit: null, monthly_limit: null, sent_today: 0, sent_month: 0, balance: 4700 },
    ],
    unassigned: { amount: -3950, since: "2026-12-10T17:02:23Z", rows: [
      { kind: "till", id: "t1", at: "2026-12-04T20:35:27Z", day: "2026-12-04", type: "income", effect: 2500, amount: 2500, category: "sales", description: "فاتورة IN48396", reference: null,
        from_account: "mahmoudashraf781998@instapay", to_account: null, voucher: "RV-7861", party: "محمود اشرف", by: "ا/محمود علاء ضيف", entered_at: "2026-12-04T20:35:27Z" },
      { kind: "till", id: "t2", at: "2026-12-05T19:23:11Z", day: "2026-12-05", type: "income", effect: 1450, amount: 1450, category: "sales", description: "فاتورة IN48408", reference: null,
        from_account: "sabah_mahmoud2@INSTAPAY.COM", to_account: null, voucher: "RV-7880", party: "صباح محمود", by: "ا/محمود علاء ضيف", entered_at: "2026-12-05T19:23:11Z" },
      { kind: "till", id: "t3", at: "2026-12-10T21:06:00Z", day: "2026-12-10", type: "expense", effect: -5000, amount: 5000, category: "transfer", description: "تحويل لفرع مكتب ومخزن شلبى: تسوية المحفظة المشتركة VC00064 — جزء الفرع 5,000.00", reference: null,
        from_account: null, to_account: null, voucher: null, party: null, by: "احمد ناصر", entered_at: "2026-12-10T21:06:00Z" },
      { kind: "alloc", id: "a1", at: "2026-12-10T21:06:00Z", day: "2026-12-10", type: "income", effect: 1050, amount: 1050, category: "توزيع على الأرقام", description: "توزيع ضمن تسوية الوعاء VC00066", reference: "VA00044",
        number_holder: "احمد ناصر A&N", number: "01080778055", by: "احمد ناصر", entered_at: "2026-12-10T21:06:00Z" },
      { kind: "till", id: "t4", at: "2026-12-12T09:00:00Z", day: "2026-12-12", type: "expense", effect: -3950, amount: 3950, category: "مدفوعات موردين", description: "سند صرف بدون رقم", reference: null,
        from_account: null, to_account: null, voucher: "PV-9790", party: "مورد عام", by: "ا/محمد طه", entered_at: "2026-12-12T09:00:00Z" } ] },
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
      if (name === "vessel_unassigned_detail") return json(db.unassigned);
      if (name === "assign_unassigned_to_number") { db.vab = db.vab.filter((r) => r.vessel_account_id); return json({ id: "va", number: "VA00058", amount: -3950, before: 4700, after: 750 }); }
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
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => { window.__E2E_REVIEW__ = true; });
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page); await page.waitForTimeout(800);
  const dlg = page.getByTestId("unassigned-dialog");
  check("owner: the window opens by itself", await dlg.isVisible().catch(() => false));
  check("amount chip «خرج 3,950»", (await txt(page.getByTestId("unassigned-amount"))).includes("خرج") && (await txt(page.getByTestId("unassigned-amount"))).includes("3,950"), await txt(page.getByTestId("unassigned-amount")));
  const rowsTxt = (await txt(page.getByTestId("unassigned-rows"))).replace(/\s+/g, " ");
  check("every movement with voucher, account, from / to, text, who", ["RV-7861", "محمود اشرف", "mahmoudashraf781998@instapay", "فاتورة IN48396", "ا/محمود علاء ضيف", "VA00044", "PV-9790", "مورد عام", "ا/محمد طه"].every((w) => rowsTxt.includes(w)), rowsTxt.slice(0, 300));
  await page.screenshot({ path: `${OUT}/unassigned-1-open.png` });
  const box = await dlg.boundingBox();
  check("the window sits inside the screen", box && box.x >= 0 && box.x + box.width <= 1281 && box.y >= 0 && box.y + box.height <= 901, JSON.stringify(box));
  const fit = await dlg.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
  check("the window does not scroll sideways (the table scrolls inside its box)", fit.sw <= fit.cw + 1, JSON.stringify(fit));
  check("save is faded until a number and a reason", (await txt(page.getByTestId("shell-problem"))).includes("اختر الرقم"));
  await page.getByTestId("unassigned-number").click(); await page.waitForTimeout(200);
  await page.getByRole("option", { name: /احمد ناصر A&N/ }).click(); await page.waitForTimeout(200);
  await page.locator("#unassigned-reason").fill("المبلغ ده اتسوّى قبل كده");
  const eff = (await txt(page.getByTestId("unassigned-effect"))).replace(/\s+/g, " ");
  check("«ما سيحدث»: number 4,700 → 750, بدون رقم → 0", eff.includes("4,700") && eff.includes("750") && eff.includes("مبلغ بدون رقم"), eff);
  await page.screenshot({ path: `${OUT}/unassigned-2-filled.png` });
  await page.getByTestId("unassigned-save").click(); await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/unassigned-3-review.png` });
  const reviewTxt = (await page.locator("[role=dialog]").last().innerText().catch(() => "")).replace(/\s+/g, " ");
  check("«راجع قبل التنفيذ» opens before saving", reviewTxt.includes("نقل مبلغ بدون رقم إلى رقم") && !db.calls.some((c) => c.rpc === "assign_unassigned_to_number"), reviewTxt.slice(0, 200));
  await page.locator("[role=dialog]").last().getByRole("button", { name: "انقل إلى الرقم" }).click(); await page.waitForTimeout(1200);
  const call = db.calls.find((c) => c.rpc === "assign_unassigned_to_number");
  check("saved with branch, vessel, number and reason", call && call.body.p_account === ACC2 && call.body.p_method === "vodafone" && call.body.p_reason === "المبلغ ده اتسوّى قبل كده", JSON.stringify(call?.body ?? null));
  await settle(page);
  check("after saving the row is gone", (await page.getByTestId("unassigned-vodafone").count()) === 0);
  const errs = db.calls.filter((c) => c.pageerror);
  check("no page errors", errs.length === 0, errs.map((e) => e.pageerror).join(" || ").slice(0, 400));
  console.log(results.join("\n"));
  console.log(results.filter((r) => r.startsWith("❌")).length === 0 ? "ALL PASS" : "SOME FAILED");
  await ctx.close(); await browser.close();
})();

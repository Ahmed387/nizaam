// «راجع قبل التنفيذ» (owner 2026-12-11: «شاشة تاكيد قبل عمل نقل او تسوية … يظهر فيها اللي هيتنفذ»). Harness from
// live-moment / datetime-perms; the page is switched on for this test with window.__E2E_REVIEW__.
// (harness from datetime-perms) «التاريخ والوقت» for employees (migration 0330, owner «نفذ» 2026-12-05 «عاوز التاريخ والوقت وما يخصهما في الصلاحيات
// افعلها للموظفين»): a cashier sees no date / hour fields until the owner opens the keys for him in that branch; then the
// vessel transfer has its date and hour, the voucher its hour, the vessel count its date and hour, and the till rows
// «تعديل الساعة». Database faked in the browser (harness of leave-page.ui.cjs).
// Run: build + vite preview :4173, then node e2e/datetime-perms.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = process.env.BASE || "http://127.0.0.1:4173";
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
    voucher_categories: [{ id: "cat-tr", name: "مصروفات نقل", type: "payment", is_active: true, is_system: false, system_key: null, tenant_id: T }],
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
const BASE_PERMS = ["treasury.view", "vessel_transfers.create", "payment_vouchers.create", "receipt_vouchers.create", "vessel_counts.create"];


const cairoHM = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
const near = (a, b) => { const m = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5)); return Math.abs(m(a) - m(b)) <= 1; };


(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb(); db.counts = [];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  db.treasury = db.treasury.map((r) => ({ ...r, transaction_date: today, created_at: `${today}T08:00:00Z` }));
  const { ctx, page } = await open(browser, db, OWNER);
  await page.addInitScript(() => { window.__E2E_REVIEW__ = true; });
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  const rpcs = (n) => db.calls.filter((c) => c.rpc === n).length;

  // A) payment voucher
  await page.getByTestId("new-payment-voucher").first().click(); await page.waitForTimeout(800);
  const dlg = page.locator("[role=dialog]").filter({ has: page.getByRole("button", { name: "حفظ السند" }) });
  await dlg.getByRole("combobox").first().click(); await page.waitForTimeout(300);
  await page.getByRole("option", { name: "مصروفات نقل" }).click().catch(() => {}); await page.waitForTimeout(300);
  await dlg.locator('input[type="number"]').first().fill("150");
  await dlg.locator("textarea").first().fill("نقل شاشات من المخزن").catch(() => {});
  await page.screenshot({ path: `${OUT}/review-debug.png` });
  await page.getByRole("button", { name: "حفظ السند" }).evaluate((b) => b.click()); await page.waitForTimeout(700);
  const rp = page.getByTestId("review-page");
  check("A1. الضغط على الحفظ يفتح «راجع قبل التنفيذ» ولا يحفظ شيئًا", await vis(rp) && rpcs("create_manual_voucher") + rpcs("create_manual_voucher_at") === 0);
  const title = await page.getByTestId("review-title").innerText().catch(() => "");
  const rows = await page.getByTestId("review-rows").innerText().catch(() => "");
  check("A2. العنوان «سند صرف» والبيانات كلها ظاهرة", title.includes("سند صرف") && ["التاريخ والوقت", "الفرع", "معرض سكة تلة", "طريقة الدفع", "التصنيف", "مصروفات نقل"].every((w) => rows.includes(w)), `${title} | ${rows.replace(/\n/g, " / ").slice(0, 300)}`);
  check("A3. المبلغ 150", (await page.getByTestId("review-amount").innerText().catch(() => "")).includes("150"));
  await page.screenshot({ path: `${OUT}/review-voucher.png` });
  await page.getByTestId("review-back").click(); await page.waitForTimeout(500);
  check("A4. «رجوع للتعديل» يرجع للنافذة بكل اللي اتكتب", !(await vis(rp)) && (await dlg.locator('input[type="number"]').first().inputValue()) === "150" && rpcs("create_manual_voucher") + rpcs("create_manual_voucher_at") === 0);
  // owner 2026-12-12: with something really TYPED (a trusted keystroke), «تأكيد وتنفيذ» asked «هل تريد إغلاق النافذة؟»
  await dlg.locator("textarea").first().click(); await page.keyboard.type(" كتابة حقيقية"); await page.waitForTimeout(200);
  await page.getByRole("button", { name: "حفظ السند" }).evaluate((b) => b.click()); await page.waitForTimeout(700);
  await page.getByTestId("review-confirm").click(); await page.waitForTimeout(1200);
  check("A5ب. بعد «تأكيد وتنفيذ» لا يظهر «هل تريد إغلاق النافذة؟»", (await page.getByText("هل تريد إغلاق النافذة؟").count()) === 0);
  check("A5. «تأكيد وتنفيذ» يحفظ مرة واحدة", rpcs("create_manual_voucher") + rpcs("create_manual_voucher_at") === 1, String(rpcs("create_manual_voucher")));
  await page.keyboard.press("Escape").catch(() => {}); await page.waitForTimeout(400);
  await page.getByRole("button", { name: "الإغلاق دون حفظ" }).click().catch(() => {}); await page.waitForTimeout(400);

  // B) vessel transfer (FormShell)
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  await page.getByTestId("treasury-actions").click(); await page.waitForTimeout(300);
  await page.getByTestId("treasury-actions-menu").locator("[role=menuitem]", { hasText: /تحويل بين الأوعية/ }).first().click(); await page.waitForTimeout(700);
  const vt = page.getByTestId("vessel-transfer-dialog");
  await vt.getByRole("combobox").nth(0).click(); await page.waitForTimeout(300);
  await page.getByRole("option", { name: /نقدي/ }).first().click().catch(() => {}); await page.waitForTimeout(300);
  await vt.getByRole("combobox").nth(1).click(); await page.waitForTimeout(300);
  await page.getByRole("option", { name: "PayMob" }).click().catch(() => {}); await page.waitForTimeout(300);
  const amt = page.getByTestId("vessel-transfer-amount");
  await ((await amt.evaluate((e) => e.tagName)) === "INPUT" ? amt : amt.locator("input")).first().fill("300");
  await page.getByTestId("vessel-transfer-save").evaluate((b) => b.click()); await page.waitForTimeout(700);
  const rows2 = await page.getByTestId("review-rows").innerText().catch(() => "");
  check("B1. تحويل بين الأوعية: المراجعة فيها من / إلى / العمولة", await vis(rp) && rows2.includes("PayMob") && rows2.includes("العمولة") && rpcs("transfer_between_vessels") === 0, rows2.replace(/\n/g, " / ").slice(0, 200));
  check("B2. «ما سيحدث»: الوعاء الأول يقل والتاني يزيد", (await page.getByTestId("review-effects").innerText().catch(() => "")).includes("300"));
  await page.screenshot({ path: `${OUT}/review-vessel-transfer.png` });
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  check("B3. Escape = رجوع، لا شيء اتحفظ", !(await vis(rp)) && rpcs("transfer_between_vessels") === 0 && await vis(vt));
  await page.getByTestId("vessel-transfer-save").evaluate((b) => b.click()); await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/review-debug2.png` });
  await page.getByTestId("review-confirm").click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(1000);
  check("B4. التأكيد يحوّل", rpcs("transfer_between_vessels") === 1);
  check("C. لا أخطاء", !db.calls.some((c) => c.pageerror), db.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));
  await ctx.close();
  await browser.close();
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
})();

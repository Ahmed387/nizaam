// Owner 2026-12-05 (video): (1) a window with typed data does not close silently on a click outside / Escape / ✕ — it asks
// «هل تريد إغلاق النافذة؟»; (2) every payment by transfer asks «العمولة علينا ولا على العميل/المورد؟» before saving;
// (3) a vessel switched off («مُفعّل» off) is gone from the treasury page with its balance (answer «أ»).
// Database faked in the browser (harness of contact-transfer.ui.cjs). Run: build + vite preview :4173, then node e2e/close-guard-fees.ui.cjs, owner «نفذ» 2026-12-05): the till's «⋮ إجراءات» shows it only to the owner and to whoever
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
  for (const v of url.searchParams.getAll("or")) {
    const m = /payment_method\.not\.in\.\(([^)]*)\)/.exec(v);
    if (m) { const off = m[1].replace(/"/g, "").split(","); rows = rows.filter((r) => r.payment_method == null || !off.includes(String(r.payment_method))); }
  }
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
      if (name === "contact_side_balances") return json((body.p_contact_ids || []).map((id) => db.balances[id]).filter(Boolean));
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
const dialogOpen = (page) => page.locator("[role=dialog][data-state=open]").count().then((n) => n > 0);
const confirmShown = (page) => vis(page.getByTestId("confirm-dialog"));
function base() {
  const db = makeDb();
  db.contacts = []; db.balances = {}; db.counts = []; db.contact_transfers = [];
  db.voucher_categories = [{ id: "cat-r", tenant_id: T, name: "إيرادات أخرى", type: "receipt", is_active: true, is_system: false, sort_order: 1 }];
  return db;
}
async function openReceipt(page) {
  await page.getByRole("button", { name: /سند قبض جديد/ }).first().click(); await page.waitForTimeout(900);
}
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  try {
    // 1 nothing typed: a click outside closes as before
    {
      const db = base();
      const { ctx, page } = await open(browser, db, OWNER);
      await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
      await openReceipt(page);
      check("1 «سند قبض جديد» اتفتح", await dialogOpen(page));
      await page.mouse.click(30, 500); await page.waitForTimeout(700);
      check("1 من غير ما يكتب حاجة: الضغط بره يقفلها عادي ومن غير سؤال", !(await dialogOpen(page)) && !(await confirmShown(page)));
      // 2 the video: type a note, click outside by mistake
      await openReceipt(page);
      const notes = page.locator("[role=dialog] textarea").first();
      await notes.click(); await notes.type("wqe"); await page.waitForTimeout(300);
      await page.mouse.click(30, 500); await page.waitForTimeout(700);
      check("2 بعد الكتابة: الضغط بره مقفلش النافذة", await dialogOpen(page));
      check("2 وظهرت رسالة «هل تريد إغلاق النافذة؟»", await confirmShown(page) && /هل تريد إغلاق النافذة/.test(await page.getByTestId("confirm-dialog").innerText()));
      await page.screenshot({ path: `${OUT}/close-guard-ask.png` });
      await page.getByRole("button", { name: "البقاء في النافذة" }).click(); await page.waitForTimeout(500);
      check("2 «البقاء في النافذة»: النافذة باقية والكلام اللي اتكتب موجود", await dialogOpen(page) && (await notes.inputValue()) === "wqe");
      await page.keyboard.press("Escape"); await page.waitForTimeout(500);
      check("3 Escape بعد الكتابة: يسأل برضه", await dialogOpen(page) && await confirmShown(page));
      await page.getByRole("button", { name: "البقاء في النافذة" }).click(); await page.waitForTimeout(400);
      await page.getByTestId("dialog-x").last().click(); await page.waitForTimeout(500);
      check("4 زرار ✕ بعد الكتابة: يسأل برضه", await confirmShown(page));
      await page.getByRole("button", { name: "الإغلاق دون حفظ" }).click(); await page.waitForTimeout(700);
      check("4 «الإغلاق دون حفظ»: النافذة اتقفلت", !(await dialogOpen(page)));
      // 5 «إلغاء» = he chose to close: no question
      await openReceipt(page);
      await notes.click(); await notes.type("x"); await page.waitForTimeout(200);
      await page.locator("[role=dialog]").getByRole("button", { name: /^إلغاء$/ }).last().click(); await page.waitForTimeout(600);
      check("5 زرار «إلغاء» نفسه: يقفل من غير سؤال (هو اختار)", !(await dialogOpen(page)) && !(await confirmShown(page)));
      // 6 fee question on a transfer receipt
      await openReceipt(page);
      const dlg = page.locator("[role=dialog]").last();
      const combos = await dlg.getByRole("combobox").allInnerTexts();
      const at = combos.findIndex((t) => /نقدي|كاش/.test(t));
      if (at < 0) throw new Error("payment combobox not found: " + combos.join(" | "));
      await dlg.getByRole("combobox").nth(at).click(); await page.waitForTimeout(600);
      const opts = await page.getByRole("option").allInnerTexts();
      if (!opts.some((o) => /انستاباي/.test(o))) throw new Error("options: " + opts.join(" | ") + " :: combos " + combos.join(" | "));
      await page.getByRole("option", { name: /انستاباي/ }).first().click(); await page.waitForTimeout(600);
      const q = await vis(page.getByTestId("fee-bearer"));
      const txt = q ? await page.getByTestId("fee-bearer").innerText() : "";
      check("6 تحويل: يسأل الأول «العمولة علينا ولا على العميل؟» ولسه مفيش اختيارات العمولة", q && /العمولة علينا ولا على العميل/.test(txt) && !(await vis(page.getByText("عمولة ثابتة"))), txt);
      await page.getByTestId("fee-bearer-us").click(); await page.waitForTimeout(300);
      check("6 «علينا»: تظهر الشاشة المعروفة (لا يوجد عمولة / عمولة ثابتة / عمولة بنسبة %)",
        await vis(page.getByText("لا يوجد عمولة")) && await vis(page.getByText("عمولة ثابتة")) && await vis(page.getByText("عمولة بنسبة %")));
      await page.getByTestId("fee-bearer-other").click(); await page.waitForTimeout(300);
      check("6 «على العميل»: الشاشة تختفي ومكتوب إن مفيش عمولة بتتسجل", !(await vis(page.getByText("عمولة ثابتة"))) && /لا يُسجَّل عندنا أي عمولة/.test(await page.getByTestId("fee-hint").innerText()));
      await page.screenshot({ path: `${OUT}/fee-question.png` });
      const errs = db.calls.filter((x) => x.pageerror);
      check("7 مفيش أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" || ").slice(0, 300));
      await ctx.close();
    }
    // 8 PayMob switched off: gone from the treasury page with its balance
    {
      const db = base();
      db.transfer_fees = db.transfer_fees.map((f) => (f.payment_method === "paymob" ? { ...f, is_enabled: false } : f));
      db.vab = db.vab.concat([{ payment_method: "paymob", vessel_account_id: null, balance: 900, movements: 1, is_active: true },
        { payment_method: "safe", vessel_account_id: null, balance: -200, movements: 1, is_active: true }]);
      const { ctx, page } = await open(browser, db, OWNER);
      await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
      // show every period so the movements of all days are listed
      const body = await page.locator("body").innerText();
      await page.getByTestId("balance-vessels").click(); await page.waitForTimeout(500);
      const list = await page.locator("[data-testid^=balance-vessel-]").allInnerTexts();
      check("8 قايمة «رصيد الخزينة»: PayMob مش موجود", list.length > 0 && !list.some((t) => /PayMob/i.test(t)), list.join(" | "));
      const all = await page.getByTestId("balance-vessel-all").innerText().catch(() => "");
      check("8 «جميع الأوعية» نزل برصيده: 2,200 − 900 = 1,300", /1,300/.test(all), all);
      await page.keyboard.press("Escape"); await page.waitForTimeout(300);
      const treas = db.calls.filter((c) => c.table === "treasury" && c.get && c.get.includes("not.in"));
      check("8 الحركات والإجماليات بتتقرى من غير حركات PayMob", treas.length > 0, String(treas.length));
      await page.screenshot({ path: `${OUT}/vessel-off.png`, fullPage: true });
      const errs = db.calls.filter((x) => x.pageerror);
      check("8 مفيش أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" || ").slice(0, 300));
      void body;
      await ctx.close();
    }
    // 9 a page form (company settings): typing then leaving by a link asks «هل تريد مغادرة الصفحة؟»
    {
      const db = base();
      db.settings = [{ scope: T, key: "company", value: { name: "A & N", address: "", phone: "", tax_number: "", logo_url: "" } }];
      const { ctx, page } = await open(browser, db, OWNER);
      await page.goto(`${BASE}/admin/settings`); await settle(page);
      const name = page.locator("input").filter({ hasNot: page.locator("[type=search]") });
      const field = page.locator('input[value="A & N"]').first();
      const has = await vis(field);
      if (has) {
        await field.click(); await field.press("End"); await field.type(" 2"); await page.waitForTimeout(400);
        const link = page.locator("aside a[href], nav a[href]").filter({ hasNotText: /الإعدادات/ }).first();
        await link.click(); await page.waitForTimeout(700);
        const asked = await confirmShown(page) && /هل تريد مغادرة الصفحة/.test(await page.getByTestId("confirm-dialog").innerText());
        check("9 صفحة الإعدادات: بعد الكتابة، الخروج من لينك يسأل «هل تريد مغادرة الصفحة؟»", asked && /\/admin\/settings/.test(page.url()), page.url());
        if (asked) { await page.getByRole("button", { name: /البقاء/ }).click(); await page.waitForTimeout(300); }
      } else check("9 صفحة الإعدادات اتفتحت بخانة اسم الشركة", false, (await page.locator("body").innerText()).slice(0, 200));
      void name;
      await ctx.close();
    }
  } catch (e) { results.push("❌ crash " + String(e).slice(0, 300)); }
  await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

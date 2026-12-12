// «تعديل التحويل بين الفروع» (migration 0359, owner 2026-12-09/10): every field before receipt (FormShell, «قبل ← بعد»),
// after receipt within the grace a request that the receiving branch or the owner answers, cancel after receipt = owner only,
// the grace setting. Database faked in the browser.
// Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/transfer-edit-0359.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const MGR = "9aa41d69-13ef-41d8-a6ca-b6c722c95c62";
const CASHIER = "11111111-0000-4000-8000-000000000001";
const B1 = "1329f6cc-0000-0000-0000-000000000001", B2 = "7a9f9e1b-0000-0000-0000-000000000002";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const uuid = (p, i) => `${p}-0000-4000-8000-${String(i).padStart(12, "0")}`;
const tt = (i, o) => ({ id: uuid("dddddddd", i), tenant_id: T, from_branch_id: B1, to_branch_id: B2, amount: 1000, reason: "تجربة", payment_method: "instapay",
  fee_amount: 0, fee_mode: "none", fee_value: 0, reference_number: null, transferred_by: MGR, created_at: new Date(Date.now() - (i + 1) * 3600000).toISOString(), transfer_date: new Date().toISOString().slice(0, 10),
  acknowledged_at: null, rejected_at: null, approval_status: null, cancelled_at: null, cancel_reason: null, received_amount: null, returned_amount: null,
  received_method: null, edit_note: null, ...o });
const st = (i, o) => ({ id: uuid("eeeeeeee", i), tenant_id: T, from_branch_id: B1, to_branch_id: B2, product_id: uuid("ffffffff", 1), quantity: 2, status: "pending",
  group_id: uuid("cccccccc", 1), reason: "تجربة", transferred_by: MGR, created_at: "2026-11-25T10:00:00Z", transfer_date: "2026-11-25", received_quantity: null,
  hidden_for_branches: [], rejection_reason: null, confirmed_at: null, ...o });
function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an", tenant_id: T, is_active: true },
               { id: MGR, name: "محمود علاء", username: "ma", tenant_id: T, is_active: true },
               { id: CASHIER, name: "محمد ياسر", username: "my", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T },
                 { user_id: MGR, role: "branch_manager", tenant_id: T }, { user_id: CASHIER, role: "cashier", tenant_id: T }],
    branch_users: [{ user_id: MGR, branch_id: B1, access_level: "manage", tenant_id: T }, { user_id: MGR, branch_id: B2, access_level: "manage", tenant_id: T },
                   { user_id: CASHIER, branch_id: B1, access_level: "manage", tenant_id: T }],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 },
               { id: B2, name: "معرض عبدالمنعم", code: "B2", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], vessel_access: [], vessel_accounts: [],
    transfer_fees: [
      { tenant_id: T, payment_method: "instapay", label: "انستاباي", kind: "wallet", fee_type: "fixed", fee_value: 0, is_enabled: true, show_in_payments: true },
      { tenant_id: T, payment_method: "vodafone", label: "فودافون كاش", kind: "wallet", fee_type: "fixed", fee_value: 0, is_enabled: true, show_in_payments: true }],
    treasury: [], vouchers: [], voucher_categories: [],
    treasury_transfers: [
      tt(1, { amount: 1000 }),
      tt(2, { amount: 5000, approval_status: "waiting" }),
      tt(3, { from_branch_id: B2, to_branch_id: B1, amount: 700, payment_method: "instapay", transferred_by: OWNER }),
      tt(4, { amount: 300, cancelled_at: "2026-11-24T10:00:00Z", cancel_reason: "غلط" }),
      tt(5, { amount: 200, acknowledged_at: "2026-11-24T11:00:00Z", received_amount: 200, returned_amount: 0 }),
      tt(6, { amount: 4400, payment_method: "cash", acknowledged_at: new Date(Date.now() - 30 * 60000).toISOString(), received_amount: 4400, returned_amount: 0, received_method: "cash" }),
      tt(7, { from_branch_id: B2, to_branch_id: B1, amount: 9900, payment_method: "cash", transferred_by: OWNER, acknowledged_at: new Date(Date.now() - 20 * 60000).toISOString(), received_amount: 9900, returned_amount: 0 }),
    ],
    transfer_edit_requests: [{ id: uuid("abababab", 2), tenant_id: T, kind: "goods", transfer_id: null, stock_transfer_id: uuid("eeeeeeee", 6), requested_by: OWNER,
      requested_at: new Date().toISOString(), old_values: { quantity: 3, to_branch: B1, note: "تجربة" }, new_values: { quantity: 2, to_branch: B1, note: "تجربة" },
      reason: "واحدة كانت زيادة", status: "pending" }, { id: uuid("abababab", 1), tenant_id: T, kind: "money", transfer_id: uuid("dddddddd", 7), requested_by: OWNER, requested_at: new Date().toISOString(),
      old_values: { amount: 9900, fee: 0, method: "cash", to_branch: B1, note: "تجربة", date: "2026-11-25" },
      new_values: { amount: 9000, fee: 0, method: "cash", to_branch: B1, note: "تجربة", date: "2026-11-25" }, reason: "غلط في المبلغ", status: "pending" }],
    contact_transfers: [
      { id: "h6", tenant_id: T, branch_id: B1, to_branch_id: null, transfer_number: "HW00006", transfer_date: "2026-12-10", transfer_time: "11:00:00", amount: 20000,
        status: "active", approval_status: "approved", notes: "تجربة", from_side: "customer", to_side: "supplier", pay_method: "cash",
        from_contact: { name: "محمد كامل" }, to_contact: { name: "مورد فريش" }, from_branch: { name: "معرض سكة تلة" }, to_branch: null, created_at: "2026-12-10T09:00:00Z" },
      { id: "h5", tenant_id: T, branch_id: B1, to_branch_id: null, transfer_number: "HW00005", transfer_date: "2026-12-09", transfer_time: "10:00:00", amount: 45000,
        status: "cancelled", cancel_reason: "اتسجلت غلط", approval_status: "approved", notes: null, from_side: "customer", to_side: "customer", pay_method: "vodafone",
        from_contact: { name: "علي هنداوى صندفا" }, to_contact: { name: "احمد صلاح" }, from_branch: { name: "معرض سكة تلة" }, to_branch: null, created_at: "2026-12-09T09:00:00Z" },
    ],
    settings: [{ scope: T, key: "transfer_edit_grace_hours", value: { hours: 2 }, tenant_id: T }],
    stock_transfers: [
      st(1, {}),
      st(2, { product_id: uuid("ffffffff", 2) }),
      st(3, { status: "awaiting_approval", group_id: uuid("cccccccc", 2), quantity: 5 }),
      st(4, { from_branch_id: B2, to_branch_id: B1, group_id: uuid("cccccccc", 3), transferred_by: OWNER }),
      st(5, { status: "confirmed", received_quantity: 2, group_id: uuid("cccccccc", 5), confirmed_at: new Date(Date.now() - 20 * 60000).toISOString() }),
      st(6, { from_branch_id: B2, to_branch_id: B1, status: "confirmed", quantity: 3, received_quantity: 3, group_id: uuid("cccccccc", 6), transferred_by: OWNER, confirmed_at: new Date(Date.now() - 10 * 60000).toISOString() }),
      st(7, { status: "confirmed", received_quantity: 1, quantity: 1, group_id: uuid("cccccccc", 7), confirmed_at: "2026-11-25T12:00:00Z" }),
    ],
    products: [{ id: uuid("ffffffff", 1), name: "غسالة فريش", branch_id: B1, quantity: 10, tenant_id: T, sku: "1", selling_price: 100, cost_price: 50 },
               { id: uuid("ffffffff", 2), name: "مروحة توشيبا", branch_id: B1, quantity: 10, tenant_id: T, sku: "2", selling_price: 100, cost_price: 50 }],
    approval_requests: [{ id: uuid("aaaaaaaa", 1), tenant_id: T, branch_id: B1, entity_type: "treasury_transfer", entity_id: uuid("dddddddd", 2),
      entity_label: "تحويل فلوس 5,000.00 ج.م انستاباي من معرض سكة تلة لـ معرض عبدالمنعم", action: "update", payload: { kind: "money_transfer", amount: 5000, limit: 1000 },
      reason: "كبير", status: "pending", requested_by: MGR, requested_by_name: "محمود علاء", created_at: "2026-11-25T10:00:00Z" }],
    document_events: [],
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
  // these checks click a row's own buttons: keep them in the row (the «⋮» menu itself is tested in column-resize / roles-buttons)
  await ctx.addInitScript(() => { const on = () => document.documentElement?.setAttribute("data-no-row-menu", ""); on(); document.addEventListener("readystatechange", on); });
  const page = await ctx.newPage();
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
      if (name === "get_transfer_approval_limits") return json({ money: 1000, goods: 500 });
      if (name === "edit_stock_transfer_full") return json(db.stockReply ?? { id: body.p_id, diff: "x" });
      if (name === "edit_money_transfer_full") return json(db.editReply ?? { id: body.p_id, diff: "x" });
      if (["decide_transfer_edit", "cancel_stock_transfer", "cancel_contact_transfer", "edit_money_transfer", "cancel_money_transfer", "receive_treasury_transfer", "transfer_treasury_atomic", "edit_stock_transfer",
           "cancel_stock_transfer", "cancel_stock_transfer_group", "set_transfer_approval_limits", "purge_document_log"].includes(name)) return json({ ok: true });
      if (name === "stock_transfer_values") return json([]);
      if (name === "document_log_page") return json({ rows: [], total: 0 });
      if (name === "get_branch_wallet_balances") return json([{ cash_balance: 1000, vodafone_balance: 500, instapay_balance: 50000, bank_balance: 0, other_balance: 0, total_balance: 51500 }]);
      if (name === "treasury_balance_after") return json((body.p_ids || []).map((id, i) => ({ id, balance_after: 100000 - i })));
      if (name === "treasury_row_links") return json((body.p_ids || []).map((id) => ({ id, account_name: Number(id.slice(-3)) % 2 ? "جارحي" : "اسامة الراعى الصالح", src_type: null })));
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { db.calls.push({ table, method }); return json([]); }
      db.calls.push({ table, get: url.search.slice(0, 160) });
      let rows = filt(db[table] ?? [], url);
      if (table === "branch_users" && (url.searchParams.get("select") || "").includes("branches(")) rows = rows.map((r) => ({ ...r, branches: db.branches.find((b) => b.id === r.branch_id) }));
      if (table === "treasury_transfers" || table === "stock_transfers") {
        const or = url.searchParams.get("or");
        if (or) { const ids = [...or.matchAll(/(from|to)_branch_id\.eq\.([0-9a-f-]+)/g)].map((m) => [m[1], m[2]]); rows = rows.filter((r) => ids.some(([k, v]) => r[`${k}_branch_id`] === v)); }
        rows = rows.map((r) => ({ ...r, from_branch: { name: db.branches.find((b) => b.id === r.from_branch_id)?.name }, to_branch: { name: db.branches.find((b) => b.id === r.to_branch_id)?.name },
          products: db.products.find((p) => p.id === r.product_id) }));
      }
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1000); };


(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const rpc = (db, n) => db.calls.filter((c) => c.rpc === n);
  process.on("uncaughtException", (e) => { console.log(results.join("\n")); console.log("CRASH", String(e).slice(0, 300)); process.exit(1); });
  process.on("unhandledRejection", (e) => { console.log(results.join("\n")); console.log("CRASH", String(e).slice(0, 300)); process.exit(1); });

  // ── A) the branch manager of سكة (sender) ──
  const db = makeDb();
  const a = await open(browser, db, MGR);
  const page = a.page;
  await page.goto(`${BASE}/branch/${B1}/treasury?tab=transfers`); await settle(page);
  await page.getByRole("tab", { name: /تحويلات بين الفروع/ }).click(); await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/t0359-0.png`, fullPage: true });
  const T1 = uuid("dddddddd", 1), T5 = uuid("dddddddd", 5), T6 = uuid("dddddddd", 6), T7 = uuid("dddddddd", 7);
  check("1. لم يُستلم: «تعديل» و«إلغاء»", await vis(page.getByTestId(`transfer-edit-${T1}`)) && await vis(page.getByTestId(`transfer-cancel-${T1}`)));
  check("2. استُلم منذ 30 دقيقة: «طلب تعديل» ومفيش «إلغاء» (للمالك بس)", (await page.getByTestId(`transfer-edit-${T6}`).innerText().catch(() => "")) === "طلب تعديل" && !(await vis(page.getByTestId(`transfer-cancel-${T6}`))));
  check("3. استُلم من بدري (بعد الساعتين): لا تعديل ولا إلغاء", !(await vis(page.getByTestId(`transfer-edit-${T5}`))) && !(await vis(page.getByTestId(`transfer-cancel-${T5}`))));
  check("4. الوارد لفرعه وعليه طلب تعديل: «طلب تعديل ينتظر الرد» + «رد على الطلب»", await vis(page.getByTestId(`transfer-edit-pending-${T7}`)) && await vis(page.getByTestId(`transfer-edit-decide-${T7}`)));

  // edit before receipt: everything changes
  await page.getByTestId(`transfer-edit-${T1}`).click(); await page.waitForTimeout(500);
  let dlg = page.getByTestId("edit-transfer-dialog");
  check("5. نافذة التعديل بشكل FormShell فيها الفرع والمبلغ والوعاء والملاحظات", await vis(dlg) && await vis(dlg.getByTestId("edit-transfer-to")) && await vis(dlg.getByTestId("edit-transfer-amount")) && await vis(dlg.getByTestId("edit-transfer-note")));
  // owner 2026-12-12 «أي تعديل يفتح الشاشة الأصلية … وأي بيانات فيها تظهر»: the «تحويل لفرع آخر» window, filled
  check("5ب. هي نافذة «تحويل لفرع آخر» نفسها («الفرع المستهدف» و«طريقة التنفيذ») ومتملية: المبلغ 1000 والفرع",
    /الفرع المستهدف/.test(await dlg.innerText()) && /طريقة التنفيذ/.test(await dlg.innerText()) && (await dlg.getByTestId("edit-transfer-amount").inputValue()) === "1000"
    && (await dlg.getByTestId("edit-transfer-to").inputValue()) === B2, `${await dlg.getByTestId("edit-transfer-amount").inputValue()} / ${await dlg.getByTestId("edit-transfer-to").inputValue()}`);
  check("6. قبل أي تغيير: «لم يتغير شيء»", /غيّر أي خانة/.test(await dlg.getByTestId("edit-transfer-diff").innerText()));
  await dlg.getByTestId("edit-transfer-amount").fill("800");
  await dlg.getByTestId("edit-transfer-note").fill("بعد التعديل");
  const diffTxt = await dlg.getByTestId("edit-transfer-diff").innerText();
  check("7. «ما سيحدث»: المبلغ 1,000.00 ← 800.00 والملاحظات", /المبلغ/.test(diffTxt) && /1,000\.00/.test(diffTxt) && /800\.00/.test(diffTxt) && /الملاحظات/.test(diffTxt), diffTxt.replace(/\s+/g, " "));
  await page.screenshot({ path: `${OUT}/t0359-1-edit.png` });
  await dlg.getByTestId("edit-reason").locator("textarea").fill("غلطت في المبلغ");
  await dlg.getByTestId("edit-transfer-save").click(); await page.waitForTimeout(700);
  const ed = rpc(db, "edit_money_transfer_full");
  check("8. edit_money_transfer_full: 800 + الملاحظات + الفرع + السبب", ed.length === 1 && ed[0].body.p_amount === 800 && ed[0].body.p_note === "بعد التعديل" && ed[0].body.p_to_branch === B2 && ed[0].body.p_reason === "غلطت في المبلغ" && ed[0].body.p_method === "instapay", JSON.stringify(ed[0]?.body));

  // after receipt within the grace: a request
  db.editReply = { id: T6, pending: true, request: "x", diff: "x" };
  await page.getByTestId(`transfer-edit-${T6}`).click(); await page.waitForTimeout(500);
  dlg = page.getByTestId("edit-transfer-dialog");
  const dtxt = await dlg.innerText();
  check("9. بعد الاستلام: النافذة تقول طلب للفرع المستلم والمالك + الوقت الباقي", /فرع المستلم وللمالك/.test(dtxt) && /باقي \d+ دقيقة/.test(dtxt) && (await dlg.getByTestId("edit-transfer-save").innerText()).includes("إرسال طلب التعديل"), dtxt.replace(/\s+/g, " ").slice(0, 200));
  await dlg.getByTestId("edit-transfer-amount").fill("4000");
  await dlg.getByTestId("edit-reason").locator("textarea").fill("الصح 4000");
  await dlg.getByTestId("edit-transfer-save").click(); await page.waitForTimeout(700);
  const toasts = await page.locator("[data-sonner-toast]").allInnerTexts().catch(() => []);
  check("10. أرسل الطلب: «تم إرسال طلب التعديل»", rpc(db, "edit_money_transfer_full").length === 2 && toasts.some((t) => /تم إرسال طلب التعديل/.test(t)), toasts.join(" | "));

  // the receiving side answers the request
  await page.getByTestId(`transfer-edit-decide-${T7}`).click(); await page.waitForTimeout(500);
  dlg = page.getByTestId("decide-transfer-edit");
  const ddiff = await dlg.getByTestId("decide-transfer-diff").innerText();
  check("11. نافذة الرد: المبلغ 9,900.00 ← 9,000.00 + السبب", /9,900\.00/.test(ddiff) && /9,000\.00/.test(ddiff) && /غلط في المبلغ/.test(await dlg.innerText()), ddiff.replace(/\s+/g, " "));
  await page.screenshot({ path: `${OUT}/t0359-2-decide.png` });
  await dlg.getByTestId("decide-transfer-no").click(); await page.waitForTimeout(400);
  check("12. الرفض بدون سبب ممنوع", rpc(db, "decide_transfer_edit").length === 0);
  await dlg.getByTestId("decide-transfer-yes").click(); await page.waitForTimeout(700);
  const dc = rpc(db, "decide_transfer_edit");
  check("13. موافق: decide_transfer_edit(approve=true)", dc.length === 1 && dc[0].body.p_approve === true && dc[0].body.p_request === uuid("abababab", 1), JSON.stringify(dc[0]?.body));

  // cancel before receipt
  await page.getByTestId(`transfer-cancel-${T1}`).click(); await page.waitForTimeout(500);
  dlg = page.getByTestId("cancel-transfer-dialog");
  await dlg.getByTestId("cancel-transfer-reason").fill("مش محتاجه");
  await dlg.getByTestId("cancel-transfer-save").click(); await page.waitForTimeout(600);
  check("14. الإلغاء قبل الاستلام: cancel_money_transfer بالسبب", rpc(db, "cancel_money_transfer")[0]?.body?.p_reason === "مش محتاجه");
  // ── goods (0362) ──
  const S1 = uuid("eeeeeeee", 1), S5 = uuid("eeeeeeee", 5), S6 = uuid("eeeeeeee", 6), S7 = uuid("eeeeeeee", 7);
  await page.goto(`${BASE}/branch/${B1}/transfers`); await settle(page);
  await page.getByRole("tab", { name: /صادرة/ }).click(); await page.waitForTimeout(500);
  await page.getByTestId(`stock-edit-${S1}`).click(); await page.waitForTimeout(500);
  dlg = page.getByTestId("edit-stock-transfer");
  check("G1. تعديل بضاعة لم تُستلم: FormShell بالكمية والفرع والملاحظات", await vis(dlg) && await vis(dlg.getByTestId("edit-stock-qty")) && await vis(dlg.getByTestId("edit-stock-to")));
  check("G1ب. هي نافذة «طلب نقل بضاعة» نفسها ومتملية: الكمية 2 والفرع والصنف", (await dlg.getByTestId("edit-stock-qty").inputValue()) === "2"
    && (await dlg.getByTestId("edit-stock-to").inputValue()) === B2 && await vis(dlg.getByTestId("edit-stock-product")) && await vis(dlg.getByTestId("stock-transfer-moment-date").or(dlg.getByTestId("stock-transfer-moment")).first()),
    `${await dlg.getByTestId("edit-stock-qty").inputValue()} / ${await dlg.getByTestId("edit-stock-to").inputValue()}`);
  await dlg.getByTestId("edit-stock-qty").fill("1");
  const gd = await dlg.getByTestId("edit-stock-diff").innerText();
  check("G2. «قبل ← بعد»: الكمية 2 ← 1 ويعود 1 لمخزنك", /الكمية/.test(gd) && /يعود 1 لمخزنك/.test(gd), gd.replace(/\s+/g, " "));
  await dlg.getByTestId("edit-reason").locator("textarea").fill("واحدة بس");
  await dlg.getByTestId("edit-stock-save").click(); await page.waitForTimeout(700);
  const gs = rpc(db, "edit_stock_transfer_full");
  check("G3. edit_stock_transfer_full بالكمية 1 والفرع والسبب", gs.length === 1 && gs[0].body.p_quantity === 1 && gs[0].body.p_to_branch === B2 && gs[0].body.p_reason === "واحدة بس", JSON.stringify(gs[0]?.body));
  await page.getByRole("tab", { name: /ما تم استلامه/ }).click(); await page.waitForTimeout(800);
  check("G4. مستلم من 20 دقيقة: «طلب تعديل» ومفيش «إلغاء» للمدير", (await page.getByTestId(`stock-edit-${S5}`).innerText().catch(() => "")) === "طلب تعديل" && !(await vis(page.getByTestId(`stock-cancel-${S5}`))));
  check("G5. مستلم من بدري: لا تعديل ولا إلغاء", !(await vis(page.getByTestId(`stock-edit-${S7}`))) && !(await vis(page.getByTestId(`stock-cancel-${S7}`))));
  check("G6. الوارد وعليه طلب: «طلب تعديل ينتظر الرد» + «رد على الطلب»", await vis(page.getByTestId(`stock-edit-pending-${S6}`)) && await vis(page.getByTestId(`stock-edit-decide-${S6}`)));
  db.stockReply = { id: S5, pending: true, request: "x", diff: "x" };
  await page.getByTestId(`stock-edit-${S5}`).click(); await page.waitForTimeout(500);
  dlg = page.getByTestId("edit-stock-transfer");
  check("G7. بعد الاستلام: «إرسال طلب التعديل» + الوقت الباقي", (await dlg.getByTestId("edit-stock-save").innerText()).includes("إرسال طلب التعديل") && /باقي \d+ دقيقة/.test(await dlg.innerText()));
  await dlg.getByTestId("edit-stock-qty").fill("3");
  await dlg.getByTestId("edit-reason").locator("textarea").fill("كانوا 3");
  await dlg.getByTestId("edit-stock-save").click(); await page.waitForTimeout(700);
  check("G8. اتبعت الطلب", rpc(db, "edit_stock_transfer_full").length === 2);
  await page.getByTestId(`stock-edit-decide-${S6}`).click(); await page.waitForTimeout(500);
  dlg = page.getByTestId("decide-stock-edit");
  const gdd = await dlg.getByTestId("decide-stock-diff").innerText();
  check("G9. نافذة الرد: الكمية 3 ← 2", /الكمية/.test(gdd) && /3/.test(gdd) && /2/.test(gdd), gdd.replace(/\s+/g, " "));
  await page.screenshot({ path: `${OUT}/t0362-decide.png` });
  await dlg.getByTestId("decide-stock-yes").click(); await page.waitForTimeout(700);
  const gdc = rpc(db, "decide_transfer_edit").filter((c) => c.body.p_request === uuid("abababab", 2));
  check("G10. موافق على طلب البضاعة", gdc.length === 1 && gdc[0].body.p_approve === true);
  await a.ctx.close();

  // ── B) the owner: edits after the grace and cancels after receipt ──
  const dbo = makeDb();
  const o = await open(browser, dbo, OWNER);
  await o.page.goto(`${BASE}/branch/${B1}/treasury?tab=transfers`); await settle(o.page);
  await o.page.getByRole("tab", { name: /تحويلات بين الفروع/ }).click(); await o.page.waitForTimeout(800);
  check("15. المالك: «تعديل» و«إلغاء» على اللي اتستلم من بدري", (await o.page.getByTestId(`transfer-edit-${T5}`).innerText().catch(() => "")) === "تعديل" && await vis(o.page.getByTestId(`transfer-cancel-${T5}`)));
  await o.page.getByTestId(`transfer-cancel-${T5}`).click(); await o.page.waitForTimeout(500);
  const cd = o.page.getByTestId("cancel-transfer-dialog");
  check("16. إلغاء بعد الاستلام: يُعكس من الجهتين", /يُعكس من الجهتين/.test(await cd.innerText()));
  await cd.getByTestId("cancel-transfer-reason").fill("غلط");
  await cd.getByTestId("cancel-transfer-save").click(); await o.page.waitForTimeout(600);
  check("17. cancel_money_transfer من المالك", rpc(dbo, "cancel_money_transfer").length === 1);
  // «حوالات بين الحسابات» tab (owner «تمام ونفذ» 2026-12-10)
  await o.page.goto(`${BASE}/branch/${B1}/treasury`); await settle(o.page);
  await o.page.getByTestId("tab-hawalas").click(); await o.page.waitForTimeout(800);
  check("H1. تابة «حوالات بين الحسابات»: HW00006 «تمت» والملغاة مش ظاهرة", await vis(o.page.getByTestId("hawala-HW00006"))
    && (await o.page.getByTestId("hawala-state-HW00006").innerText().catch(() => "")) === "تمت" && !(await vis(o.page.getByTestId("hawala-HW00005"))));
  const hrow = (await o.page.locator("tr", { hasText: "HW00006" }).first().innerText().catch(() => "")).replace(/\s+/g, " ");
  check("H2. الصف: من محمد كامل (عميل) إلى مورد فريش (مورد) 20,000 نقدي", /محمد كامل \(عميل\)/.test(hrow) && /مورد فريش \(مورد\)/.test(hrow) && /20,000/.test(hrow), hrow);
  await o.page.screenshot({ path: `${OUT}/hawalas-tab.png` });
  await o.page.getByTestId("hawala-cancel-HW00006").click(); await o.page.waitForTimeout(400);
  const hc = o.page.getByTestId("hawala-cancel");
  check("H3. إلغاء الحوالة: يرجع رصيد الحسابين ولا تتحرك خزنة", /لا تتحرك أي خزنة/.test(await hc.innerText()));
  await hc.getByTestId("hawala-cancel-reason").fill("تجربة");
  await hc.getByTestId("hawala-cancel-save").click(); await o.page.waitForTimeout(600);
  check("H4. cancel_contact_transfer بالسبب", rpc(dbo, "cancel_contact_transfer")[0]?.body?.p_reason === "تجربة");
  await o.page.getByTestId("treasury-view-cancelled").click(); await o.page.waitForTimeout(800);
  check("H5. «الحركات الملغاة»: HW00005 «ملغاة»", (await o.page.getByTestId("hawala-state-HW00005").innerText().catch(() => "")) === "ملغاة");
  await o.page.goto(`${BASE}/branch/${B1}/transfers`); await settle(o.page);
  await o.page.getByRole("tab", { name: /ما تم استلامه/ }).click(); await o.page.waitForTimeout(800);
  check("G11. المالك: «تعديل» و«إلغاء» على بضاعة مستلمة من بدري", (await o.page.getByTestId(`stock-edit-${S7}`).innerText().catch(() => "")) === "تعديل" && await vis(o.page.getByTestId(`stock-cancel-${S7}`)));
  await o.page.getByTestId(`stock-cancel-${S7}`).click(); await o.page.waitForTimeout(500);
  const gc = o.page.getByTestId("cancel-stock-transfer");
  check("G12. إلغاء بعد الاستلام: ترجع القطع للفرع المرسل", /ترجع 1 قطعة/.test(await gc.innerText()), (await gc.innerText()).replace(/\s+/g, " ").slice(0, 200));
  await gc.getByTestId("cancel-stock-reason").fill("غلط");
  await gc.getByTestId("cancel-stock-save").click(); await o.page.waitForTimeout(600);
  check("G13. cancel_stock_transfer من المالك", rpc(dbo, "cancel_stock_transfer").length === 1);
  await o.page.goto(`${BASE}/admin/settings?tab=request-expiry`); await settle(o.page);
  const g = o.page.getByTestId("transfer-grace");
  if (!(await vis(g))) { await o.page.getByText("مدة الطلبات").first().click({ timeout: 5000 }).catch(() => {}); await settle(o.page); }
  check("18. كارت «مدة السماح بتعديل التحويل» = 2", await vis(g) && (await g.getByTestId("transfer-grace-hours").inputValue()) === "2");
  if (await vis(g)) {
    await g.getByTestId("transfer-grace-hours").fill("3");
    await g.getByTestId("transfer-grace-save").click(); await o.page.waitForTimeout(500);
  }
  check("19. حفظ المدة 3 ساعات في الإعدادات", dbo.calls.some((c) => c.table === "settings" && c.method === "POST"));
  await o.page.screenshot({ path: `${OUT}/t0359-3-settings.png`, fullPage: true });
  await o.ctx.close();

  const errs = [...db.calls, ...dbo.calls].filter((x) => x.pageerror);
  check("20. مفيش أخطاء في الصفحات", errs.length === 0, errs.map((e) => e.pageerror).join(" | ").slice(0, 500));
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

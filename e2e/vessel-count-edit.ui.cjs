// vessel-count-edit (0327, owner 2026-12-05 «تسوية الأوعية مفيهاش تعديل … نفذ»): «تعديل» in a count's ⋮ (owner only) —
// applied: the dialog shows the system balance of that day, the new difference, «قبل ← بعد», needs a treatment + reason and
// sends edit_vessel_count; waiting: in place without a reason; a count from «توزيع على الأرقام» opens in the same window (0355); «بدل VC…» under
// the number. Also: «طلب أموال من فرع» left the header and sits in «⋮ إجراءات» (owner 2026-12-05). Database faked.
// Run: npx vite build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/vessel-count-edit.ui.cjs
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
      if (name === "set_vessel_access") return json(3);
      if (name === "get_open_shift") return json({ id: "sh-1", branch_id: B1, cashier_id: me, status: "open" });
      if (name === "vessel_count_board") return json({ can_count: true, is_owner: me === OWNER, mode: "owner", vessels: [{ method: "cash", label: "النقد", balance: 1000 }], counts: db.counts,
        branches: [{ id: B1, name: "مكتب ومخزن شلبى" }, { id: "sk", name: "معرض سكة تلة" }, { id: "ab", name: "معرض عبدالمنعم الغربى" }] });
      if (name === "vessel_count_edit_preview") { const c = db.counts.find((x) => x.id === body.p_id); return json({ id: c.id, number: c.number, status: c.status, date: c.date,
        system_before: c.system, system_now: c.system, actual: c.actual, difference: c.difference, treatment: c.treatment, employee_id: null, from_allocation: c.id === "c3" }); }
      if (name === "edit_vessel_count") { db.edited = body; return json({ number: "VC00099", status: "applied", difference: -27324.2, replaces: "VC00006" }); }
      if (name === "vessel_shared_unassigned") { db.unassignedCalls = (db.unassignedCalls ?? 0) + 1; db.unassignedArgs = body; return json(db.unassigned ?? []); }
      if (name === "vessel_count_numbers_edit") return json(body.p_count === "c5" ? EDIT_NUMBERS : []);
      if (name === "edit_vessel_count_split") { db.editedSplit = body; return json({ id: "c6", number: "VC00028", status: "applied", difference: -1520.28, replaces: "VC00027" }); }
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
// the till opens on «اليوم»: the counts are dated today
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
const COUNTS = [
  { id: "c1", number: "VC00006", method: "vodafone", label: "فودافون كاش", date: TODAY, system: 87324.2, actual: 55165, difference: -32159.2, status: "applied",
    treatment: "prior_years", employee: null, note: null, reason: "عدّ", cancel_reason: null, counted_by: "احمد ناصر", counted_at: "2026-12-01T10:00:00Z", decided_by: "احمد ناصر", voucher: "PV-1", replaces: "VC00002", replaced_by: null },
  { id: "c2", number: "VC00007", method: "cash", label: "النقد", date: TODAY, system: 1000, actual: 950, difference: -50, status: "pending",
    treatment: null, employee: null, note: "عديت الدرج", reason: null, cancel_reason: null, counted_by: "ا/محمد طه", counted_at: "2026-12-02T10:00:00Z", decided_by: null, voucher: null },
  { id: "c3", number: "VC00008", method: "instapay", label: "إنستاباي", date: TODAY, system: 0, actual: 1840.45, difference: 1840.45, status: "applied",
    treatment: "prior_years", employee: null, note: null, reason: "توزيع", cancel_reason: null, counted_by: "احمد ناصر", counted_at: "2026-12-03T10:00:00Z", decided_by: "احمد ناصر", voucher: "RV-2" },
  // 0355 / 0356: a count spread on SHARED numbers — edit opens the same window with the amounts written
  { id: "c5", number: "VC00027", method: "vodafone", label: "فودافون كاش", date: TODAY, system: 7000, actual: 5479.72, difference: -1520.28, status: "applied",
    treatment: "prior_years", employee: null, note: null, reason: "تظبيط الاوعية", cancel_reason: null, counted_by: "احمد ناصر", counted_at: "2026-12-09T19:11:16Z",
    decided_by: "احمد ناصر", voucher: "PV-9", at: "2026-12-09T19:11:16Z",
    lines: [{ id: "s1", holder: "احمد ناصر", number: "01080778055", target: 3851.7 }, { id: "s2", holder: "محمود علاء", number: "01032890092", target: 1628.02 }] },
];
const EDIT_NUMBERS = [
  { id: "s1", holder: "احمد ناصر", number: "01080778055", active: true, balance: 0, shared: true, whole: 4700, others: [{ branch_id: "sk", branch: "معرض سكة تلة", balance: 4700 }] },
  { id: "s2", holder: "محمود علاء", number: "01032890092", active: true, balance: 7000, shared: true, whole: 4188.5,
    others: [{ branch_id: "sk", branch: "معرض سكة تلة", balance: 15185.5 }, { branch_id: "ab", branch: "معرض عبدالمنعم الغربى", balance: -17997 }] },
];
const t = (page, id) => page.getByTestId(id);
const rowAct = async (page, num, label) => {
  const row = page.locator("tr", { hasText: num }).first();
  await row.getByTestId("row-actions").click(); await page.waitForTimeout(250);
  await page.getByTestId(`row-action-${label}`).click(); await page.waitForTimeout(600);
};
const menuOf = async (page, num) => {
  const row = page.locator("tr", { hasText: num }).first();
  await row.getByTestId("row-actions").click(); await page.waitForTimeout(250);
  const items = await page.locator('[data-testid="row-actions-menu"] [role=menuitem]').allInnerTexts();
  await page.keyboard.press("Escape"); await page.waitForTimeout(150);
  return items;
};

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb(); db.counts = COUNTS;
  let { page, ctx } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  const header = await page.locator("main, body").first().innerText();
  check("1. «طلب أموال من فرع» مش في أعلى الصفحة", !(await page.getByTestId("br-open-money").isVisible().catch(() => false)));
  await t(page, "treasury-actions").click(); await page.waitForTimeout(250);
  const items = await page.locator('[data-testid="treasury-actions-menu"] [role=menuitem]').allInnerTexts();
  check("2. «طلب أموال من فرع» جوه «⋮ إجراءات»", items.some((x) => /طلب أموال من فرع/.test(x)), items.join(" | "));
  await page.locator('[data-testid="treasury-actions-menu"] [role=menuitem]', { hasText: "طلب أموال من فرع" }).click(); await page.waitForTimeout(600);
  check("3. بيفتح فورم «طلب أموال من فرع آخر»", /طلب أموال من فرع آخر/.test(await page.getByRole("dialog").innerText().catch(() => "")));
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/vce1-menu.png` });

  await page.goto(`${BASE}/branch/${B1}/treasury?tab=vessel_counts`); await settle(page);
  const body = await page.locator("body").innerText();
  check("4. تحت الرقم «بدل VC00002»", /بدل VC00002/.test(body));
  check("5. «على السنين التي فاتت» مكتوبة صح", /على السنين التي فاتت/.test(body) && !/الذين فاتت/.test(body));
  check("6. «تعديل» في قايمة التسوية المتسجلة والمستنية", (await menuOf(page, "VC00006")).some((x) => x.includes("تعديل")) && (await menuOf(page, "VC00007")).some((x) => x.includes("تعديل")));
  await rowAct(page, "VC00006", "تعديل");
  const d1 = await page.getByRole("dialog").innerText().catch(() => "");
  check("7. النافذة: تتلغي في يومها وتتسجل جديدة + في النظام 87,324.2", /تُلغى VC00006 في يومها/.test(d1) && /87,324/.test(d1), d1.slice(0, 200));
  await t(page, "vc-actual").fill("60000"); await page.waitForTimeout(200);
  const d2 = await page.getByRole("dialog").innerText();
  check("8. الفرق الجديد عجز 27,324.2 و«قبل ← بعد»", /عجز 27,324/.test(d2) && await t(page, "vc-edit-diff").count() === 1, d2.replace(/\s+/g, " ").slice(0, 300));
  // owner 2026-12-09: the edit opens with what was saved — the old reason is already written
  check("9. السبب القديم مكتوب في النافذة", (await t(page, "vc-reason").inputValue().catch(() => "")) === "عدّ");
  await t(page, "vc-reason").fill(""); await t(page, "vc-edit-go").click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(500);
  check("9b. لو مسحت السبب: ما اتبعتش", !db.edited);
  await t(page, "vc-reason").fill("عدّ غلط"); await page.waitForTimeout(100);
  await t(page, "vc-edit-go").click(); await page.waitForTimeout(800);
  check("10. اتبعت edit_vessel_count بالفعلي والمعالجة والسبب", db.edited?.p_id === "c1" && db.edited?.p_actual === 60000 && db.edited?.p_treatment === "prior_years" && db.edited?.p_reason === "عدّ غلط", JSON.stringify(db.edited ?? {}));
  await page.screenshot({ path: `${OUT}/vce2-applied.png` });
  // 0328 «(ب)»: move the count to another day and hour — «في النظام» is read again there and the edit carries them
  db.edited = null;
  const YDAY = new Date(Date.parse(TODAY + "T12:00:00Z") - 864e5).toISOString().slice(0, 10);
  await rowAct(page, "VC00006", "تعديل");
  await t(page, "vc-date").fill(YDAY); await t(page, "vc-time").fill("16:00"); await page.waitForTimeout(700);
  const pv = db.calls.filter((c) => c.rpc === "vessel_count_edit_preview").pop();
  check("10b. نقل يوم وساعة: المعاينة اتطلبت باليوم والساعة الجداد", pv?.body?.p_date === YDAY && pv?.body?.p_time === "16:00", JSON.stringify(pv?.body ?? {}));
  await t(page, "vc-actual").fill("55165"); await page.waitForTimeout(200);
  await t(page, "vc-reason").fill("العدّ الفعلي كان 4 العصر");
  const d5 = (await page.getByRole("dialog").innerText()).replace(/\s+/g, " ");
  check("10c. «قبل ← بعد» فيها وقت العدّ الجديد", /16:00/.test(d5), d5.slice(0, 260));
  await t(page, "vc-edit-go").click(); await page.waitForTimeout(800);
  check("10d. التعديل اتبعت باليوم والساعة", db.edited?.p_date === YDAY && db.edited?.p_time === "16:00" && db.edited?.p_actual === 55165, JSON.stringify(db.edited ?? {}));
  db.edited = null;
  await rowAct(page, "VC00007", "تعديل");
  const d3 = await page.getByRole("dialog").innerText().catch(() => "");
  check("11. المستنية: يتغير هنا مباشرة وتفضل مستنية، ومفيش اختيار معالجة", /تنتظر الموافقة/.test(d3) && await t(page, "treat-loss").count() === 0, d3.slice(0, 160));
  await t(page, "vc-actual").fill("980"); await t(page, "vc-edit-go").click(); await page.waitForTimeout(800);
  check("12. المستنية اتبعتت من غير سبب ولا معالجة", db.edited?.p_id === "c2" && db.edited?.p_actual === 980 && db.edited?.p_treatment === null, JSON.stringify(db.edited ?? {}));
  db.edited = null;
  await rowAct(page, "VC00008", "تعديل");
  const d4 = await page.getByRole("dialog").innerText().catch(() => "");
  // owner «طبق» 2026-12-09: a count with numbers is edited in the SAME window (edit_vessel_count_split) — no more «ألغها وأعد التوزيع»
  check("13. تسوية من «توزيع على الأرقام»: نفس النافذة ومفيش رفض", /تعديل التسوية VC00008/.test(d4) && !/ألغها وأعد التوزيع/.test(d4) && !(await t(page, "vc-edit-go").isDisabled()), d4.slice(0, 160));
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  // the window asks «تخرج من غير حفظ؟» (close guard) — answer it
  const host = page.locator("[data-confirm-host]");
  if (await host.isVisible().catch(() => false)) { await host.getByRole("button", { name: "الإغلاق دون حفظ" }).click().catch(() => {}); await page.waitForTimeout(500); }
  await page.getByRole("dialog").waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  // owner «طبق» 2026-12-09: «تعديل» of a count on numbers = the create window, amounts already written; shared numbers = one wallet
  { const row = page.locator("tr", { hasText: "VC00027" }).first();
    await row.scrollIntoViewIfNeeded().catch(() => {});
    await row.getByTestId("row-actions").click({ force: true }); await page.waitForTimeout(300);
    await page.getByTestId("row-action-تعديل").click({ force: true }); await page.waitForTimeout(900); }
  const d6 = (await page.getByRole("dialog").innerText().catch(() => "")).replace(/\s+/g, " ");
  check("15. نفس نافذة الإنشاء: «تعديل التسوية VC00027 — عدّ الأموال التي معك»", /تعديل التسوية VC00027 — عدّ الأموال التي معك/.test(d6), d6.slice(0, 120));
  check("16. الأرقام مكتوب فيها اللي اتسجل (3851.7 / 1628.02) والفعلي 5479.72",
    (await t(page, "vc-num-input-s1").inputValue().catch(() => "")) === "3851.7" && (await t(page, "vc-num-input-s2").inputValue().catch(() => "")) === "1628.02"
      && (await t(page, "vc-actual").inputValue().catch(() => "")) === "5479.72");
  const sys2 = (await t(page, "vc-num-sys-s2").innerText().catch(() => "")).replace(/\s+/g, " ");
  check("17. الرقم المشترك: «في المحفظة كلها 4,188.5» + جزء الفروع الأخرى", /في المحفظة كلها 4,188\.5/.test(sys2) && /منها في فروع أخرى/.test(sys2), sys2);
  // 0357 (owner «طبق» 2026-12-10): a shared wallet = ONE count; the other branches' parts move to the counting branch
  const clean = (x) => x.replace(/[\u200e\u200f\u2066-\u2069]/g, "").replace(/\s+/g, " ");
  const mv = clean(await t(page, "vc-moves").innerText().catch(() => ""));
  check("18. أجزاء الفروع تنتقل لفرع العدّ: سكة 19,885.50 (شلبى عليه لها) وعبدالمنعم 17,997 بالسالب (عليه لشلبى)",
    /معرض سكة تلة: جزؤه 19,885\.5/.test(mv) && /مكتب ومخزن شلبى عليه لـمعرض سكة تلة/.test(mv) && /عبدالمنعم الغربى: جزؤه 17,997[^:]*بالسالب/.test(mv)
      && /معرض عبدالمنعم الغربى عليه لـمكتب ومخزن شلبى/.test(mv), mv);
  const chip = clean(await t(page, "vc-system").innerText().catch(() => ""));
  check("18b. «في النظام» = المحفظة كلها 8,888.5 (7,000 + 19,885.5 − 17,997)", /8,888\.5/.test(chip), chip);
  await t(page, "treat-loss").click(); await page.waitForTimeout(300);
  const rows18 = clean(await t(page, "vc-split-rows").innerText().catch(() => ""));
  check("18c. خسارة → «على أي فرع؟» بالتساوي افتراضيًا: 1,136.26 على كل فرع", await t(page, "vc-split-mode-equal").getAttribute("class").then((c) => /ring-1/.test(c ?? "")).catch(() => false)
    && (rows18.match(/1,136\.26/g) ?? []).length === 3, rows18);
  await t(page, "vc-split-mode-parts").click(); await page.waitForTimeout(200);
  await t(page, `vc-split-part-${B1}`).fill("1000"); await page.waitForTimeout(200);
  const dlg18 = clean(await page.getByRole("dialog").innerText().catch(() => ""));
  check("18d. «أجزاء أكتبها»: المجموع لازم يساوي الفرق", /يتبقى 2,408\.78/.test(dlg18), dlg18.slice(-300));
  await t(page, "treat-prior_years").click(); await page.waitForTimeout(200);
  check("18e. على السنين التي فاتت → الفرق كله على فرع العدّ، ومفيش شاشة توزيع", await t(page, "vc-split-home").isVisible().catch(() => false)
    && !(await t(page, "vc-split-rows").isVisible().catch(() => false)));
  await t(page, "treat-loss").click(); await page.waitForTimeout(200);
  await t(page, "vc-split-mode-equal").click(); await page.waitForTimeout(200);
  check("19. العدّاد «وُزِّع بالكامل» والسبب القديم مكتوب", /وُزِّع بالكامل/.test(await t(page, "vc-split-counter").innerText().catch(() => ""))
    && (await t(page, "vc-reason").inputValue().catch(() => "")) === "تظبيط الاوعية");
  await page.screenshot({ path: `${OUT}/vce3-split-edit.png` });
  await t(page, "vc-edit-go").click(); await page.waitForTimeout(900);
  const es = db.editedSplit;
  check("20. اتبعت edit_vessel_count_split بالأرقام والفعلي والمعالجة والتوزيع والسبب", es?.p_id === "c5" && es?.p_actual === 5479.72 && es?.p_treatment === "loss"
    && es?.p_split_mode === "equal" && es?.p_split_branch === null
    && es?.p_reason === "تظبيط الاوعية" && JSON.stringify(es?.p_lines) === JSON.stringify([{ id: "s1", target: 3851.7 }, { id: "s2", target: 1628.02 }]), JSON.stringify(es ?? {}));
  check("21. ما اتبعتش edit_vessel_count القديمة", !db.edited);
  // 0360 (owner «(أ)»): the other branches' money without a number joins the shared count
  check("21b. نافذة التعديل سألت عن فلوس الفروع اللي من غير رقم (باستبعاد التسوية نفسها)", db.unassignedCalls > 0 && db.unassignedArgs?.p_count === "c5", JSON.stringify(db.unassignedArgs ?? {}));
  db.unassigned = [{ branch_id: "sk", branch: "معرض سكة تلة", amount: 1000 }];
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  { const host2 = page.locator("[data-confirm-host]");
    if (await host2.isVisible().catch(() => false)) { await host2.getByRole("button", { name: "الإغلاق دون حفظ" }).click().catch(() => {}); await page.waitForTimeout(500); } }
  { const row = page.locator("tr", { hasText: "VC00027" }).first();
    await row.scrollIntoViewIfNeeded().catch(() => {});
    await row.getByTestId("row-actions").click({ force: true }); await page.waitForTimeout(300);
    await page.getByTestId("row-action-تعديل").click({ force: true }); await page.waitForTimeout(1200); }
  const mv2 = clean(await t(page, "vc-moves").innerText().catch(() => ""));
  const chip2 = clean(await t(page, "vc-system").innerText().catch(() => ""));
  check("21c. سكة: جزؤها 20,885.5 (منه 1,000 على الورق من غير رقم) والمحفظة كلها 9,888.5",
    /معرض سكة تلة: جزؤه 20,885\.5/.test(mv2) && /منه 1,000[^)]*من غير رقم/.test(mv2) && /9,888\.5/.test(chip2), mv2 + " | " + chip2);
  const e1 = db.calls.filter((c) => c.pageerror); if (e1.length) check("مفيش أخطاء (المالك)", false, e1.map((x) => x.pageerror).join(" | "));
  await ctx.close();

  ({ page, ctx } = await open(browser, db, CASH));
  await page.goto(`${BASE}/branch/${B1}/treasury?tab=vessel_counts`); await settle(page);
  const emp = await page.locator("tr", { hasText: "VC00006" }).count() ? await menuOf(page, "VC00006") : [];
  check("14. الموظف: مفيش «تعديل»", !emp.some((x) => x.includes("تعديل")), emp.join(" | "));
  await ctx.close(); await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})().catch((e) => { console.log(results.join("\n")); console.error("FATAL", String(e).slice(0, 300)); process.exit(1); });

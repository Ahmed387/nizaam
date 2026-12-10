// «الحركات النشطة / الملغاة» on the till page (owner «نفذ» 2026-12-09): two pills above the tabs like the documents page.
// النشطة = no reversal rows and no row a reversal cancelled; الملغاة = both, with «سبب الإلغاء». The old tab «الحركات العكسية
// والإلغاءات» is gone (?tab=reversals opens «الملغاة»); the voucher tabs and the transfers follow the same switch; the period
// cards keep every row. Database faked.
// Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/treasury-view.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "1329f6cc-0000-0000-0000-000000000001";
const B2 = "f2b47364-0000-0000-0000-000000000002";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const TODAY = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
const uuid = (i) => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}`;
const tr = (i, type, method, amount, date, extra = {}) => ({ id: uuid(i), branch_id: B1, tenant_id: T, type, category: type === "income" ? "sale" : "expense",
  amount, description: `حركة ${i}`, payment_method: method, transaction_date: date, created_at: `${date}T10:00:00Z`, reference_number: `R${i}`,
  vessel_account_id: null, transfer_to_account: null, transfer_from_account: null, is_fee: false, reference_id: null, created_by: OWNER, ...extra });
const vch = (id, i, num, status, type, extra = {}) => ({ id, treasury_id: uuid(i), voucher_number: num, status, type, source: "manual", source_type: null, party_id: null, party_name: null,
  amount: 100, category_id: null, branch_id: B1, recipient_name: null, description: `حركة ${i}`, voucher_date: TODAY, payment_method: "cash", created_at: `${TODAY}T08:00:00Z`, tenant_id: T, ...extra });
function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 },
      { id: B2, name: "مكتب ومخزن شلبى", code: "B2", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], vessel_access: [], vessel_accounts: [], vessel_transfers: [],
    treasury: [
      tr(1, "income", "cash", 1000, TODAY),
      tr(2, "expense", "cash", 200, TODAY),
      tr(3, "income", "cash", 300, TODAY),
      // the reversal of PV-2 («إلغاء سند»): reference_id = the voucher
      tr(7, "income", "cash", 200, TODAY, { category: "إلغاء سند", reference_id: "v-0002" }),
    ],
    treasury_transfers: [
      { id: "tt-1", from_branch_id: B1, to_branch_id: B2, amount: 500, payment_method: "cash", reference_number: "TT-OK", created_at: `${TODAY}T08:00:00Z`, acknowledged_at: `${TODAY}T09:00:00Z`, reason: "تحويل مؤكد" },
      { id: "tt-2", from_branch_id: B1, to_branch_id: B2, amount: 700, payment_method: "cash", reference_number: "TT-NO", created_at: `${TODAY}T08:30:00Z`, rejected_at: `${TODAY}T09:30:00Z`, reason: "تحويل مرفوض" },
    ],
    vouchers: [
      vch("v-0001", 1, "RV-1", "active", "receipt", { amount: 1000 }),
      vch("v-0002", 2, "PV-2", "cancelled", "payment", { amount: 200, cancel_reason: "خطأ في المبلغ" }),
      vch("v-0003", 3, "RV-3", "active", "receipt", { amount: 300 }),
    ],
    voucher_categories: [],
    transfer_fees: [],
    settings: [],
  };
}

function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (k === "or") {
      const parts = v.replace(/^\(|\)$/g, "").match(/[a-z_]+\.in\.\([^)]*\)/g) || [];
      if (parts.length) rows = rows.filter((r) => parts.some((p) => { const m2 = /^([a-z_]+)\.in\.\((.*)\)$/.exec(p); return m2.length && m2[2].replace(/"/g, "").split(",").includes(String(r[m2[1]])); }));
      continue;
    }
    if (["select", "order", "limit", "offset", "on_conflict"].includes(k) || k.includes(".")) continue;
    if (v.startsWith("not.in.")) { const list = v.slice(7).replace(/[()"]/g, "").split(","); rows = rows.filter((r) => !list.includes(String(r[k]))); continue; }
    if (v.startsWith("not.is.null")) { rows = rows.filter((r) => r[k] !== null && r[k] !== undefined); continue; }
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
      if (name === "vessel_account_usage" || name === "vessel_accounts_usage") return json(db.usage);
      if (name === "vessel_account_last_moves") return json(db.moves);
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


async function open(browser, db, me) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ar-EG" });
  const page = await ctx.newPage();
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
      db.calls.push({ rpc: name, body });
      if (name === "vessel_count_board") return json({ can_count: true, is_owner: true, mode: "owner", vessels: [{ method: "cash", label: "النقد", balance: 1000 }], counts: [
        { id: "vc1", number: "VC-OK", method: "cash", label: "النقد", date: TODAY, system: 100, actual: 90, difference: -10, status: "applied", treatment: "prior_years", counted_by: "x" },
        { id: "vc2", number: "VC-CAN", method: "cash", label: "النقد", date: TODAY, system: 100, actual: 80, difference: -20, status: "cancelled", treatment: "prior_years", counted_by: "x", cancel_reason: "غلط" },
        { id: "vc3", number: "VC-REJ", method: "cash", label: "النقد", date: TODAY, system: 100, actual: 70, difference: -30, status: "rejected", treatment: null, counted_by: "x", reason: "العد غلط" }] });
      if (name === "get_branch_wallet_balances") return json([{ cash_balance: 1300, vodafone_balance: 0, instapay_balance: 0, bank_balance: 0, other_balance: 0, total_balance: 1300 }]);
      if (name === "treasury_balance_after") return json((body.p_ids || []).map((id, i) => ({ id, balance_after: 1000 - i })));
      if (name === "treasury_row_links") return json((body.p_ids || []).map((id) => ({ id, account_name: "حساب", src_type: null,
        ...(id === uuid(7) ? { cancelled_voucher_id: "v-0002", cancelled_voucher_number: "PV-2" } : {}) })));
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") return json([]);
      db.calls.push({ table, get: decodeURIComponent(url.search) });
      let rows = filt(db[table] ?? [], url);
      if (table === "treasury_transfers") rows = rows.map((r) => ({ ...r, from_branch: { name: "معرض سكة تلة" }, to_branch: { name: "مكتب ومخزن شلبى" } }));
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1200); };
const txt = (loc) => loc.first().innerText().catch(() => "");
const tableText = async (page) => (await page.locator("table tbody").allInnerTexts().catch(() => [])).join(" ").replace(/\s+/g, " ");

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  const act = page.getByTestId("treasury-view-active"), can = page.getByTestId("treasury-view-cancelled");
  check("two pills above the tabs: «الحركات النشطة» / «الحركات الملغاة»", (await txt(act)) === "الحركات النشطة" && (await txt(can)) === "الحركات الملغاة");
  check("«النشطة» selected at first", (await act.getAttribute("aria-selected")) === "true");
  check("the old tab «الحركات العكسية والإلغاءات» is gone", !(await page.getByText("الحركات العكسية والإلغاءات").first().isVisible().catch(() => false)));
  let t = await tableText(page);
  check("active: RV-1 and RV-3 listed", t.includes("RV-1") && t.includes("RV-3"), t.slice(0, 300));
  check("active: the cancelled PV-2 and its reversal are NOT listed", !t.includes("PV-2"), t.slice(0, 300));
  const periodQ = db.calls.filter((c) => c.table === "treasury" && /select=id,type,payment_method,amount/.test(c.get || ""));
  check("period cards read every row (no view filter on their query)", periodQ.length > 0 && periodQ.every((c) => !/not\.in|or=/.test(c.get)), periodQ.map((c) => c.get).join(" | ").slice(0, 300));

  await can.click(); await settle(page);
  check("click «الملغاة»: ?view=cancelled in the address", page.url().includes("view=cancelled"), page.url());
  t = await tableText(page);
  check("cancelled: PV-2 and its «إلغاء سند» row", (t.match(/PV-2/g) || []).length >= 2, t.slice(0, 400));
  check("cancelled: active RV-1 / RV-3 are NOT listed", !t.includes("RV-1") && !t.includes("RV-3"), t.slice(0, 300));
  check("status «سند ملغي» on the original and «حركة إلغاء» on the reversal", t.includes("سند ملغي") && t.includes("حركة إلغاء"));
  const reasons = await page.getByTestId("cancel-reason").allInnerTexts().catch(() => []);
  check("«سبب الإلغاء» on both rows: «خطأ في المبلغ»", reasons.length === 2 && reasons.every((r) => r === "خطأ في المبلغ"), JSON.stringify(reasons));
  check("note under the pills (cards keep every row)", (await txt(page.getByTestId("treasury-view"))).includes("محسوبة على كل الحركات"));
  await page.screenshot({ path: `${OUT}/treasury-view-cancelled.png`, fullPage: false }).catch(() => {});

  // payments tab in «الملغاة»: the voucher table follows the page switch and draws none of its own
  db.calls.length = 0;
  await page.goto(`${BASE}/branch/${B1}/treasury?tab=payments&view=cancelled`); await settle(page);
  const vq = db.calls.filter((c) => c.table === "vouchers" && /select=\*/.test(c.get || "") && /type=eq\.payment/.test(c.get || ""));
  check("payments tab in «الملغاة» asks for cancelled vouchers", vq.length > 0 && vq.every((c) => c.get.includes("status=eq.cancelled")), vq.map((c) => c.get).join(" | ").slice(0, 300));
  check("the voucher table draws no second switch", !(await page.getByRole("tab", { name: "السندات النشطة" }).isVisible().catch(() => false)));
  await page.getByTestId("treasury-view-active").click(); await settle(page);
  const vq2 = db.calls.filter((c) => c.table === "vouchers" && /type=eq\.payment/.test(c.get || "")).slice(-1)[0];
  check("back to «النشطة»: active vouchers", vq2 && vq2.get.includes("status=eq.active"), vq2?.get?.slice(0, 200));

  // transfers between branches
  await page.goto(`${BASE}/branch/${B1}/treasury?tab=transfers`); await settle(page);
  t = await tableText(page);
  check("transfers in «النشطة»: the confirmed one only", t.includes("TT-OK") && !t.includes("TT-NO"), t.slice(0, 300));
  await page.getByTestId("treasury-view-cancelled").click(); await settle(page);
  t = await tableText(page);
  check("transfers in «الملغاة»: the rejected one only", t.includes("TT-NO") && !t.includes("TT-OK"), t.slice(0, 300));

  // «تسويات الأوعية» follows the same switch (owner 2026-12-10 «الشكل العام واحد»)
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  await page.getByTestId("treasury-view-active").click(); await settle(page);
  await page.getByRole("tab", { name: /تسويات الأوعية/ }).first().click(); await settle(page);
  const panel = () => page.locator("body").innerText().catch(() => "");
  t = await panel();
  check("counts in «النشطة»: the done one only", t.includes("VC-OK") && !t.includes("VC-CAN") && !t.includes("VC-REJ"), (t.match(/VC-[A-Z]+/g) || []).join(",") + " | " + (t.match(/تسويات الأوعية[^]{0,200}/)?.[0] ?? "").replace(/\s+/g, " "));
  await page.getByTestId("treasury-view-cancelled").click(); await settle(page);
  t = await panel();
  check("counts in «الملغاة»: cancelled + refused", t.includes("VC-CAN") && t.includes("VC-REJ") && !t.includes("VC-OK"), (t.match(/VC-[A-Z]+/g) || []).join(","));

  // the old link to the reversals tab
  await page.goto(`${BASE}/branch/${B1}/treasury?tab=reversals`); await settle(page);
  check("old ?tab=reversals opens «حركات الخزينة» in «الملغاة»", (await page.getByTestId("treasury-view-cancelled").getAttribute("aria-selected")) === "true"
    && (await tableText(page)).includes("PV-2"));

  // the (i) on «العمولة» of «تحويل بين الأوعية» (owner 2026-12-09 «ضيفها في كله»)
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  if (!(await page.getByRole("button", { name: /تحويل بين الأوعية/ }).first().isVisible().catch(() => false))) { await page.getByRole("button", { name: /إجراءات/ }).first().click().catch(() => {}); await page.waitForTimeout(300); }
  await page.getByText("تحويل بين الأوعية", { exact: false }).last().click().catch(() => {}); await page.waitForTimeout(600);
  const fh = page.getByTestId("hint-vessel-transfer-fee");
  check("vessel transfer: (i) beside «العمولة»", await fh.isVisible().catch(() => false));
  await fh.click().catch(() => {}); await page.waitForTimeout(300);
  const fb = await txt(page.getByTestId("option-hint-body"));
  check("…shows what it does + an example (10,000 / 1%)", fb.includes("مثال") && fb.includes("10,000") && fb.includes("عمولات تحويل"), fb.replace(/\n/g, " | ").slice(0, 200));

  // «سبب الإلغاء» with common reasons (owner 2026-12-09)
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  await page.locator('button[title="إلغاء السند"]').first().evaluate((b) => b.click()).catch(() => {}); await page.waitForTimeout(500);
  const chips = page.getByTestId("cancel-reason-chips");
  check("cancel voucher: common reasons above «سبب الإلغاء»", await chips.isVisible().catch(() => false),
    `buttons=${await page.locator('button[title="إلغاء السند"]').count()} dialog=${(await txt(page.locator('[role="dialog"]'))).slice(0, 120)}`);
  await chips.getByText("تسجيل مكرر").click().catch(() => {}); await page.waitForTimeout(200);
  const filled = await page.locator('[role="dialog"] textarea').first().inputValue().catch(() => "");
  check("…a click fills the reason", filled === "تسجيل مكرر", filled);

  const errs = db.calls.filter((c) => c.pageerror);
  check("no page errors", errs.length === 0, errs.map((e) => e.pageerror).join(" | ").slice(0, 400));
  console.log(results.join("\n"));
  console.log(results.some((r) => r.startsWith("❌")) ? "SOME FAILED" : "ALL PASS");
  await browser.close();
})();

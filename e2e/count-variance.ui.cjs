// «تقرير فروقات الجرد» (spec stocktake-review §4, phase 3): cards, filters, row details, Excel / PDF buttons.
// Database faked in the browser. Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/count-variance.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "7a9f9e1b-d6ae-47c0-9965-bf23d0d31213";
const P1 = "b0000001-0000-4000-8000-000000000001";
const E1 = "e0000001-0000-4000-8000-000000000009";

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;



const S1 = "51000000-0000-4000-8000-000000000001";
const NAMES = ["شاشة 43 بوصة", "غسالة 8 كيلو", "ثلاجة 16 قدم", "مروحة ستاند", "سخان غاز 10 لتر", "بوتاجاز 5 شعلة", "مكواة بخار", "خلاط كهربائي", "تكييف 1.5 حصان", "ميكروويف 25 لتر"];
const DIFFS = [-2, 3, 0, -1, 1, 0, -4, 2, 0, -1];
const COST = [9800, 11500, 14200, 1450, 3900, 7600, 650, 1200, 21500, 3300];
function makeDb() {
  const items = NAMES.map((n, i) => ({ id: `i${i}`, session_id: S1, product_id: `p${i}`, product_code: String(901 + i), product_name: n,
    system_quantity: 5, actual_quantity: 5 + DIFFS[i], difference: DIFFS[i], unit_cost: COST[i], not_counted: false }));
  items.push({ id: "i10", session_id: S1, product_id: "p10", product_code: "911", product_name: "مكنسة كهربائية", system_quantity: 2, actual_quantity: null, difference: -2, unit_cost: 2500, not_counted: true });
  return { calls: [],
    profiles: [{ id: OWNER, name: "المالك", username: "owner", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [], role_permissions: [], user_permissions: [], permission_templates: [], transfer_fees: [],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "FR-004", tenant_id: T, is_active: true, is_system: false, platform_paused: false },
      { id: "b2", name: "معرض عبدالمنعم", code: "FR-005", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    inventory_sessions: [{ id: S1, tenant_id: T, branch_id: B1, status: "reviewing", created_at: "2026-12-16T16:10:52Z", branches: { name: "معرض سكة تلة" } }],
    inventory_session_items: items,
    employees: [{ id: "emp-1", name: "أمين مخزن سكة", branch_id: B1, is_active: true }],
    equity_partners: [{ id: "par-1", name: "م/محمد ناصر", is_active: true, archived_at: null, tenant_id: T }],
    products: items.map((it, i) => ({ id: it.product_id, sku: it.product_code, branch_id: B1, quantity: 5 + (DIFFS[i] ?? 0), avg_cost: COST[i] ?? 2500, cost_price: 0 })),
    count_item_moves: [{ id: "m1", session_id: S1, from_code: "907", to_code: "908", from_name: "", to_name: "", qty: 2, status: "active", in_value: 1300, out_value: 1300, created_at: "2026-12-17T10:00:00Z", reason: "اتسجلت على كود غلط" }],
    count_compare_actions: [{ id: "a1", kind: "transfer", code: "902", from_branch: "b2", to_branch: B1, from_session: "s2", to_session: S1, session_id: null, qty: 1, status: "done", reason: "أخذها الفرع ولم تُسجّل", created_at: "2026-12-17T11:00:00Z" }],
    count_value_overrides: [{ session_id: S1, code: "901", real_value: 19600, approved: 15000, reason: "قطعة مكسورة", gap_to: "prior" }],
    inventory_item_doc_links: [{ session_id: S1, item_id: "i1", kind: "purchase", doc_number: "PO25287", effect: 1, created_at: "2026-12-17T09:00:00Z" }],
  };
}
// «تسوية جماعية» (0412): 902 counted 8 then sold 1 after its count; 901 recorded at 10:00, one sold BEFORE it was counted
const SETTLE = { status: "reviewing", snapshot_at: "2026-12-16T16:10:52Z", blocked: [], items: [
  { item_id: "i1", product_id: "p1", product_code: "902", product_name: "غسالة 8 كيلو", unit: null, system: 5, actual: 8, counted_at: "2026-12-16T16:10:52Z", recorded: false,
    before: [], before_sum: 0, after: [{ kind: "sale", doc_number: "IN49000", doc_at: "2026-12-18T12:00:00Z", effect: -1 }], after_sum: -1, current: 4, delta: 3, unit_cost: 11500, now_cost: 11500 },
  { item_id: "i0", product_id: "p0", product_code: "901", product_name: "شاشة 43 بوصة", unit: null, system: 5, actual: 3, counted_at: "2026-12-17T10:00:00Z", recorded: true,
    before: [{ kind: "sale", doc_number: "IN48900", doc_at: "2026-12-17T09:00:00Z", effect: -1 }], before_sum: -1, after: [], after_sum: 0, current: 4, delta: -1, unit_cost: 9800, now_cost: 9800 },
  { item_id: "i4", product_id: "p4", product_code: "905", product_name: "سخان غاز 10 لتر", unit: null, system: 5, actual: 6, counted_at: "2026-12-16T16:10:52Z", recorded: false,
    before: [], before_sum: 0, after: [], after_sum: 0, current: 5, delta: 1, unit_cost: 3900, now_cost: 3900 },
  // 0414: −11 at the opening (written 0), counted 2 → the owner chooses
  { item_id: "i9", product_id: "p9", product_code: "1239", product_name: "سخان أوليمبك 6 لتر", unit: null, system: 0, actual: 2, counted_at: "2026-12-16T16:10:52Z", recorded: true,
    before: [], before_sum: 0, after: [], after_sum: 0, current: -8, delta: 0, unit_cost: 3000, now_cost: 3000,
    not_counted: false, open_negative: -11, negative_mode: null, outcomes: { real: 5, keep: -6, zero: 0 } },
], };
SETTLE.blocked = ["حدد ما يحدث لـ1 صنف كان رصيده بالسالب وقت فتح الجرد (1239)"];
const DRY = { number: "JRD-20261219030000", bearers: [{ bearer: "employee", code: "901", mode: "advance", employee: "محمد علي", partner: null,
    applied: { advance_id: "a1", amount: 9800, monthly: 1000, doc: "SJ-(يُرقَّم عند التنفيذ)", items: [{ code: "901" }] } }],
  items: [
    { code: "902", name: "غسالة 8 كيلو", before: 4, after: 7, diff: 3, unit_cost: 11500, value: 34500 },
    { code: "901", name: "شاشة 43 بوصة", before: 4, after: 3, diff: -1, unit_cost: 9800, value: -9800 },
    { code: "905", name: "سخان غاز 10 لتر", before: 5, after: 6, diff: 1, unit_cost: 3900, value: 3900 },
    { code: "1239", name: "سخان أوليمبك 6 لتر", before: -8, after: 5, diff: 13, unit_cost: 3000, value: 39000 }],
  entries: [{ number: "JRD-20261219030000", date: "2026-12-19", description: "فروقات جرد مخزون — JRD-20261219030000", lines: [
      { code: "5600", account: "عجز الجرد", debit: 9800, credit: 0, description: "عجز جرد" },
      { code: "1300", account: "المخزون", debit: 0, credit: 9800, description: "تخفيض المخزون — عجز جرد" },
      { code: "1300", account: "المخزون", debit: 77400, credit: 0, description: "زيادة المخزون — فروقات جرد" },
      { code: "4300", account: "إيراد فروقات الجرد", debit: 0, credit: 77400, description: "إيراد فروقات جرد" }] },
    { number: "JE-1", date: "2026-12-19", description: "فروقات جرد — من يتحملها — JRD-20261219030000", lines: [
      { code: "1450", account: "سلف الموظفين", debit: 9800, credit: 0, description: "عجز جرد على موظف — سلفة بأقساط" },
      { code: "5600", account: "عجز الجرد", debit: 0, credit: 9800, description: "العجز يتحمله الموظف" }] }] };
const BEARERS = [{ code: "901", bearer: "employee", employee_id: "emp-x", employee: "محمد علي", mode: "advance", monthly: 1000 }, { code: null, bearer: "year", employee: null, mode: null }];
const RPC = {
  count_settle_preview: () => SETTLE,
  count_set_negative_mode: (b) => {
    for (const i of SETTLE.items) if ((b.p_items || []).includes(i.item_id)) {
      i.negative_mode = b.p_mode; i.delta = i.outcomes[b.p_mode] - i.current;
    }
    SETTLE.blocked = SETTLE.items.some((i) => i.open_negative < 0 && !i.not_counted && !i.negative_mode) ? SETTLE.blocked : [];
    return 1;
  },
  count_settle_dry_run: () => DRY,
  count_bearers_of: () => BEARERS,
  count_set_bearer: (b) => {
    const row = { code: b.p_code, bearer: b.p_bearer, employee_id: b.p_employee ?? null, employee: b.p_employee ? "أمين مخزن سكة" : null,
      partner_id: b.p_partner ?? null, partner: b.p_partner ? "م/محمد ناصر" : null, mode: b.p_mode ?? null, monthly: b.p_monthly ?? null };
    const k = BEARERS.findIndex((x) => x.code === b.p_code);
    if (k >= 0) BEARERS[k] = row; else BEARERS.push(row);
    return null;
  },
  count_compare_moves: [{ branch_id: B1, branch_name: "معرض سكة تلة", last_count_at: "2026-11-30", day: "2026-12-03", kind: "sale", doc: "IN48012", qty: -1 },
    { branch_id: B1, branch_name: "معرض سكة تلة", last_count_at: "2026-11-30", day: "2026-12-09", kind: "purchase", doc: "PO25210", qty: 2 }],
};
function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "or"].includes(k) || k.includes(".")) continue;
    const m = /^(eq|neq|is|in)\.(.*)$/.exec(v); if (!m) continue;
    const [, op, raw] = m;
    rows = rows.filter((r) => {
      const x = r[k];
      if (op === "eq") return x === undefined || String(x) === raw;
      if (op === "neq") return String(x) !== raw;
      if (op === "is") return raw === "null" ? x == null : String(x) === raw;
      return raw.replace(/[()"]/g, "").split(",").includes(String(x));
    });
  }
  return rows;
}

async function open(browser, db, me) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ar-EG" });
  // these checks click a row's own buttons: keep them in the row (the «⋮» menu itself is tested in column-resize / roles-buttons)
  await ctx.addInitScript(() => { const on = () => document.documentElement?.setAttribute("data-no-row-menu", ""); on(); document.addEventListener("readystatechange", on); });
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
      if (typeof RPC[name] === "function") return json(RPC[name](body));
      if (RPC[name]) return json(RPC[name]);
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { db.calls.push({ table, method }); return json([]); }
      const rows = filt(db[table] ?? [], url);
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}`, "access-control-allow-origin": "*", "access-control-expose-headers": "Content-Range" }, body: JSON.stringify(rows) });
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

const shot1280 = (page, loc, name) => loc.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { page, ctx } = await open(browser, db, OWNER);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${BASE}/branch/${B1}/inventory-count/${S1}/variance`); await settle(page);
  const cards = await page.getByTestId("variance-cards").innerText();
  check("كارت العجز = 2×9800 + 1450 + 4×650 + 3300 = 26,950 والزيادة 40,800", cards.includes("26,950") && cards.includes("40,800"), cards.replace(/\n/g, " | "));
  check("11 صنف في الجدول", (await page.locator("tbody tr[data-testid^=vrow-]").count()) === 11);
  check("أول صف = أكبر قيمة (902: 34,500)", (await page.locator("tbody tr[data-testid^=vrow-]").first().getAttribute("data-testid")) === "vrow-902");
  const r1 = await page.getByTestId("vrow-901").innerText();
  check("901: من يتحمل = محمد علي (سلفة)", r1.includes("محمد علي (سلفة)"), r1.replace(/\s+/g, " "));
  const r2 = await page.getByTestId("vrow-902").innerText();
  check("902: الإجراء فيه التحويل والفاتورة", r2.includes("تحويل 1 من معرض عبدالمنعم") && r2.includes("PO25287"), r2.replace(/\s+/g, " "));
  await page.screenshot({ path: `${OUT}/count-variance-1280.png`, fullPage: true });
  // the ONE filter panel of the system (owner 2026-12-19): a draft applied on «بحث»
  const vf = page.getByTestId("variance-filters");
  check("الفلتر الموحد + «استبعاد الكميات الصفرية»", await vf.locator("[data-unified-filters]").isVisible() && /استبعاد الكميات الصفرية/.test(await vf.innerText()));
  await vf.getByTestId("uf-toggle").click(); await page.waitForTimeout(300);
  await vf.getByRole("combobox", { name: "الحالة" }).click(); await page.getByRole("option", { name: /^عجز/ }).click(); await page.waitForTimeout(200);
  check("قبل «بحث» الجدول زي ما هو", (await page.locator("tbody tr[data-testid^=vrow-]").count()) === 11);
  await vf.getByRole("button", { name: /^بحث$/ }).click(); await page.waitForTimeout(300);
  check("فلتر العجز = 4 أصناف", (await page.locator("tbody tr[data-testid^=vrow-]").count()) === 4);
  await shot1280(page, vf, "count-variance-filter-1280");
  await vf.getByLabel("المبلغ من").fill("5000"); await vf.getByRole("button", { name: /^بحث$/ }).click(); await page.waitForTimeout(300);
  check("فلتر قيمة الفرق من 5000 = صنف واحد", (await page.locator("tbody tr[data-testid^=vrow-]").count()) === 1);
  await vf.getByRole("button", { name: "مسح الفلتر" }).click(); await page.waitForTimeout(300);
  check("«مسح الفلتر» رجّع الـ 11", (await page.locator("tbody tr[data-testid^=vrow-]").count()) === 11);
  await page.getByTestId("vrow-908").click(); await settle(page);
  const det = await page.getByTestId("variance-details").innerText();
  check("السهم بيفتح المستندات والنقل", det.includes("IN48012") && det.includes("نقل 2 من 907 إلى 908"), det.replace(/\s+/g, " "));
  await page.screenshot({ path: `${OUT}/count-variance-details-1280.png`, fullPage: true });
  const hscroll = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  check("الصفحة من غير اسكرول جانبي", !hscroll);
  const errs = db.calls.filter((c) => c.pageerror);
  // 0407 — «القيمة المعتمدة» (owner, open count)
  const c901 = await page.getByTestId("av-open-901").innerText();
  check("901: القيمة المعتمدة 15,000 والفرق على السنوات السابقة", c901.includes("15,000") && c901.includes("السنوات السابقة"), c901.replace(/\s+/g, " "));
  await page.getByTestId("av-open-902").click(); await settle(page);
  check("نافذة القيمة المعتمدة فيها القيمة الحقيقية", (await page.getByTestId("av-real").innerText()).includes("34,500"));
  await page.getByTestId("av-value").fill("40000"); await page.getByTestId("av-reason").fill("تجربة"); await page.waitForTimeout(200);
  check("أكبر من الحقيقية = ممنوع", (await page.getByTestId("approved-value").innerText()).includes("لا تزيد عن القيمة الحقيقية"));
  await page.getByTestId("av-value").fill("30000"); await page.getByTestId("av-gap-prior").click(); await page.waitForTimeout(200);
  const eff = await page.getByTestId("av-effect").innerText();
  check("ما سيحدث: 34,500 ← 30,000 والفرق 4,500 على أرباح السنوات السابقة", eff.includes("30,000") && eff.includes("4,500") && eff.includes("أرباح السنوات السابقة"), eff.replace(/\s+/g, " "));
  await page.screenshot({ path: `${OUT}/count-approved-value-1280.png` });
  await page.getByTestId("av-save").click(); await settle(page); await page.screenshot({ path: `${OUT}/count-approved-review-1280.png` });
  const confirm = page.getByRole("button", { name: "تأكيد وحفظ" });   // «راجع قبل التنفيذ» shows only when the company switched it on
  if (await confirm.count()) { await confirm.click(); await settle(page); }
  const call = db.calls.find((c) => c.rpc === "count_set_value");
  check("الحفظ بيبعت count_set_value بالقيمة والسبب واتجاه الفرق", !!call && call.body.p_code === "902" && call.body.p_approved === 30000 && call.body.p_gap_to === "prior" && call.body.p_reason === "تجربة", JSON.stringify(call?.body));
  // «بحث تلقائي» (settings ← «البحث والعرض»): typing filters with no «بحث» press
  db.settings = [{ key: "display_settings", value: { autoSearch: true } }];
  await page.reload(); await settle(page);
  await page.getByTestId("variance-filters").getByTestId("uf-pill-search").fill("غسالة"); await page.waitForTimeout(900);
  check("بحث تلقائي: الكتابة بتفلتر من غير «بحث»", (await page.locator("tbody tr[data-testid^=vrow-]").count()) === 1);
  db.settings = []; await page.evaluate(() => localStorage.removeItem("ds:v1"));
  // «تسوية جماعية»
  await page.goto(`${BASE}/branch/${B1}/inventory-count/${S1}/variance`).catch(() => {}); await settle(page);
  await page.evaluate(() => { window.__E2E_REVIEW__ = true; });
  await page.getByTestId("settle-all-btn").click(); await settle(page);
  const sm = (await page.getByTestId("settle-moved").innerText()).replace(/\s+/g, " ");
  check("«اتحرك بعد الجرد: 2 صنف» — 902 و901 بس", /اتحرك بعد الجرد: 2 صنف/.test(sm) && await page.getByTestId("settle-row-902").count() === 1
    && await page.getByTestId("settle-row-901").count() === 1 && await page.getByTestId("settle-row-905").count() === 0, sm.slice(0, 200));
  const r902 = (await page.getByTestId("settle-row-902").innerText()).replace(/\s+/g, " ");
  check("902: كانت 8، بيع IN49000 (-1)، الحالية 4، بعد التسوية 7", /8/.test(r902) && /بيع IN49000 -1/.test(r902) && /\b4\b/.test(r902) && /\b7\b/.test(r902), r902);
  const r901 = (await page.getByTestId("settle-row-901").innerText()).replace(/\s+/g, " ");
  check("901: البيعة قبل عدّه متعلّمة «قبل العدّ»", /قبل العدّ: بيع IN48900 -1/.test(r901), r901);
  const ng = (await page.getByTestId("neg-row-1239").innerText().catch(() => "")).replace(/\s+/g, " ");
  check("كانت بالسالب: 1239 وقت الفتح −11، اتعدّ 2، الاختيارات 5 / −6 / 0", /-11/.test(ng) && /من رقمه الحقيقي ← 5/.test(ng) && /يبقى بالسالب ← -6/.test(ng) && /يُصفَّر ← 0/.test(ng), ng);
  const dlg0 = (await page.getByTestId("settle-dialog").innerText()).replace(/\s+/g, " ");
  check("من غير اختيار: التسوية واقفة «حدد ما يحدث لـ1 صنف»", /حدد ما يحدث لـ1 صنف/.test(dlg0) && !db.calls.some((c) => c.rpc === "count_settle_dry_run"), dlg0.slice(0, 200));
  await page.getByTestId("neg-1239-real").click(); await settle(page);
  const sn = db.calls.filter((c) => c.rpc === "count_set_negative_mode");
  check("اختيار «من رقمه الحقيقي» يتحفظ للصنف ده بس", sn.length === 1 && sn[0].body.p_mode === "real" && JSON.stringify(sn[0].body.p_items) === '["i9"]', JSON.stringify(sn.map((x) => x.body)));
  const ng2 = (await page.getByTestId("neg-row-1239").innerText().catch(() => "")).replace(/\s+/g, " ");
  check("بعد الاختيار: 1239 بعد التسوية 5 (+13) ومراجعة الاعتماد اتجهزت", /\b5\b/.test(ng2) && /\+13/.test(ng2) && db.calls.some((c) => c.rpc === "count_settle_dry_run"), ng2);
  // «على مَن يقع الفرق؟» (owner 2026-12-19): the branch's choice and one item's own choice, saved on the count at once
  check("«على مَن يقع الفرق؟» في التسوية الجماعية", await page.getByTestId("settle-bearer").isVisible() && await page.getByTestId("settle-bearer-branch-opt-employee").isVisible());
  await page.getByTestId("settle-bearer-branch-opt-employee").click(); await page.waitForTimeout(300);
  const blk = (await page.getByTestId("settle-dialog").innerText()).replace(/\s+/g, " ");
  check("موظف من غير اسم: التسوية واقفة «اختر الموظف»", /على مَن يقع الفرق: اختر الموظف/.test(blk), blk.slice(-300));
  await page.getByTestId("settle-bearer-branch-employee").click(); await page.waitForTimeout(300);
  await page.getByRole("option", { name: "أمين مخزن سكة" }).click(); await page.waitForTimeout(1500); await settle(page);
  const sb1 = db.calls.filter((c) => c.rpc === "count_set_bearer").map((c) => c.body);
  check("اختيار الفرع يتحفظ لوحده (موظف، سلفة)", sb1.some((x) => x.p_code === null && x.p_bearer === "employee" && x.p_employee === "emp-1" && x.p_mode === "advance" && x.p_monthly > 0), JSON.stringify(sb1));
  await page.getByTestId("settle-bearer-items-toggle").click(); await page.waitForTimeout(300);
  const r901b = (await page.getByTestId("bearer-item-901").innerText()).replace(/\s+/g, " ");
  check("901 له اختيار خاص (محمد علي)", /محمد علي/.test(r901b) && /خاص بالصنف/.test(r901b), r901b);
  await page.getByTestId("bearer-item-902-edit").click(); await page.waitForTimeout(300);
  await page.getByTestId("bearer-item-902-picker-opt-partner").click(); await page.waitForTimeout(300);
  check("زيادة 902 على شريك: من غير طريقة خصم", (await page.getByTestId("bearer-item-902-picker-partner-mode").count()) === 0);
  await page.getByTestId("bearer-item-902-picker-partner").click(); await page.waitForTimeout(300);
  await page.getByRole("option", { name: "م/محمد ناصر" }).click(); await page.waitForTimeout(300);
  await page.getByTestId("settle-dialog").screenshot({ path: `${OUT}/count-settle-bearer-1280.png` }).catch(() => {});
  await page.getByTestId("bearer-item-902-save").click(); await settle(page);
  const sb2 = db.calls.filter((c) => c.rpc === "count_set_bearer").map((c) => c.body);
  check("اختيار 902 يتحفظ للصنف (شريك)", sb2.some((x) => x.p_code === "902" && x.p_bearer === "partner" && x.p_partner === "par-1"), JSON.stringify(sb2));
  const r902b = (await page.getByTestId("bearer-item-902").innerText()).replace(/\s+/g, " ");
  check("902 بقى على الشريك", /م\/محمد ناصر/.test(r902b) && /تُضاف إلى أرباحه/.test(r902b), r902b);
  await page.getByTestId("settle-dialog").screenshot({ path: `${OUT}/count-settle-1280.png` }).catch(() => {});
  await page.getByTestId("settle-ok").click(); await page.waitForTimeout(800);
  const rv = (await page.getByTestId("review-page").innerText().catch(() => "")).replace(/\s+/g, " ");
  check("«راجع قبل التنفيذ»: يزيد / يقل / تكلفة البضاعة / ربح السنة / على الموظف", /أصناف تزيد/.test(rv) && /أصناف تقل/.test(rv) && /تكلفة البضاعة المتاحة/.test(rv)
    && /أرباح السنة الحالية/.test(rv) && /على محمد علي/.test(rv) && /902 — غسالة 8 كيلو/.test(rv), rv.slice(0, 400));
  check("«راجع قبل التنفيذ» فيها المستند والقيود بحساباتها (مدين / دائن)", /المستندات والقيود التي ستُسجَّل/.test(rv) && /عجز الجرد/.test(rv) && /إيراد فروقات الجرد/.test(rv)
    && /سلف الموظفين/.test(rv) && /مدين/.test(rv) && /دائن/.test(rv), rv.slice(0, 300));
  check("«راجع قبل التنفيذ» فيها السلفة وأين سيظهر كل شيء", /سلفة بأقساط على محمد علي/.test(rv) && /أين سيظهر ذلك/.test(rv) && /دفتر اليومية/.test(rv) && /1239 — سخان أوليمبك/.test(rv), rv.slice(-400));
  const rw = await page.getByTestId("review-page").evaluate((e) => e.getBoundingClientRect().width).catch(() => 0);
  check("«راجع قبل التنفيذ» عريضة (> 1000 بكسل على 1440)", rw > 1000, String(rw));
  check("«راجع قبل التنفيذ» فيها «على مَن يقع الفرق»", /على مَن يقع الفرق/.test(rv) && /أمين مخزن سكة/.test(rv), rv.slice(0, 500));
  await page.getByTestId("review-page").screenshot({ path: `${OUT}/count-settle-review-1280.png` }).catch(() => {});
  await page.getByTestId("review-docs").scrollIntoViewIfNeeded().catch(() => {});
  await page.getByTestId("review-page").screenshot({ path: `${OUT}/count-settle-review-items-1280.png` }).catch(() => {});
  await page.getByTestId("review-confirm").click(); await settle(page);
  const ap = db.calls.filter((c) => c.rpc === "approve_inventory_session");
  check("«تأكيد وتنفيذ» = اعتماد الجرد مرة واحدة", ap.length === 1 && ap[0].body.p_session_id === S1, JSON.stringify(ap.map((a) => a.body)));
  const errs2 = db.calls.filter((c) => c.pageerror);
  check("مفيش أخطاء في الصفحة", errs2.length === 0, errs2.map((e) => e.pageerror).join(" | "));
  check("مفيش كتابة على جداول الجرد", !db.calls.some((c) => c.method && /inventory|count_/.test(c.table)), JSON.stringify(db.calls.filter((c) => c.method)));
  await ctx.close();
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

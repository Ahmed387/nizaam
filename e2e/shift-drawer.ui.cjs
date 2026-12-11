// (harness copied from shift-close-logout) «إخفاء المتوقع عن الكاشير» + «مدة الطلبات» + «الطلبات / الفروق الملغاة» (migration 0345, owner «طبق» 2026-12-09):
// a blind cashier sees no expected amount; a mismatch asks to count again; the same number twice goes through and he reads
// «المفترض في الدرج X — تم إرسال إشعار إلى المسؤول». The owner switches it for the company / per branch on «سجل الورديات»,
// cancelled differences sit under «الفروق الملغاة», cancelled requests under «الطلبات الملغاة», and settings → «مدة الطلبات».
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/shift-close-logout.ui.cjs
const { chromium } = require("playwright");
const fs = require("fs");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const NOUR = "598491e8-589f-4ad1-88a6-62d6e9114bde";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a", CASH = "a3174891-0000-0000-0000-000000000001", MGR = "a3174891-0000-0000-0000-000000000002";
const B1 = "1329f6cc-0000-0000-0000-000000000001", B2 = "1329f6cc-0000-0000-0000-000000000002";

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;

function makeDb() {
  return {
    calls: [],
    profiles: [
      { id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true },
      { id: CASH, name: "mohayassr07", username: "mohayassr07", tenant_id: T, is_active: true },
      { id: MGR, name: "مدير الفرع", username: "mgr", tenant_id: T, is_active: true },
      { id: NOUR, name: "د/نور ناصر", username: "nour", tenant_id: T, is_active: true },
    ],
    user_roles: [
      { user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T },
      { user_id: CASH, role: "cashier", tenant_id: T }, { user_id: NOUR, role: "cashier", tenant_id: T }, { user_id: MGR, role: "branch_manager", tenant_id: T },
    ],
    branch_users: [
      { user_id: CASH, branch_id: B1, access_level: "manage", tenant_id: T },
      { user_id: CASH, branch_id: B2, access_level: "manage", tenant_id: T },
      { user_id: MGR, branch_id: B1, access_level: "manage", tenant_id: T },
      { user_id: NOUR, branch_id: B2, access_level: "manage", tenant_id: T },
    ],
    branches: [
      { id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false },
      { id: B2, name: "معرض عبدالمنعم الغربى", code: "B2", tenant_id: T, is_active: true, is_system: false, platform_paused: false },
    ],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [{ id: "e-cash", user_id: CASH, tenant_id: T, is_active: true }],
    role_permissions: [],
    user_permissions: [{ user_id: CASH, tenant_id: T, permission_key: "part.dashboard.gross_profit_today.view", allowed: false }],
    permission_templates: [],
    products: [{ id: "p1", name: "غسالة تجربة", sku: "SKU-1", branch_id: B1, tenant_id: T, quantity: 3, low_stock_alert: 1, cost_price: 100, selling_price: 150, market_price: 160, created_at: "2026-10-01T10:00:00Z" }],
  };
}

function filt(rows, url) {
  // PostgREST «or=(a.eq.x,b.eq.y)»
  const orq = url.searchParams.get("or");
  if (orq) {
    const terms = orq.replace(/^\(|\)$/g, "").split(",").map((t) => t.split(".")).filter((t) => t[1] === "eq");
    rows = rows.filter((r) => terms.some(([c, , val]) => String(r[c]) === val));
  }
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict"].includes(k)) continue;
    const m = /^eq\.(.*)$/.exec(v);
    if (m) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === m[1]);
  }
  return rows;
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
      if (name === "save_user_permissions") {
        db.user_permissions = db.user_permissions.filter((r) => r.user_id !== body.p_user)
          .concat(body.p_rows.map((r) => ({ user_id: body.p_user, tenant_id: T, permission_key: r.key, allowed: r.allowed, branch_id: r.branch ?? null })));
        return json(body.p_rows.length);
      }
      if (db.rpc && name in db.rpc) {
        const v0 = db.rpc[name]; const v = typeof v0 === "function" ? v0(body) : v0;
        if (v && v.__error) return json(v.__error, 400);
        if (v && typeof v === "object" && "__error" in v) delete v.__error;
        return json(v);
      }
      if (name === "branch_limit_status") return json({ limit: 3, used: 2, at_limit: false, pending: null });
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { let body = null; try { body = req.postDataJSON(); } catch {} db.calls.push({ table, method, body }); return json([]); }
      let rows = filt(db[table] ?? [], url);
      // the real API embeds the branch in branch_users («branches(*)»)
      if (table === "branch_users" && (url.searchParams.get("select") || "").includes("branches(")) rows = rows.map((r) => ({ ...r, branches: db.branches.find((b) => b.id === r.branch_id) }));
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}` }, body: JSON.stringify(rows) });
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(800); };
const shot = (page, n) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: false });


const now = new Date();
const iso = (minAgo) => new Date(now.getTime() - minAgo * 60000).toISOString();
// Shifts v2 (migration 0368, owner 2026-12-11): the real case of د/نور ناصر in عبدالمنعم — opened with 0, cash out −380.
const SH = "42c57d75-e888-4452-84b7-a5dde0245d53";
const rowsNour = [
  { id: "t1", at: iso(300), type: "income", amount: 90, category: "إلغاء سند", description: "إلغاء سند PV-9717", doc: "RV-9718", by: "احمد ناصر", counted: true },
  { id: "t2", at: iso(290), type: "expense", amount: 90, category: "رواتب", description: "صرف راتب", doc: "PV-9720", by: "د/نور ناصر", counted: true },
  { id: "t3", at: iso(250), type: "expense", amount: 10, category: "نثريات", description: "مياه", doc: "PV-9721", by: "د/نور ناصر", counted: true },
  { id: "t4", at: iso(200), type: "expense", amount: 40, category: "نثريات", description: "مواصلات", doc: "PV-9722", by: "د/نور ناصر", counted: true },
  { id: "t5", at: iso(150), type: "expense", amount: 60, category: "نثريات", description: "شاي وقهوة", doc: "PV-9723", by: "د/نور ناصر", counted: true },
  { id: "t6", at: iso(120), type: "expense", amount: 265, category: "نثريات", description: "كهرباء", doc: "PV-9724", by: "د/نور ناصر", counted: true },
  { id: "t7", at: iso(100), type: "expense", amount: 5, category: "نثريات", description: "أكياس", doc: "PV-9725", by: "د/نور ناصر", counted: true },
  { id: "t8", at: iso(60), type: "expense", amount: 5000, category: "مسحوبات شريك", description: "دفعها المالك من جيبه", doc: "PV-9730", by: "احمد ناصر", counted: false },
];
function shiftRpc(db) {
  return {
    get_open_shift: (b) => (db.me === NOUR ? { id: SH, branch_id: B2, cashier_id: NOUR, opened_at: iso(320), opening_cash: 0, opening_status: "accepted", opening_diff_state: "none" } : null),
    branch_open_shift: { id: SH, cashier_id: NOUR, cashier_name: "د/نور ناصر", opened_at: iso(320), expected: -380, opening_cash: 0, mine: false },
    shift_cash_sales: -380, shift_payment_breakdown: [], shift_handovers: [], shift_expected_cash: -380, shift_count_view: { blind: false },
    shift_cash_ledger: () => ({ blind: false, opening: 0, expected: -380, rows: db.rows }),
    shift_day_summary: { shift_id: SH, status: "open", branch_id: B2, branch: "معرض عبدالمنعم الغربى", cashier: "د/نور ناصر", opened_at: iso(320), until: iso(0),
      opening_cash: 0, expected_cash: -380, sales: { count: 0, total: 0 }, sales_cancelled: 0, returns: { count: 0, total: 0 },
      receipts: { count: 1, total: 90 }, payments: { count: 6, total: 470 }, money: [{ method: "cash", label: "الكاش (الدرج)", in: 90, out: 470 }],
      transfers_sent: { count: 1, total: 20000 }, transfers_received: { count: 0, total: 0 }, stock_sent: { count: 0, pieces: 0 }, stock_received: { count: 0, pieces: 0 } },
    shift_pending_items: () => ({ since: iso(2000), pending: db.pending, answered: db.answered }),
    set_treasury_in_drawer: (b) => { const r = db.rows.find((x) => x.id === b.p_id); if (r) r.counted = b.p_in; return null; },
    set_drawer_intent: null,
    close_cashier_shift: (b) => ({ __error: b.p_closing_cash < 0 ? { message: "اكتب المبلغ الذي عددته في الدرج — لا يُقبل رقم سالب" } : undefined, id: SH, status: "closed", closing_cash: b.p_closing_cash, expected_cash: -380, variance: b.p_closing_cash + 380 }),
    expected_opening_cash: -380,
    open_cashier_shift_secure: (b) => ({ id: "new", branch_id: B2, opening_cash: b.p_reported_cash, opening_diff_state: "open" }),
  };
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

  // ── A. نور closes her own shift
  {
    const db = makeDb(); db.me = NOUR; db.rows = JSON.parse(JSON.stringify(rowsNour));
    db.pending = [{ kind: "money_out", at: iso(30), amount: 3000, other: "معرض سكة تلة", by: "د/نور ناصر" }];
    db.answered = [];
    db.cashier_shifts = [{ id: SH, tenant_id: T, branch_id: B2, cashier_id: NOUR, opened_at: iso(320), status: "open", opening_cash: 0 }];
    db.rpc = shiftRpc(db);
    const { ctx, page } = await open(browser, db, NOUR);
    await page.goto(`${BASE}/branch/${B2}/shifts/close`); await settle(page);
    const box = page.getByTestId("close-counted");
    check("A1. خانة العدّ فاضية — مش مكتوب فيها المتوقع", (await box.inputValue().catch(() => "x")) === "");
    check("A2. مفيش «تحصيل الوردية حسب وسيلة الدفع»", !(await vis(page.getByText("تحصيل الوردية حسب وسيلة الدفع"))));
    check("A3. ملخص الوردية مفتوح (مش مقفول)", await vis(page.getByTestId("shift-day-summary")));
    const led = await page.getByTestId("shift-cash-ledger").innerText().catch(() => "");
    check("A4. جدول حركة الدرج فيه كل السندات بالترتيب", ["PV-9720", "PV-9724", "PV-9725", "RV-9718"].every((d) => led.includes(d)), led.slice(0, 200));
    check("A5. السند اللي المالك دفعه من جيبه «خارج الدرج» ومش محسوب", (await page.getByTestId("ledger-row-outside").count()) === 1 && led.includes("خارج الدرج"));
    check("A6. المتوقع −380 وتحذير السالب", (await page.getByTestId("ledger-expected").innerText().catch(() => "")).includes("380") && await vis(page.getByTestId("ledger-negative")));
    check("A7. الكاشير مش شايف زرار «ليست من الدرج»", (await page.getByTestId("ledger-toggle").count()) === 0);
    check("A8. التحويل المنتظر ظاهر لوحده «خارج حساب الوردية»", (await page.getByTestId("shift-waiting").innerText().catch(() => "")).includes("3,000"));
    check("A9. زرار القفل مقفول لحد ما يكتب", await page.getByTestId("close-submit").isDisabled());
    await page.screenshot({ path: `${OUT}/shift2-close-top.png`, fullPage: true });
    if (process.env.DBG) console.log("DBG", JSON.stringify(await page.evaluate(() => { const t = document.querySelector('[data-testid="shift-cash-ledger"] table'); const w = t.parentElement; const cells=[...t.querySelectorAll("tbody tr, tfoot tr")].map((r)=>[...r.children].map((c)=>[c.colSpan,c.offsetWidth,c.scrollWidth,(c.textContent||"").slice(0,25)])); return { cells, ths: [...t.querySelectorAll("thead th")].map((h) => [h.textContent, h.offsetWidth, getComputedStyle(h).display]), sw: w.scrollWidth, cw: w.clientWidth, tw: t.offsetWidth, cls: t.className }; })));
    await box.fill("-5"); await page.waitForTimeout(300);
    check("A10. رقم سالب مرفوض على الشاشة", (await page.getByTestId("close-count-hint").innerText().catch(() => "")).includes("سالب") && await page.getByTestId("close-submit").isDisabled());
    await box.fill("0"); await page.waitForTimeout(300);
    check("A11. بعد الكتابة يظهر الفرق (زيادة 380)", (await page.getByTestId("close-variance").innerText().catch(() => "")).includes("380"));
    await page.getByTestId("close-submit").click(); await page.waitForTimeout(1500);
    const cl = db.calls.find((c) => c.rpc === "close_cashier_shift");
    check("A12. اتقفلت بالرقم اللي كتبه", !!cl && cl.body.p_closing_cash === 0, JSON.stringify(cl?.body));
    check("A13. لا أخطاء", !db.calls.some((c) => c.pageerror), db.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));
    await ctx.close();
  }

  // ── B. the owner closes نور's shift: he can move a row in / out of the drawer
  {
    const db = makeDb(); db.me = OWNER; db.rows = JSON.parse(JSON.stringify(rowsNour)); db.pending = []; db.answered = [];
    db.cashier_shifts = [{ id: SH, tenant_id: T, branch_id: B2, cashier_id: NOUR, opened_at: iso(320), status: "open", opening_cash: 0 }];
    db.rpc = shiftRpc(db);
    const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/branch/${B2}/shifts/close?shift=${SH}`); await settle(page);
    const btn = page.getByTestId("ledger-toggle").filter({ hasText: "ليست من الدرج" });
    check("B1. المالك شايف «ليست من الدرج» على كل حركة", (await btn.count()) >= 7, String(await btn.count()));
    await page.screenshot({ path: `${OUT}/shift2-owner-ledger.png`, fullPage: true });
    await btn.nth(5).click(); await page.waitForTimeout(1200);
    const call = db.calls.find((c) => c.rpc === "set_treasury_in_drawer");
    check("B2. الضغط يبعت set_treasury_in_drawer(false) للحركة", !!call && call.body.p_in === false, JSON.stringify(call?.body));
    check("B3. الصف اتعلّم «خارج الدرج» بعد التحديث", (await page.getByTestId("ledger-row-outside").count()) === 2);
    check("B4. لا أخطاء", !db.calls.some((c) => c.pageerror), db.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));
    await ctx.close();
  }

  // ── C. نور opens her next shift: empty count, answers to her transfers, warning on −380
  {
    const db = makeDb(); db.me = "nobody-open"; db.rows = []; db.pending = [];
    db.answered = [
      { kind: "money_out", at: iso(1500), amount: 5000, other: "مكتب ومخزن شلبى", result: "rejected", who: "احمد ناصر", note: "الحساب غير صحيح" },
      { kind: "money_out", at: iso(1400), amount: 20000, other: "معرض سكة تلة", result: "accepted", who: "ا/محمد طه" },
    ];
    db.rpc = shiftRpc(db);
    db.rpc.branch_open_shift = null; db.rpc.get_open_shift = null;
    const { ctx, page } = await open(browser, db, NOUR);
    await page.goto(`${BASE}/branch/${B2}/shifts/open`); await settle(page);
    check("C1. خانة العدّ فاضية", (await page.getByTestId("shift-counted").inputValue().catch(() => "x")) === "");
    const ans = await page.getByTestId("shift-answered").innerText().catch(() => "");
    check("C2. يشوف مين رفض ومين وافق", ans.includes("رُفض (احمد ناصر)") && ans.includes("الحساب غير صحيح") && ans.includes("تمت الموافقة (ا/محمد طه)"), ans);
    check("C3. تحذير المتوقع بالسالب", await vis(page.getByTestId("shift-negative-expected")));
    await page.getByTestId("shift-counted").fill("-5"); await page.waitForTimeout(300);
    check("C4. سالب مرفوض", (await page.getByTestId("shell-problem").innerText().catch(() => "")).includes("أقل من صفر"));
    await page.getByTestId("shift-counted").fill("4890"); await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/shift2-open.png`, fullPage: true });
    check("C5. لا أخطاء", !db.calls.some((c) => c.pageerror), db.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));
    await ctx.close();
  }

  // ── D. the owner writes a cash payment voucher in عبدالمنعم while نور's shift is open → «من الدرج؟»
  {
    const db = makeDb(); db.me = OWNER; db.rows = []; db.pending = []; db.answered = [];
    db.rpc = shiftRpc(db);
    const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/branch/${B2}/treasury`); await settle(page);
    const b = page.getByRole("button", { name: /سند صرف/ }).first();
    if (await vis(b)) { await b.click(); await page.waitForTimeout(1500); }
    const dc = page.getByTestId("drawer-choice");
    check("D1. سؤال «هل يُصرف من درج الوردية؟» ظاهر للمالك", await vis(dc));
    if (await vis(dc)) {
      await dc.scrollIntoViewIfNeeded().catch(() => {});
      await page.screenshot({ path: `${OUT}/shift2-drawer-choice.png` });
      await page.getByTestId("drawer-in").check(); await page.waitForTimeout(500);
      const calls = db.calls.filter((c) => c.rpc === "set_drawer_intent").map((c) => c.body.p_in_drawer);
      check("D2. يفضّي الاختيار عند الفتح ثم يبعت «من الدرج»", calls[0] === null && calls[calls.length - 1] === true, JSON.stringify(calls));
    }
    check("D3. لا أخطاء", !db.calls.some((c) => c.pageerror), db.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));
    await ctx.close();
  }

  await browser.close();
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
})();

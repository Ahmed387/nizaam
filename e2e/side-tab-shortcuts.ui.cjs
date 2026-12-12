// «قارن مع جرد فرع آخر» (0365) — screens with real numbers of 9–10/12; EXAMPLE=1 also presses the button (owner / manager).
// Nothing is saved: the database is faked in the browser. Run after a build + preview: node e2e/count-compare.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const MANAGER = "598491e8-589f-4ad1-88a6-62d6e9114bde";
const SH = "f2b47364-4837-4e1b-84b0-e39f78940d59", SK = "1329f6cc-a4a5-418c-9e91-cccd651b3142", AB = "7a9f9e1b-d6ae-47c0-9965-bf23d0d31213";
const S_SH = "5e550000-0000-4000-8000-000000000001", S_SK = "5e550000-0000-4000-8000-000000000002", S_AB = "5e550000-0000-4000-8000-000000000003";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const EXAMPLE = process.env.EXAMPLE === "1";
// [code, name, shalaby system, shalaby actual (null = not in its count), sekka system, sekka actual]
const REAL = [
  ["1105", "شاشة سينكس 32 بوصة هاى كاست Syinx", 8, 1, 5, 5], ["1700", "شاشة ارماديلو 55 بوصة 4K سمارت اندرويد", 8, 6, 2, 2],
  ["1767", "مروحة ميديا 18 بوصة بالريموت", 14, 14, 13, 11], ["183", "غسالة فريش الشبح 10Kg هاف", 0, 15, 0, 2],
  ["1923", "مروحة ميديا 18 استاند بدون ريموت", 2, 2, 9, 11], ["195", "ثلاجة ايديال 11 قدم سوبر جامبو", 1, 1, 0, 2],
  ["1999", "شاشة ارماديللو 32 عادية ARM32-RA310F-N", 0, 0, 27, 1], ["550", "حامل تكييف", 7, 7, 2, 1],
  ["63", "ثلاجة كريازى 12 قدم K330", 7, 7, 0, 3], ["735", "بوتاجاز ريال تك بلس غرف 60*90سم مروحة", 2, 1, 3, 3],
  ["878", "غسالة عادية اكسبريس", 1, 1, 0, 1], ["765", "شاشة ارماديلو 32 بوصة عادية ARMADILLO", 8, 4, null, null],
  ["840", "بوتاجاز ماستر شيف 5 شعله 60*80 كوش", 0, 1, null, null], ["1545", "حامل شاشة 43", null, null, 6, 3],
  ["446", "سخان اوليمبك غاز طبيعي 6 لتر بالشاحن", null, null, 14, 1], ["1883", "حامل شاشة 32 ثابت", null, null, 0, 6],
];
if (EXAMPLE) { REAL[0] = ["1105", "شاشة سينكس 32 بوصة هاى كاست Syinx", 6, 8, 8, 6]; REAL.push(["851", "بوتاجاز ماستر شيف 5 شعله 60*90 كوش", 1, 2, 2, 0]); }
const lines = [];
for (const [code, name, ss, sa, ks, ka] of REAL) {
  if (ss !== null) lines.push({ branch_id: SH, branch_name: "مكتب ومخزن شلبى", made_at: "2026-12-10T14:31:00Z", code, name, unit: "قطعة", system: ss, actual: sa, not_counted: false });
  if (ks !== null) lines.push({ branch_id: SK, branch_name: "معرض سكة تلة", made_at: "2026-12-09T15:38:00Z", code, name, unit: "قطعة", system: ks, actual: ka, not_counted: false });
}
lines.push({ branch_id: SH, branch_name: "مكتب ومخزن شلبى", made_at: "2026-12-10T14:31:00Z", code: "1613", name: "غسالة فريش 8 ك الشبح اليجانت", unit: "قطعة", system: 15, actual: 0, not_counted: true });
// BIG=1 (owner 2026-12-10 video «شلبى مش موجود»): ≈ 2,814 lines like the real three counts, شلبى's LAST — the fake server
// answers 1,000 rows per call like the real one, so the page must read every page or شلبى disappears.
// REALFILE=<json of count_compare_lines> runs the same page on the real lines and prints its counts.
const BIG = process.env.BIG === "1" || !!process.env.REALFILE;
const BIG_EXPECT = { transfer: 10, shortage: 10, surplus: 5, matched: 939 - 25 }; // codes 26–939 (سكة has 939)
if (BIG) {
  lines.length = 0;
  if (process.env.REALFILE) lines.push(...JSON.parse(require("fs").readFileSync(process.env.REALFILE, "utf8")));
  else {
    const mk = (b, name, at, code, sys, act) => ({ branch_id: b, branch_name: name, made_at: at, session_id: b, product_id: `${b}-${code}`, code, name: `صنف ${code}`, unit: "قطعة", system: sys, actual: act, not_counted: false });
    for (const [b, name, at, n] of [[SK, "معرض سكة تلة", "2026-12-09T15:38:00Z", 939], [AB, "معرض عبدالمنعم الغربى", "2026-12-10T12:18:00Z", 938], [SH, "مكتب ومخزن شلبى", "2026-12-10T14:31:00Z", 937]]) {
      for (let c = 1; c <= n; c++) {
        let sys = 5, act = 5;
        if (c <= 10) { if (b === SH) act = 4; if (b === SK) act = 6; }      // 1–10: one piece short in شلبى, over in سكة → transfer
        else if (c <= 20) { if (b === SK) act = 3; }                          // 11–20: سكة short 2 → shortage
        else if (c <= 25) { if (b === AB) act = 8; }                          // 21–25: عبدالمنعم over 3 → surplus
        lines.push(mk(b, name, at, String(c), sys, act));
      }
    }
  }
}
const STORIES = process.env.STORYFILE ? JSON.parse(require("fs").readFileSync(process.env.STORYFILE, "utf8")) : {};
const COSTS = process.env.COSTFILE ? JSON.parse(require("fs").readFileSync(process.env.COSTFILE, "utf8")) : {};
const items = lines.filter((l) => l.branch_id === SH).map((l, i) => ({ id: `it-${i}`, session_id: S_SH, product_name: l.name, product_code: l.code, unit: "قطعة",
  system_quantity: l.system, actual_quantity: l.actual, difference: l.actual - l.system, reason: null, not_counted: l.not_counted }));
function makeDb(me) {
  return {
    calls: [],
    products: (() => {
      // every product of the counts with its code and branch; cost from COSTFILE, plus the real other-branch costs of 1788
      const extra = { "1788": { [SK]: 21100, [SH]: 20500 } };
      const seen = new Map();
      for (const l of lines) if (l.product_id && !seen.has(l.product_id)) seen.set(l.product_id, { id: l.product_id, sku: l.code, branch_id: l.branch_id, tenant_id: T,
        avg_cost: COSTS[l.product_id] ?? extra[l.code]?.[l.branch_id] ?? 0, cost_price: COSTS[l.product_id] ?? extra[l.code]?.[l.branch_id] ?? 0 });
      return [...seen.values()];
    })(),
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an", tenant_id: T, is_active: true }, { id: MANAGER, name: "د/نور ناصر", username: "nour", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }, { user_id: MANAGER, role: "admin", tenant_id: T }],
    branch_users: [SH, SK, AB].map((b) => ({ user_id: MANAGER, branch_id: b, tenant_id: T, access_level: "full_access" })),
    branches: [{ id: SH, name: "مكتب ومخزن شلبى", code: "FR-005", tenant_id: T, is_active: true, is_system: false, platform_paused: false },
      { id: SK, name: "معرض سكة تلة", code: "FR-003", tenant_id: T, is_active: true, is_system: false, platform_paused: false },
      { id: AB, name: "معرض عبدالمنعم الغربى مجمع المحاكم", code: "FR-004", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], settings: [],
    inventory_sessions: [{ id: S_SH, branch_id: SH, tenant_id: T, status: "reviewing", created_at: "2026-12-10T14:31:00Z", created_by: OWNER, notes: null }],
    inventory_session_items: items, inventory_item_doc_links: [],
    rpc: {
      count_compare_candidates: () => [
        { branch_id: SK, branch_name: "معرض سكة تلة", session_id: S_SK, status: "reviewing", made_at: "2026-12-09T15:38:00Z", counted: 143, total: 939, selectable: true, reason: null },
        { branch_id: AB, branch_name: "معرض عبدالمنعم الغربى", session_id: S_AB, status: "counting", made_at: "2026-12-10T12:18:00Z", counted: 938, total: 938, selectable: true, reason: "ما زال قيد العدّ — قد تتغير الأرقام" },
      ],
      count_compare_lines: () => lines,
      product_document_movements: (b) => {
        const st = Object.values(STORIES).find((x) => x.pid === b.p_product);
        return (st?.docs ?? []).map((x, i) => ({ line_no: i, line_date: x.d, kind: x.k, doc_number: x.no, contact_name: x.c, qty_in: x.i, qty_out: x.o, balance: x.b, unit_price: x.u }));
      },
      count_compare_act: (b) => (me === OWNER ? { status: "done", id: "a1" } : { status: "pending", id: "a2" }),
      count_compare_moves: (b) => b.p_code === "1999" ? [
        { branch_id: SK, branch_name: "معرض سكة تلة", last_count_at: "2026-12-02", day: "2026-12-03", kind: "sale", doc: "IN48394", qty: -1 },
        { branch_id: SK, branch_name: "معرض سكة تلة", last_count_at: "2026-12-02", day: "2026-12-06", kind: "sale", doc: "IN48426", qty: -1 },
        { branch_id: SK, branch_name: "معرض سكة تلة", last_count_at: "2026-12-02", day: "2026-12-07", kind: "sale", doc: "IN48422", qty: -1 },
        { branch_id: SH, branch_name: "مكتب ومخزن شلبى", last_count_at: "2026-12-02", day: "2026-12-05", kind: "sale", doc: "IN48405", qty: -2 },
      ] : [{ branch_id: SH, branch_name: "مكتب ومخزن شلبى", last_count_at: "2026-12-02", day: null, kind: null, doc: null, qty: 0 },
           { branch_id: SK, branch_name: "معرض سكة تلة", last_count_at: "2026-12-02", day: null, kind: null, doc: null, qty: 0 }],
    },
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
      if (db.rpc[name]) {
        let out = db.rpc[name](body);
        if (out && out.__missing) return json({ code: "PGRST202", message: "Could not find the function public." + name + " in the schema cache" }, 404);
        if (Array.isArray(out)) { // like PostgREST: offset / limit, and never more than 1,000 rows in one answer
          const off = Number(url.searchParams.get("offset") ?? 0), lim = Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000);
          db.calls.push({ rpcPage: name, off, lim });
          out = out.slice(off, off + lim);
        }
        return json(out);
      }
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") return json([]);
      db.calls.push({ table, get: decodeURIComponent(url.search) });
      let rows = filt(db[table] ?? [], url);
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1500); };
const shot = (page, name, loc) => (loc ? loc.screenshot({ path: `${OUT}/${name}.png` }) : page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })).catch((e) => console.log("shot", name, String(e).slice(0, 120)));
// «اختصاراتي» in the side tab (0377, owner 2026-12-12 «اختيار + … لكل المستخدمين»): every user adds the page he stands on.
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const vis = (l) => l.first().isVisible().catch(() => false);
  const HOME = `/branch/${SH}/inventory-count`;

  // A) a user who is not the owner, and a server that does not have 0377 yet: the device keeps the list
  {
    const db = makeDb(MANAGER);
    db.rpc.my_shortcuts = () => ({ __missing: true });
    db.rpc.count_provisional_list = () => [];
    const { page } = await open(browser, db, MANAGER);
    await page.setViewportSize({ width: 1440, height: 900 });
    const calls = (n) => db.calls.filter((c) => c.rpc === n);
    await page.goto(`${BASE}${HOME}`); await settle(page);
    const handle = page.getByTestId("side-tab-handle");
    check("1. اللسان ظاهر لمستخدم غير المالك، بلا عدد", await vis(handle) && (await page.getByTestId("side-tab-count").count()) === 0);
    const box = await handle.boundingBox();
    check("2. اللسان على الحرف الأيسر ولا يغطي محتوى الصفحة (عرضه ≤ 27 = هامش الصفحة)", !!box && box.x <= 1 && box.width <= 27, JSON.stringify(box));
    await handle.click(); await page.waitForTimeout(400);
    const addBtn = page.getByTestId("shortcut-add");
    check("3. اللوحة: «صفحاتي المفضلة» فارغة وزر «+» يسمّي الصفحة الحالية", await vis(page.getByTestId("shortcuts-empty")) && (await addBtn.innerText()).includes("أضف الصفحة الحالية «جرد الفرع»"), await addBtn.innerText().catch(() => ""));
    check("4. لا قسم «تنتظر قرارك» لغير المالك", (await page.getByTestId("side-tab-waiting").count()) === 0);
    await shot(page, "sc-1-empty");
    await addBtn.click(); await page.waitForTimeout(500);
    const rowTxt = (await page.getByTestId("side-tab-shortcuts").innerText()).replace(/\s+/g, " ");
    check("5. «+» أضاف الصفحة باسمها واسم الفرع، والزر أصبح «هذه الصفحة في المفضلة»", rowTxt.includes("جرد الفرع") && rowTxt.includes("مكتب ومخزن شلبى") && rowTxt.includes("هذه الصفحة في المفضلة") && rowTxt.includes("1 من 8"), rowTxt.slice(0, 200));
    check("6. الخادم بلا 0377: لم يُرسل أي حفظ إليه (الحفظ على الجهاز)", calls("my_shortcut_add").length === 0);
    await shot(page, "sc-2-added");
    await page.mouse.click(900, 700); await page.waitForTimeout(300);
    check("7. الضغط خارج اللوحة يغلقها", !(await vis(page.getByTestId("side-tab-panel"))));
    // another page, after a reload: the shortcut is still there and opens its page
    await page.goto(`${BASE}/branch/${SH}/inbox`); await settle(page);
    await page.getByTestId("side-tab-handle").click(); await page.waitForTimeout(400);
    const open1 = page.locator("[data-testid^=shortcut-open-]");
    check("8. بعد إعادة التحميل وفي صفحة أخرى: الاختصار موجود وزر «+» يعرض الصفحة الجديدة", (await open1.count()) === 1 && (await page.getByTestId("shortcut-add").innerText()).includes("أضف الصفحة الحالية"), await page.getByTestId("shortcut-add").innerText().catch(() => ""));
    await open1.first().click(); await settle(page);
    check("9. الضغط على الاختصار يفتح صفحته ويغلق اللوحة", page.url().endsWith(HOME) && !(await vis(page.getByTestId("side-tab-panel"))), page.url());
    await page.getByTestId("side-tab-handle").click(); await page.waitForTimeout(300);
    await page.locator("[data-testid^=shortcut-remove-]").first().click(); await page.waitForTimeout(400);
    check("10. ✕ يحذف الاختصار", await vis(page.getByTestId("shortcuts-empty")));
    await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    check("11. Esc يغلق اللوحة", !(await vis(page.getByTestId("side-tab-panel"))));
    check("12ب. اسم اللسان «صفحاتي المفضلة» — لا يشتبه بزر «اختصارات» لوحة المفاتيح", (await page.getByTestId("side-tab-handle").getAttribute("title")) === "صفحاتي المفضلة" && (await page.getByRole("button", { name: /اختصارات/ }).count()) === 0);
    check("12. لا أخطاء في الصفحة", !db.calls.some((c) => c.pageerror), JSON.stringify(db.calls.filter((c) => c.pageerror)));
    await page.close();
  }

  // B) the owner, with 0377 on the server: the account keeps the list; a waiting settlement sits above it
  {
    const db = makeDb(OWNER);
    db.sc = [];
    const list = () => db.sc.map((s) => ({ ...s }));
    db.rpc.my_shortcuts = () => list();
    db.rpc.my_shortcut_add = (b) => { if (!db.sc.some((s) => s.path === b.p_path)) db.sc.push({ id: `srv-${db.sc.length + 1}`, label: b.p_label, hint: b.p_hint, path: b.p_path }); return list(); };
    db.rpc.my_shortcut_remove = (b) => { db.sc = db.sc.filter((s) => s.id !== b.p_id); return list(); };
    db.rpc.count_provisional_list = () => [{ id: S_SH, branch_id: SH, branch: "مكتب ومخزن شلبى", provisional_at: new Date(Date.now() - 3 * 3600e3).toISOString(), approved_at: "2026-12-12T10:00:00Z", items: 6, shortage: 82519.9, surplus: 88800, sold_after: 0 }];
    const { page } = await open(browser, db, OWNER);
    await page.setViewportSize({ width: 1440, height: 900 });
    const calls = (n) => db.calls.filter((c) => c.rpc === n);
    await page.goto(`${BASE}/admin/inbox?cat=count_provisional`); await settle(page);
    await page.getByTestId("side-tab-handle").click(); await page.waitForTimeout(400);
    check("13. المالك: قسم «تنتظر قرارك» فوق و«صفحاتي المفضلة» تحته", await vis(page.getByTestId("side-tab-waiting")) && await vis(page.getByTestId("side-tab-shortcuts")) && (await page.getByTestId("side-tab-count").innerText()) === "1");
    await page.getByTestId("shortcut-add").click(); await page.waitForTimeout(500);
    const sent = calls("my_shortcut_add")[0]?.body ?? {};
    check("14. «+» حفظ على الحساب: العنوان بتبويبه واسم الصفحة", sent.p_path === "/admin/inbox?cat=count_provisional" && String(sent.p_label).startsWith("صندوق الوارد"), JSON.stringify(sent));
    await shot(page, "sc-3-owner-both");
    // the limit
    for (let i = db.sc.length; i < 8; i++) db.sc.push({ id: `srv-x${i}`, label: `صفحة ${i}`, hint: "A & N", path: `/admin/p${i}` });
    await page.goto(`${BASE}${HOME}`); await settle(page);
    await page.getByTestId("side-tab-handle").click(); await page.waitForTimeout(400);
    const maxTxt = await page.getByTestId("shortcut-add").innerText();
    check("15. عند 8 صفحات: الزر يقول الحد الأقصى ولا يضيف", maxTxt.includes("الحد الأقصى 8") && (await page.getByTestId("shortcut-add").isDisabled()) && (await page.locator("[data-testid^=shortcut-open-]").count()) === 8, maxTxt);
    await page.getByTestId("shortcut-remove-srv-1").click(); await page.waitForTimeout(500);
    check("16. الحذف يذهب إلى الحساب", calls("my_shortcut_remove").length === 1 && calls("my_shortcut_remove")[0].body.p_id === "srv-1" && (await page.locator("[data-testid^=shortcut-open-]").count()) === 7);
    check("17. لا أخطاء في الصفحة", !db.calls.some((c) => c.pageerror), JSON.stringify(db.calls.filter((c) => c.pageerror)));
    await page.close();
  }

  // C) a phone: the panel fits the screen
  {
    const db = makeDb(MANAGER);
    db.rpc.my_shortcuts = () => [{ id: "srv-1", label: "الخزينة — التحويلات", hint: "مكتب ومخزن شلبى", path: `/branch/${SH}/treasury?tab=transfers` }];
    db.rpc.count_provisional_list = () => [];
    const { page } = await open(browser, db, MANAGER);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`${BASE}${HOME}`); await settle(page);
    await page.getByTestId("side-tab-handle").click(); await page.waitForTimeout(400);
    const pb = await page.getByTestId("side-tab-panel").boundingBox();
    const hb = await page.getByTestId("side-tab-handle").boundingBox();
    check("18. الهاتف: اللوحة واللسان داخل الشاشة", !!pb && !!hb && pb.x >= 0 && hb.x + hb.width <= 390, JSON.stringify({ pb, hb }));
    await shot(page, "sc-4-phone");
    await page.close();
  }

  console.log(results.join("\n"));
  console.log(results.some((r) => r.startsWith("❌")) ? "SOME FAILED" : "ALL PASS");
  await browser.close();
})();

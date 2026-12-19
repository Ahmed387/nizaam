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
for (const l of lines) l.session_id = l.branch_id === SH ? S_SH : l.branch_id === SK ? S_SK : S_AB;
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
    equity_partners: [{ id: "par-1", name: "م/محمد ناصر", is_active: true, archived_at: null, tenant_id: T }],
    employees: [{ id: "emp-sk-1", name: "أمين مخزن سكة", branch_id: SK, is_active: true, tenant_id: T }], role_permissions: [], user_permissions: [], permission_templates: [], settings: [],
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
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const tag = BIG ? (process.env.REALFILE ? "cc-real" : "cc-big") : EXAMPLE ? "cc-ex" : "cc";
  for (const me of EXAMPLE ? [OWNER, MANAGER] : [OWNER]) {
    const db = makeDb(me);
    const { page } = await open(browser, db, me);
    await page.setViewportSize({ width: 1440, height: 900 });
    const who = me === OWNER ? "owner" : "manager";
    if (!EXAMPLE && !BIG) {
      await page.goto(`${BASE}/branch/${SH}/inventory-count/${S_SH}/review`); await settle(page);
      await shot(page, `${tag}-1-review`);
      await page.getByTestId("count-compare-btn").click(); await settle(page);
      await page.getByTestId(`cc-branch-${SK}`).click(); await page.waitForTimeout(300);
      await shot(page, `${tag}-2-pick`, page.getByRole("dialog"));
    }
    if (!BIG) { await page.goto(`${BASE}/branch/${SH}/inventory-count/${S_SH}/compare?with=${SK}`); await settle(page); }
    if (BIG) {
      await page.goto(`${BASE}/branch/${SH}/inventory-count/${S_SH}/compare?with=${SK},${AB}`); await settle(page);
      const heads = (await page.locator("[data-testid=cc-table] thead th").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
      const pages = db.calls.filter((c) => c.rpcPage === "count_compare_lines");
      const tabCount = async (k) => Number(((await page.getByTestId(`cc-tab-${k}`).innerText()).match(/\((\d+)\)/) ?? [])[1]);
      const got = { transfer: await tabCount("transfer"), shortage: await tabCount("shortage"), surplus: await tabCount("surplus") };
      check("التلات فروع ظاهرين (شلبى كمان)", ["شلبى", "سكة تلة", "عبدالمنعم"].every((n) => heads.some((h) => h.includes(n))), heads.join(" | "));
      check("الصفحة قرأت كل الدفعات (1,000 ورا 1,000)", pages.length >= 3 && pages.every((p) => p.lim <= 1000), JSON.stringify(pages));
      if (process.env.REALFILE) console.log("REAL COUNTS", JSON.stringify(got));
      else check("أعداد القوايم صح: نقل 10 / عجز 10 / زيادة 5", got.transfer === 10 && got.shortage === 10 && got.surplus === 5, JSON.stringify(got));
      check("المطابق مخفي في الأول", (await page.getByTestId("cc-tab-matched").count()) === 0 && (await page.getByTestId("cc-hidden-note").isVisible()));
      if (!process.env.REALFILE) {
        const r1 = page.locator("[data-testid=cc-table] tbody tr").first();
        check("خانة «مطابق» فاضية لحد «إظهار الكل»", !(await r1.innerText()).includes("مطابق") && (await r1.locator("[data-testid=cc-cell-hidden]").count()) >= 1, await r1.innerText());
      }
      await shot(page, `${tag}-big-1-problems`);
      await page.getByTestId("cc-show-all").click(); await page.waitForTimeout(400);
      const matched = await tabCount("matched");
      if (process.env.REALFILE) console.log("REAL MATCHED", matched);
      else check(`«إظهار الكل»: قايمة مطابق (${BIG_EXPECT.matched})`, matched === BIG_EXPECT.matched, String(matched));
      if (!process.env.REALFILE) check("«إظهار الكل»: خانة «مطابق» بتظهر في الصف", (await page.locator("[data-testid=cc-table] tbody tr").first().innerText()).includes("مطابق"));
      await page.getByTestId("cc-tab-matched").click(); await page.waitForTimeout(300);
      await shot(page, `${tag}-big-2-matched`);
      await page.getByTestId("cc-show-all").click(); await page.waitForTimeout(300);
      if (process.env.BULK) {
        await page.getByTestId("cc-bulk-btn").click(); await page.waitForTimeout(1500);
        const dlg = page.getByTestId("cc-bulk");
        await shot(page, `${tag}-bulk-1`, page.getByRole("dialog"));
        await page.getByTestId(`cc-bulk-open-${SK}`).click(); await page.waitForTimeout(400);
        await shot(page, `${tag}-bulk-2-sekka`, page.getByRole("dialog"));
        if (process.env.STORYFILE) {
          const dialog = page.getByRole("dialog");
          const showStory = async (code, name) => {
            await page.getByTestId(`cc-story-open-${code}`).first().click(); await page.waitForTimeout(700);
            await page.getByTestId("cc-story").scrollIntoViewIfNeeded();
            await shot(page, name, dialog);
            console.log("STORY", code, (await page.getByTestId("cc-story-line").innerText()).replace(/\s+/g, " "), "|", await page.getByTestId("cc-story-hint").innerText().catch(() => ""));
          };
          await showStory("1999", `${tag}-story-1999`);
          await page.getByTestId("cc-story-open-1999").first().click();
          await showStory("183", `${tag}-story-183`);
          await page.getByTestId("cc-story-open-183").first().click();
          await page.getByTestId(`cc-bulk-open-${SK}`).click();
          await page.getByTestId(`cc-bulk-open-${AB}`).click(); await page.waitForTimeout(400);
          await showStory("1788", `${tag}-story-1788`);
          await page.getByTestId("cc-story-open-1788").first().click();
          await page.getByTestId(`cc-bulk-open-${AB}`).click();
        } else await page.getByTestId(`cc-bulk-open-${SK}`).click();
        await page.getByTestId("cc-bulk-reason").fill("جرد ديسمبر — بعد مراجعة المديرين");
        await page.getByTestId("cc-bulk-mode").scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
        await shot(page, `${tag}-bulk-3-approve`, page.getByRole("dialog"));
        // 0376: the owner also has «تسوية مؤقتة» — it asks first, then settles each chosen branch provisionally
        check("التسوية الجماعية: زر «تسوية مؤقتة» وشرحه للمالك", (await page.getByTestId("cc-bulk-provisional").isVisible()) && (await page.getByTestId("cc-bulk-provisional-note").isVisible()));
        await page.getByTestId("cc-bulk-provisional").click(); await page.waitForTimeout(500);
        const pask = (await page.getByTestId("confirm-dialog").innerText().catch(() => "")).replace(/\s+/g, " ");
        check("«تسوية مؤقتة» تسأل أولًا وتقول عدد الفروع والصافي", pask.includes("تسوية مؤقتة") && pask.includes("فرع") && !db.calls.some((c) => c.rpc === "count_settle_provisional"), pask.slice(0, 200));
        await shot(page, `${tag}-bulk-4-provisional-ask`);
        await page.getByTestId("confirm-dialog").getByRole("button", { name: "رجوع" }).click(); await page.waitForTimeout(300);
        console.log("BULK TEXT", (await dlg.innerText()).replace(/\s+/g, " ").slice(0, 900));
        // 0379 «الفرق على مين؟» per branch (owner): prior years for عبدالمنعم, an employee for سكة (advance 1,000 / month)
        check("«الفرق على مين؟» قسم لكل فرع مختار", await page.getByTestId("cc-bearer").isVisible() && await page.getByTestId(`cc-bearer-${SK}`).isVisible() && await page.getByTestId(`cc-bearer-${AB}`).isVisible());
        // 0415: a branch with a surplus only may give it to an employee (a bonus) / a partner (his profit) — no way of deducting
        check("فرع فيه زيادة بس: «يتحمله موظف» و«يتحمله شريك» موجودين", await page.getByTestId(`cc-bearer-${AB}-opt-employee`).isVisible() && await page.getByTestId(`cc-bearer-${AB}-opt-partner`).isVisible());
        await page.getByTestId(`cc-bearer-${AB}-opt-employee`).click(); await page.waitForTimeout(300);
        check("زيادة على موظف: مكافأة مع المرتب ومن غير طريقة خصم", (await page.getByTestId(`cc-bearer-${AB}-surplus`).innerText()).includes("مكافأة")
          && (await page.getByTestId(`cc-bearer-${AB}-mode`).count()) === 0 && (await page.getByTestId(`cc-bearer-${AB}-monthly`).count()) === 0);
        await shot(page, `${tag}-bulk-5a-surplus-employee`, page.getByTestId(`cc-bearer-${AB}`));
        await page.getByTestId(`cc-bearer-${AB}-opt-partner`).click(); await page.waitForTimeout(300);
        check("زيادة على شريك: تُضاف إلى أرباحه", (await page.getByTestId(`cc-bearer-${AB}-partner-surplus`).innerText()).includes("تُضاف إلى أرباح")
          && (await page.getByTestId(`cc-bearer-${AB}-partner-mode`).count()) === 0);
        await page.getByTestId(`cc-bearer-${AB}-opt-prior`).click();
        await page.getByTestId(`cc-bearer-${SK}-opt-employee`).click(); await page.waitForTimeout(300);
        check("«يتحمله موظف» بلا موظف: رسالة والزر مقفول", (await page.getByTestId("cc-bulk").innerText()).includes("اختر الموظف الذي يتحمل العجز") && await page.getByTestId("cc-bulk-provisional").isDisabled());
        await page.getByTestId(`cc-bearer-${SK}-employee`).click(); await page.waitForTimeout(300);
        await page.getByRole("option", { name: "أمين مخزن سكة" }).click(); await page.waitForTimeout(200);
        await page.getByTestId(`cc-bearer-${SK}-monthly`).fill("1000"); await page.waitForTimeout(200);
        await page.getByTestId("cc-bearer").scrollIntoViewIfNeeded();
        await shot(page, `${tag}-bulk-5-bearer`, page.getByRole("dialog"));
        check("بعد اختيار الموظف والقسط: الزر يفتح", !(await page.getByTestId("cc-bulk-provisional").isDisabled()));
        // the server's p_moves is text[]: a plain string is refused («malformed array literal») — every line failed (2026-12-12)
        await page.getByTestId("cc-bulk-provisional").click(); await page.waitForTimeout(400);
        await page.getByTestId("confirm-dialog").getByRole("button", { name: /سوِّ الآن/ }).click(); await page.waitForTimeout(1500);
        const acts = db.calls.filter((c) => c.rpc === "count_compare_act");
        check("«تسوية مؤقتة» ترسل الملاحظات قائمة (p_moves مصفوفة) لكل صنف", acts.length > 0 && acts.every((c) => Array.isArray(c.body.p_moves)), JSON.stringify(acts[0]?.body?.p_moves));
        const sb = db.calls.filter((c) => c.rpc === "count_set_bearer").map((c) => c.body);
        const firstAct = db.calls.findIndex((c) => c.rpc === "count_compare_act"), firstBearer = db.calls.findIndex((c) => c.rpc === "count_set_bearer");
        check("الاختيار يُحفظ على جرد كل فرع قبل التسجيل: عبدالمنعم سنين فاتت، سكة موظف بقسط 1,000",
          sb.some((x) => x.p_bearer === "prior" && x.p_code === null) && sb.some((x) => x.p_bearer === "employee" && x.p_employee === "emp-sk-1" && x.p_mode === "advance" && x.p_monthly === 1000)
          && firstBearer >= 0 && firstBearer < firstAct, JSON.stringify(sb));
        check("ثم تسوية مؤقتة لكل فرع مختار", db.calls.filter((c) => c.rpc === "count_settle_provisional").length === 2, String(db.calls.filter((c) => c.rpc === "count_settle_provisional").length));
        await page.keyboard.press("Escape"); await page.waitForTimeout(300);
      }
      check("«إخفاء المطابق» يرجّع القايمة", (await page.getByTestId("cc-tab-matched").count()) === 0 && (await page.getByTestId("cc-tab-transfer").getAttribute("class")).includes("bg-primary"));
    } else if (EXAMPLE) {
      await shot(page, `${tag}-3-transfer`);
      // actions sit behind the row's ⋮ «إجراءات الصف» menu
      await page.locator("tr", { has: page.getByTestId("cc-arrow-1105") }).getByRole("button", { name: "إجراءات الصف" }).click(); await page.waitForTimeout(300);
      await page.getByRole("menuitem").filter({ hasText: "نقل 2" }).first().click(); await page.waitForTimeout(500);
      await page.getByTestId("cc-reason").fill("اتنقلوا يوم المعرض ومحدش عمل تحويل"); await page.waitForTimeout(200);
      await shot(page, `${tag}-5-${who}`, page.getByRole("dialog"));
      // the button really calls count_compare_act (0365) with the transfer FROM the short branch TO the over one
      await page.getByRole("dialog").getByRole("button", { name: me === OWNER ? "نفّذ النقل" : "أرسل لصاحب الشركة للموافقة" }).click();
      await page.waitForTimeout(1200);
      const call = db.calls.find((c) => c.rpc === "count_compare_act");
      check(`${who}: الزرار بيبعت count_compare_act`, !!call, JSON.stringify(call?.body ?? {}));
      check(`${who}: نقل 2 من سكة لشلبى بالسبب`, call?.body?.p_kind === "transfer" && call?.body?.p_from === SK && call?.body?.p_to === SH && call?.body?.p_qty === 2 && /المعرض/.test(call?.body?.p_reason ?? ""), JSON.stringify(call?.body ?? {}));
      check(`${who}: الحركات بتتبعت مع الطلب`, Array.isArray(call?.body?.p_moves) && call.body.p_moves.length === 2, JSON.stringify(call?.body?.p_moves));
      const body = await page.locator("body").innerText();
      check(`${who}: الرسالة بعد التنفيذ`, me === OWNER ? /تم النقل/.test(body) : /أُرسل إلى صاحب الشركة/.test(body));
      check(`${who}: المقارنة اتحملت تاني بعد التنفيذ`, db.calls.filter((c) => c.rpc === "count_compare_lines").length >= 2);
      check(`${who}: النافذة اتقفلت`, !(await page.getByRole("dialog").isVisible().catch(() => false)));
      await shot(page, `${tag}-6-${who}-after`);
      if (me === OWNER) {
        // 0379: one item settled alone carries its own «على مَن يقع الفرق؟» (owner) — employee, one-time penalty
        await page.getByTestId("cc-tab-shortage").click(); await page.waitForTimeout(400);
        await page.locator("tbody tr").filter({ has: page.getByRole("button", { name: "إجراءات الصف" }) }).first().getByRole("button", { name: "إجراءات الصف" }).click(); await page.waitForTimeout(300);
        await page.getByRole("menuitem").filter({ hasText: "تسوية" }).first().click(); await page.waitForTimeout(500);
        const dlg = page.getByRole("dialog");
        check("تسوية صنف لوحده: خانة «على مَن يقع الفرق؟» للمالك", await dlg.getByTestId("cc-item-bearer-opt-employee").isVisible());
        await dlg.getByTestId("cc-item-bearer-opt-employee").click(); await page.waitForTimeout(200);
        await page.getByTestId("cc-reason").fill("عجز بعد المراجعة"); await page.waitForTimeout(200);
        const n0 = db.calls.length;
        check("بلا موظف: رسالة «اختر الموظف» في أسفل النافذة", (await dlg.getByTestId("shell-problem").innerText()).includes("اختر الموظف الذي يتحمل العجز"));
        await dlg.getByRole("button", { name: "تأكيد التسوية" }).click(); await page.waitForTimeout(500);
        check("بلا موظف: الضغط لا يرسل شيئًا والنافذة تبقى", !db.calls.slice(n0).some((c) => c.rpc === "count_set_bearer" || c.rpc === "count_compare_act") && await dlg.isVisible());
        // 0407: a partner may bear the shortage
        await dlg.getByTestId("cc-item-bearer-opt-partner").click(); await page.waitForTimeout(200);
        check("شريك: رسالة «اختر الشريك»", (await dlg.getByTestId("shell-problem").innerText()).includes("اختر الشريك الذي يتحمل العجز"));
        await dlg.getByTestId("cc-item-bearer-partner").click(); await page.waitForTimeout(300);
        await page.getByRole("option", { name: "م/محمد ناصر" }).click(); await page.waitForTimeout(200);
        check("شريك: الطريقة سلفة من أرباحه والرسالة اختفت", (await dlg.getByTestId("cc-item-bearer-partner-box").innerText()).includes("سلفة من أرباحه")
          && (await dlg.getByTestId("shell-problem").count()) === 0);
        await shot(page, `${tag}-7a-item-partner`, dlg);
        await dlg.getByTestId("cc-item-bearer-opt-employee").click(); await page.waitForTimeout(200);
        await dlg.getByTestId("cc-item-bearer-employee").click(); await page.waitForTimeout(300);
        await page.getByRole("option", { name: "أمين مخزن سكة" }).click(); await page.waitForTimeout(200);
        await dlg.getByTestId("cc-item-bearer-mode").click(); await page.waitForTimeout(300);
        await page.getByRole("option", { name: "جزاء مرة واحدة" }).click(); await page.waitForTimeout(200);
        await shot(page, `${tag}-7-item-bearer`, dlg);
        const before = db.calls.length;
        await dlg.getByRole("button", { name: "تأكيد التسوية" }).click(); await page.waitForTimeout(1200);
        const after = db.calls.slice(before), sbi = after.findIndex((c) => c.rpc === "count_set_bearer"), ai = after.findIndex((c) => c.rpc === "count_compare_act");
        check("الصنف: يُحفظ على مَن يقع الفرق (موظف، جزاء) قبل التسوية", sbi >= 0 && sbi < ai && after[sbi].body.p_code && after[sbi].body.p_mode === "penalty" && after[sbi].body.p_employee === "emp-sk-1", JSON.stringify(after[sbi]?.body));
      }
    } else {
      await shot(page, `${tag}-3-transfer`);
      await page.getByTestId("cc-tab-shortage").click(); await page.waitForTimeout(400);
      await page.getByTestId("cc-arrow-1999").click(); await page.waitForTimeout(900);
      await shot(page, `${tag}-4-shortage`);
      await page.getByTestId("cc-tab-surplus").click(); await page.waitForTimeout(400);
      await shot(page, `${tag}-4b-surplus`);
    }
    const errs = db.calls.filter((c) => c.pageerror);
    check(`${who}: لا أخطاء في الصفحة`, !errs.length, JSON.stringify(errs.slice(0, 3)));
    await page.context().close();
  }
  await browser.close();
  console.log(`pass=${results.filter((r) => r.startsWith("✅")).length} fail=${results.filter((r) => r.startsWith("❌")).length}`);
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

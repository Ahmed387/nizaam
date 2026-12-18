// «نقل بين الأصناف» inside a count (0388, owner 2026-12-13) — the real numbers of the open counts: شلبى 1613 counted 0 of 15 and
// 183 counted 15 of 0 (5 of 1613 left now); سكة fans 336 / SKU-109712. Nothing is saved: the database is faked in the browser.
// Run after a build + preview: node e2e/count-item-moves.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const SH = "f2b47364-4837-4e1b-84b0-e39f78940d59", SK = "1329f6cc-a4a5-418c-9e91-cccd651b3142";
const S_SH = "5e550000-0000-4000-8000-000000000001", S_SK = "5e550000-0000-4000-8000-000000000002";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const L = (b, code, name, system, actual, nc = false) => ({ branch_id: b, branch_name: b === SH ? "مكتب ومخزن شلبى" : "معرض سكة تلة", made_at: b === SH ? "2026-12-10T14:31:00Z" : "2026-12-09T15:38:00Z",
  session_id: b === SH ? S_SH : S_SK, product_id: `${b}-${code}`, code, name, unit: "قطعة", system, actual, not_counted: nc });
const lines = [
  L(SH, "1613", "غسالة فريش 8 ك الشبح اليجانت", 15, 0, true), L(SH, "183", "غسالة فريش الشبح 10Kg هاف", 0, 15),
  L(SH, "1105", "شاشة سينكس 32 بوصة هاى كاست Syinx", 8, 1), L(SH, "840", "بوتاجاز ماستر شيف 5 شعله 60*80 كوش", 0, 1),
  L(SK, "336", "مروحة فريش استاند الشبح 20 بوصة بالريموت", 5, 2), L(SK, "SKU-109712", "مروحة فريش استاند الشبح 20 بوصة", 0, 3),
  L(SK, "183", "غسالة فريش الشبح 10Kg هاف", 0, 2), L(SK, "1105", "شاشة سينكس 32 بوصة هاى كاست Syinx", 5, 5),
];
const COST = { "1613": 6349, "183": 5600, "336": 2210, "SKU-109712": 0, "1105": 4330, "840": 7000 };
const NOW = { "1613": 5, "336": 5, "1105": 8 };
// 0409: the purchase cost of the batches the pieces leave from (1613: 3 pieces in batches at 6,200, the rest none)
const BATCH = { "1613": 6200 }, BATCH_QTY = { "1613": 3 };
const items = lines.filter((l) => l.branch_id === SH).map((l, i) => ({ id: `it-${i}`, session_id: S_SH, product_id: l.product_id, product_name: l.name, product_code: l.code, unit: "قطعة",
  system_quantity: l.system, actual_quantity: l.actual, difference: l.actual - l.system, reason: null, not_counted: l.not_counted }));
function makeDb(me) {
  const moves = [];
  const pv = (b) => {
    const f = lines.find((l) => l.session_id === b.p_session && l.code === b.p_from_code), t = lines.find((l) => l.session_id === b.p_session && l.code === b.p_to_code);
    const short = f.not_counted ? f.system : f.system - f.actual, over = t.actual - t.system, max = Math.min(short, over, NOW[f.code] ?? 0);
    const q = b.p_preview ? Math.min(b.p_qty ?? max, max) : b.p_qty;
    const out = COST[f.code], own = COST[t.code], bu = BATCH[f.code] ?? out;
    const inn = b.p_cost_mode === "own" ? own : b.p_cost_mode === "carry" ? out : b.p_cost_mode === "batch" ? bu : Number(b.p_unit_cost || 0);
    return { qty: q, max_qty: max, short, over, from_now: NOW[f.code] ?? 0, sold_since: Math.max(short - (NOW[f.code] ?? 0), 0), out_unit: out, own_unit: own, in_unit: inn, batch_unit: bu, batch_covered: Math.min(q, BATCH_QTY[f.code] ?? 0),
      out_value: q * out, in_value: q * inn, diff: q * inn - q * out, from_name: f.name, to_name: t.name, from_system: f.system, from_actual: f.actual, to_system: t.system, to_actual: t.actual };
  };
  return {
    calls: [], moves,
    products: [], profiles: [{ id: OWNER, name: "احمد ناصر", username: "an", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }], branch_users: [],
    branches: [{ id: SH, name: "مكتب ومخزن شلبى", code: "FR-005", tenant_id: T, is_active: true, is_system: false, platform_paused: false },
      { id: SK, name: "معرض سكة تلة", code: "FR-003", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], settings: [],
    inventory_sessions: [{ id: S_SH, branch_id: SH, tenant_id: T, status: "reviewing", created_at: "2026-12-10T14:31:00Z", created_by: OWNER, notes: null }],
    inventory_session_items: items, inventory_item_doc_links: [],
    rpc: {
      count_compare_candidates: () => [{ branch_id: SK, branch_name: "معرض سكة تلة", session_id: S_SK, status: "reviewing", made_at: "2026-12-09T15:38:00Z", counted: 900, total: 939, selectable: true, reason: null }],
      count_compare_lines: (b) => lines.filter((l) => l.branch_id === SH || (b.p_with ?? []).includes(l.branch_id)),
      count_item_move: (b) => {
        const p = pv(b);
        if (b.p_preview) return p;
        const id = `mv-${moves.length + 1}`;
        moves.unshift({ id, session_id: b.p_session, branch_id: b.p_session === S_SH ? SH : SK, from_code: b.p_from_code, to_code: b.p_to_code, from_name: p.from_name, to_name: p.to_name,
          qty: p.qty, cost_mode: b.p_cost_mode, out_value: p.out_value, in_value: p.in_value, reason: b.p_reason, status: "done", created_at: "2026-12-13T12:40:00Z",
          created_by_name: "احمد ناصر", undone_by_name: null, undo_reason: null, number: "TNQ-20261213144000" });
        return { id, number: "TNQ-20261213144000", qty: p.qty, out_value: p.out_value, in_value: p.in_value, diff: p.diff };
      },
      count_item_moves_of: () => moves,
      count_item_move_undo: (b) => { const m = moves.find((x) => x.id === b.p_move); m.status = "undone"; m.undone_by_name = "احمد ناصر"; m.undo_reason = b.p_reason; return { id: m.id }; },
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1200); };
const shot = (page, name, loc) => (loc ? loc.screenshot({ path: `${OUT}/${name}.png` }) : page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })).catch((e) => console.log("shot", name, String(e).slice(0, 120)));
const text = async (loc) => ((await loc.innerText().catch(() => "")) || "").replace(/\s+/g, " ");
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb(OWNER);
  const { page } = await open(browser, db, OWNER);
  await page.addInitScript(() => { window.__E2E_REVIEW__ = true; });
  await page.goto(`${BASE}/branch/${SH}/inventory-count/${S_SH}/review`); await settle(page);
  check("زرار «نقل بين الأصناف» في مراجعة الجرد", await page.getByTestId("count-item-moves-btn").isVisible());
  await page.getByTestId("count-item-moves-btn").click(); await settle(page);
  check("بيفتح تاب «نقل بين الأصناف»", page.url().includes("tab=items") && await page.getByTestId("im-panel").isVisible(), page.url());
  const p1 = await text(page.getByTestId("im-pair-1613-183"));
  check("في شلبى لوحده: اقتراح واحد 1613 (لم يُعد) ← 183 بكمية 15", (await page.locator("[data-testid^=im-pair-]").count()) === 1 && /نقل 15/.test(p1) && /لم يُعد/.test(p1), p1);
  await page.goto(`${BASE}/branch/${SH}/inventory-count/${S_SH}/compare?with=${SK}&tab=items`); await settle(page);
  const tabT = await text(page.getByTestId("cc-tab-items"));
  check("عدد التاب = الاقتراحات في الفرعين (2)", /\(2\)/.test(tabT), tabT);
  check("المراوح في سكة 336 ← SKU-109712 بكمية 3", /نقل 3/.test(await text(page.getByTestId("im-pair-336-SKU-109712"))));
  check("مفيش اقتراح بين فرعين (183 في سكة مع 1613 في شلبى)", (await page.locator("[data-testid^=im-pair-]").count()) === 2);
  check("الشاشة السينكس (مفيش صنف زائد شبهها) مش مقترحة", !(await page.locator("[data-testid^=im-pair-1105]").count()));
  await shot(page, "im-1-tab");
  await page.getByTestId("im-move-1613").click(); await page.waitForTimeout(1500);
  const dlg = page.getByTestId("im-act");
  check("الكمية اتظبطت على المتاح الآن (5)", (await page.getByTestId("im-qty").inputValue()) === "5", await page.getByTestId("im-qty").inputValue());
  const dT = await text(dlg);
  check("بيقول إن 10 اتباعت بعد بداية الجرد", /أقصى كمية الآن 5/.test(dT) && /10 منها بيعت/.test(dT));
  check("الافتراضي «بتكلفة دفعاتها الحقيقية» = 6,200 للقطعة وخسارة 745", (await page.getByTestId("im-mode-batch").getAttribute("aria-checked")) === "true"
    && /6,200/.test(await text(page.getByTestId("im-mode-batch"))) && /خسارة 745/.test(await text(page.getByTestId("im-effect"))), await text(page.getByTestId("im-effect")));
  check("بيقول إن 2 من 5 ليس لها دفعة شراء", /2 من 5 ليس لها دفعة شراء/.test(await text(page.getByTestId("im-effect"))));
  await shot(page, "im-2a-batch", dlg);
  await page.getByTestId("im-mode-carry").click(); await page.waitForTimeout(800);
  check("«بتكلفة الصنف الخارج» = 6,349 للقطعة ولا مكسب ولا خسارة", /6,349/.test(await text(page.getByTestId("im-mode-carry"))) && /لا مكسب ولا خسارة/.test(await text(page.getByTestId("im-effect"))));
  await shot(page, "im-2-carry", dlg);
  await page.getByTestId("im-mode-own").click(); await page.waitForTimeout(800);
  const eff = await text(page.getByTestId("im-effect"));
  check("«بتكلفة الصنف الصحيح» = 5,600 وخسارة 3,745 في فروقات الجرد", /5,600/.test(await text(page.getByTestId("im-mode-own"))) && /خسارة 3,745/.test(eff), eff);
  await shot(page, "im-3-own", dlg);
  await page.getByTestId("im-mode-custom").click(); await page.waitForTimeout(500);
  check("«تكلفة أحددها» من غير رقم → «اكتب تكلفة القطعة»", /اكتب تكلفة القطعة/.test(await text(page.getByTestId("shell-problem"))));
  await page.getByTestId("im-unit").fill("6000"); await page.waitForTimeout(800);
  check("تكلفة 6,000 → خسارة 1,745", /خسارة 1,745/.test(await text(page.getByTestId("im-effect"))));
  await page.getByTestId("im-mode-carry").click(); await page.waitForTimeout(800);
  const pb = await text(page.getByTestId("shell-problem"));
  check("النموذج كامل قبل التنفيذ", !pb, pb);
  await dlg.locator("[data-primary]").click(); await page.waitForTimeout(600);
  const rv = await text(page.getByTestId("review-page"));
  check("صفحة «راجع قبل التنفيذ» فيها الصنفين والكمية والأثر", /1613/.test(rv) && /183/.test(rv) && /لا مكسب ولا خسارة/.test(rv), rv.slice(0, 200));
  await shot(page, "im-4-review", page.getByTestId("review-page"));
  await page.getByTestId("review-confirm").click(); await settle(page);
  const exec = db.calls.filter((c) => c.rpc === "count_item_move" && c.body.p_preview === false);
  check("اتبعت مرة واحدة: 5 بتكلفة الصنف الخارج ومعاه السبب", exec.length === 1 && exec[0].body.p_qty === 5 && exec[0].body.p_cost_mode === "carry" && !!exec[0].body.p_reason, JSON.stringify(exec.map((e) => e.body)));
  check("النقل ظاهر في «عمليات النقل في هذا الجرد»", await page.getByTestId("im-moves").isVisible() && /TNQ-/.test(await text(page.getByTestId("im-moves"))));
  await shot(page, "im-5-done");
  await page.getByTestId("im-undo-mv-1").click(); await page.waitForTimeout(500);
  check("التراجع محتاج سبب", /اكتب السبب/.test(await text(page.getByTestId("im-undo"))));
  await page.getByTestId("im-undo-reason").fill("اتنقل غلط"); await page.getByTestId("im-undo").locator("[data-primary]").click(); await settle(page);
  check("التراجع اتبعت وبقى «تم التراجع»", db.calls.some((c) => c.rpc === "count_item_move_undo" && c.body.p_reason === "اتنقل غلط") && /تم التراجع/.test(await text(page.getByTestId("im-moves"))));
  await page.getByTestId("im-manual").click(); await page.waitForTimeout(500);
  await page.getByTestId("im-branch").click(); await page.getByRole("option", { name: "معرض سكة تلة" }).click(); await page.waitForTimeout(200);
  await page.getByTestId("im-from").click(); const fromOpts = await page.getByRole("option").allInnerTexts();
  await page.getByRole("option").first().click(); await page.waitForTimeout(200);
  await page.getByTestId("im-to").click(); const toOpts = await page.getByRole("option").allInnerTexts();
  await page.getByRole("option", { name: /SKU|مروحة فريش استاند الشبح 20 بوصة —/ }).first().click(); await page.waitForTimeout(1200);
  check("«نقل بين صنفين»: من = الناقص بس، إلى = الزائد بس", fromOpts.length === 1 && /عجز 3/.test(fromOpts[0]) && toOpts.length === 2 && toOpts.every((t) => /زيادة/.test(t)), JSON.stringify([fromOpts, toOpts]));
  check("المروحة الصحيحة مالهاش تكلفة → «بتكلفة الصنف الصحيح» مش متاحة", /ليس له تكلفة/.test(await text(page.getByTestId("im-mode-own"))));
  await shot(page, "im-6-manual", page.getByTestId("im-act"));
  const writes = db.calls.filter((c) => c.table && c.get === undefined);
  check("مفيش كتابة مباشرة في الجداول", writes.length === 0);
  const errs = db.calls.filter((c) => c.pageerror);
  check("مفيش أخطاء في الصفحة", !errs.length, JSON.stringify(errs).slice(0, 300));
  await browser.close();
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
})();

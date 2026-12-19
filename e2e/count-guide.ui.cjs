// دليل الجرد بالصور: screens of every stocktake step (Sessions → New → Count → Review → Approve → Report).
// Database faked in the browser; nothing is saved. Run after a build + preview: OUT_DIR=/tmp/x node e2e/count-guide.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "1329f6cc-a4a5-418c-9e91-cccd651b3142";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const S_CNT = "61000000-0000-4000-8000-000000000001", S_REV = "61000000-0000-4000-8000-000000000002";
const S_APP = "61000000-0000-4000-8000-000000000003", S_DONE = "61000000-0000-4000-8000-000000000004";
const NAMES = ["شاشة ارماديلو 32 بوصة", "غسالة فريش 8 كيلو", "ثلاجة كريازى 12 قدم", "مروحة ميديا 18 بوصة", "سخان أوليمبك 10 لتر", "بوتاجاز ماستر شيف 5 شعلة", "مكواة بخار", "خلاط تورنيدو 1.5 لتر"];
const SYS = [8, 4, 3, 13, 5, 2, 6, 3], ACT = [6, 4, 4, 11, 5, 2, null, 3], COST = [4200, 11500, 16500, 1450, 3900, 7600, 650, 1200];
const mkItems = (sid, counted) => NAMES.map((n, i) => {
  const a = counted ? ACT[i] : (i < 3 ? ACT[i] : null);
  const actual = a == null ? (counted ? 0 : null) : a;
  return { id: `${sid.slice(-1)}i${i}`, session_id: sid, product_id: `p${i}`, product_code: String(1101 + i), product_name: n, unit: "قطعة",
    system_quantity: SYS[i], actual_quantity: actual, difference: actual == null ? 0 : actual - SYS[i], unit_cost: COST[i], reason: counted && actual !== SYS[i] ? (i === 0 ? "قطعتين اتباعوا ولم تُسجّل الفاتورة" : null) : null,
    not_counted: counted && a == null };
});
function makeDb() {
  const it = [...mkItems(S_CNT, false), ...mkItems(S_REV, true), ...mkItems(S_APP, true), ...mkItems(S_DONE, true)];
  const sess = (id, status, at, extra = {}) => ({ id, tenant_id: T, branch_id: B1, status, created_at: at, created_by: OWNER, notes: null, scope: null,
    branches: { name: "معرض سكة تلة" }, inventory_session_items: it.filter((x) => x.session_id === id), ...extra });
  return { calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "owner", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [], role_permissions: [], user_permissions: [], permission_templates: [], transfer_fees: [], settings: [],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "FR-004", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    inventory_sessions: [sess(S_CNT, "counting", "2026-12-19T08:00:00Z"), sess(S_REV, "reviewing", "2026-12-16T16:10:52Z", { counted_at: "2026-12-16T19:00:00Z" }),
      sess(S_APP, "pending_approval", "2026-12-14T12:55:13Z"), sess(S_DONE, "closed", "2026-12-01T09:00:00Z", { approved_by: OWNER, approved_at: "2026-12-02T10:00:00Z" })],
    inventory_session_items: it, inventory_item_doc_links: [], employees: [], equity_partners: [],
    products: NAMES.map((n, i) => ({ id: `p${i}`, name: n, sku: String(1101 + i), branch_id: B1, quantity: SYS[i], avg_cost: COST[i], cost_price: 0, archived_at: null })),
  };
}
const RPC = {
  count_moved_products: [],
  count_unlinked_docs: (b) => b.p_session === S_REV ? [{ item_id: `${S_REV.slice(-1)}i0`, code: "1101", name: NAMES[0], difference: -2, kind: "sale", doc_id: "d1", number: "IN48514", at: "2026-12-17T11:20:00Z", effect: -2 }] : [],
  count_confirm_candidates: [], count_confirm_results: [], count_confirm_pending: { status: "reviewing", blocked: 0, items: [] },
  count_refresh_system: { changes: [] },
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



const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1200); };
const shot = (page, name, loc) => (loc ? loc.screenshot({ path: `${OUT}/${name}.png` }) : page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })).catch((e) => console.log("shot", name, String(e).slice(0, 120)));
(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { page } = await open(browser, db, OWNER);
  await page.setViewportSize({ width: 1280, height: 900 });
  const go = async (p) => { await page.goto(`${BASE}/branch/${B1}/inventory-count${p}`); await settle(page); };
  await go(""); await shot(page, "g-1-sessions");
  await go("/new"); await shot(page, "g-2-new");
  const part = page.getByText("جزء فقط (جرد جزئي)"); if (await part.count()) { await part.first().click(); await page.waitForTimeout(500); await shot(page, "g-2b-new-partial"); }
  await go(`/${S_CNT}/count`); await shot(page, "g-3-sheet");
  await go(`/${S_REV}/review`); await shot(page, "g-4-review");
  await go(`/${S_APP}/approve`); await shot(page, "g-5-approve");
  await go(`/${S_DONE}/report`); await shot(page, "g-6-report");
  const errs = db.calls.filter((c) => c.pageerror); if (errs.length) console.log(JSON.stringify(errs).slice(0, 800));
  console.log("rpcs:", [...new Set(db.calls.filter((c) => c.rpc).map((c) => c.rpc))].join(","));
  await browser.close();
})();

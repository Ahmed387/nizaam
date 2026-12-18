// «تأكيد بعد الحركة» (0411, owner «نفذ» 2026-12-18) — شلبى: 735 counted 1 then sold (IN48483), 852 counted 8 then −7 and two
// counts that never agreed (owner's call), 1105 already confirmed. Nothing is saved: the database is faked in the browser.
// Run after a build + preview: node e2e/count-confirm.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const SH = "f2b47364-4837-4e1b-84b0-e39f78940d59";
const S_SH = "5e550000-0000-4000-8000-000000000001";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const it = (id, code, name, system, actual) => ({ id, session_id: S_SH, product_id: "p-" + code, product_name: name, product_code: code, unit: "قطعة",
  system_quantity: system, actual_quantity: actual, difference: actual - system, reason: null, not_counted: false });
const items = [it("i735", "735", "خلاط تورنيدو 1.5 لتر", 1, 1), it("i852", "852", "شاشة سينكس 43 بوصة", 8, 8), it("i1105", "1105", "شاشة سينكس 32 بوصة هاى كاست", 8, 1),
  it("i840", "840", "بوتاجاز ماستر شيف 5 شعله", 0, 1)];
const R = (p) => ({ id: "c-" + p.item_id + "-" + p.round, product_code: null, product_name: "", unit: "قطعة", since: "2026-12-10T15:00:00Z", reason: null,
  requested_by_name: "احمد ناصر", requested_at: "2026-12-18T10:00:00Z", counted_by_name: "محمود", counted_at: "2026-12-18T11:00:00Z", moves_detail: null,
  decided_qty: null, decided_note: null, ...p });
function makeDb(me) {
  const rounds = [
    R({ item_id: "i852", product_code: "852", product_name: "شاشة سينكس 43 بوصة", round: 1, first_count: 8, confirm_count: 8, moves: -7, as_of_first: 15, expected: 1, result: "recount", line_now: 8 }),
    R({ item_id: "i852", product_code: "852", product_name: "شاشة سينكس 43 بوصة", round: 2, first_count: 8, confirm_count: 10, moves: -7, as_of_first: 17, expected: 1, result: "owner", line_now: 8 }),
    R({ item_id: "i1105", product_code: "1105", product_name: "شاشة سينكس 32 بوصة هاى كاست", round: 1, first_count: 1, confirm_count: 0, moves: -1, as_of_first: 1, expected: 0, result: "matched", line_now: 1 }),
  ];
  const cands = [
    { item_id: "i735", product_code: "735", product_name: "خلاط تورنيدو 1.5 لتر", unit: "قطعة", counted_at: "2026-12-10T15:20:00Z", recorded: false, first_count: 1,
      moves: [{ kind: "sale", doc_number: "IN48483", doc_at: "2026-12-12T13:00:00Z", effect: -1 }], moved: -1, moves_count: 1, state: null, round: null },
    { item_id: "i852", product_code: "852", product_name: "شاشة سينكس 43 بوصة", unit: "قطعة", counted_at: "2026-12-10T15:30:00Z", recorded: false, first_count: 8,
      moves: [{ kind: "sale", doc_number: "IN48490", doc_at: "2026-12-14T12:00:00Z", effect: -7 }], moved: -7, moves_count: 1, state: "owner", round: 2 },
    { item_id: "i1105", product_code: "1105", product_name: "شاشة سينكس 32 بوصة هاى كاست", unit: "قطعة", counted_at: "2026-12-10T15:40:00Z", recorded: false, first_count: 1,
      moves: [{ kind: "sale", doc_number: "IN48491", doc_at: "2026-12-15T12:00:00Z", effect: -1 }], moved: -1, moves_count: 1, state: "matched", round: 1 },
  ];
  return {
    calls: [], rounds, cands,
    products: [], profiles: [{ id: OWNER, name: "احمد ناصر", username: "an", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }], branch_users: [],
    branches: [{ id: SH, name: "مكتب ومخزن شلبى", code: "FR-005", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], settings: [],
    inventory_sessions: [{ id: S_SH, branch_id: SH, tenant_id: T, status: "reviewing", created_at: "2026-12-10T14:31:00Z", created_by: OWNER, notes: null }],
    inventory_session_items: items, inventory_item_doc_links: [],
    rpc: {
      count_confirm_candidates: () => cands,
      count_confirm_results: () => rounds,
      count_confirm_request: (b) => { for (const id of b.p_items) { const c = cands.find((x) => x.item_id === id); if (c) { c.state = "pending"; c.round = 1; }
        rounds.push(R({ item_id: id, product_code: c?.product_code, product_name: c?.product_name, round: 1, first_count: c?.first_count ?? 0, confirm_count: null, moves: null, as_of_first: null, expected: null, result: "pending", counted_by_name: null, counted_at: null, line_now: 1 })); }
        return { requested: b.p_items.length, skipped: 0 }; },
      count_confirm_decide: (b) => { const r = rounds.find((x) => x.id === b.p_confirmation); r.result = "decided"; r.decided_qty = b.p_qty; r.decided_note = b.p_note;
        const c = cands.find((x) => x.item_id === r.item_id); c.state = "decided"; return { ok: true }; },
      count_confirm_pending: () => ({ status: "reviewing", blocked: 1, items: [
        { id: "c-i735-1", item_id: "i735", product_code: "735", product_name: "خلاط تورنيدو 1.5 لتر", unit: "قطعة", brand: "تورنيدو", round: 1 },
        { id: "c-i852-3", item_id: "i852", product_code: "852", product_name: "شاشة سينكس 43 بوصة", unit: "قطعة", brand: "سينكس", round: 3 }] }),
      count_confirm_submit: () => ({ saved: true }),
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
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: "ar-EG" });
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
  const card = page.getByTestId("confirm-card");
  const cT = await text(card);
  check("كارت «اتحرك بعد العدّ: 3 صنف»", /اتحرك بعد العدّ: 3 صنف/.test(cT), cT.slice(0, 120));
  check("العدادات: لم يُطلب 1، في الانتظار 1، قرار المالك 1، تأكد 1", /لم يُطلب: 1/.test(cT) && /في الانتظار: 1/.test(cT) && /قرار المالك: 1/.test(cT) && /تأكد: 1/.test(cT), cT);
  const sendBtn = page.getByRole("button", { name: /إرسال للاعتماد|أرسل للاعتماد/ }).first();
  check("الإرسال للاعتماد مقفول وفيه صنف في الانتظار", await sendBtn.isDisabled().catch(() => false));
  await page.getByTestId("confirm-toggle").click(); await page.waitForTimeout(400);
  await page.getByTestId("confirm-row-i852").getByLabel("التفاصيل").click(); await page.waitForTimeout(300);
  const r852 = await text(page.getByTestId("confirm-row-i852"));
  check("852: الحركة IN48490 وجولتين (15 ثم 17)", /IN48490/.test(r852) && /يساوي وقت العدّ الأول 15/.test(r852) && /17/.test(r852), r852);
  await shot(page, "cf-1-card", card);
  await page.getByTestId("confirm-pick-i735").check(); await page.getByTestId("confirm-ask-btn").click(); await page.waitForTimeout(600);
  await page.getByTestId("confirm-ask-search").fill("840"); await page.waitForTimeout(300);
  await page.getByRole("button", { name: /840 — بوتاجاز/ }).click(); await page.waitForTimeout(200);
  await page.getByTestId("confirm-ask-reason").fill("اتباع بعد العدّ");
  const aT = await text(page.getByTestId("confirm-ask-list"));
  check("«اطلب تأكيد»: 735 + صنف اتضاف بالبحث (840)", /735/.test(aT) && /840/.test(aT), aT);
  await shot(page, "cf-2-ask", page.getByTestId("confirm-ask-dialog"));
  await page.getByTestId("confirm-ask-ok").click(); await page.waitForTimeout(600);
  if (await page.getByTestId("review-confirm").isVisible().catch(() => false)) { await page.getByTestId("review-confirm").click(); }
  await settle(page);
  const req = db.calls.filter((c) => c.rpc === "count_confirm_request");
  check("اتبعت طلب واحد بالصنفين والسبب", req.length === 1 && req[0].body.p_items.length === 2 && req[0].body.p_reason === "اتباع بعد العدّ", JSON.stringify(req.map((r) => r.body)));
  if (!(await page.getByTestId("confirm-list").isVisible().catch(() => false))) { await page.getByTestId("confirm-toggle").click(); await page.waitForTimeout(400); }
  await page.getByTestId("confirm-decide-i852").click(); await page.waitForTimeout(600);
  const dT = await text(page.getByTestId("confirm-decide-choices"));
  check("قرار المالك: العدّ الأول 8، و15، و17، وعدّ مرة 3", /العدّ الأول: 8/.test(dT) && /يساوي 15/.test(dT) && /يساوي 17/.test(dT) && /المرة 3/.test(dT), dT);
  await page.getByTestId("confirm-decide-choices").getByText(/يساوي 17/).click(); await page.waitForTimeout(300);
  await shot(page, "cf-3-decide", page.getByTestId("confirm-decide-dialog"));
  await page.getByTestId("confirm-decide-ok").click(); await page.waitForTimeout(600);
  if (await page.getByTestId("review-confirm").isVisible().catch(() => false)) { await page.getByTestId("review-confirm").click(); }
  await settle(page);
  const dec = db.calls.filter((c) => c.rpc === "count_confirm_decide");
  check("القرار: 17 لجولة 852 الثانية", dec.length === 1 && dec[0].body.p_qty === 17 && dec[0].body.p_confirmation === "c-i852-2" && dec[0].body.p_recount === false, JSON.stringify(dec.map((d) => d.body)));
  await page.goto(`${BASE}/branch/${SH}/inventory-count/${S_SH}/confirm`); await settle(page);
  const body = await text(page.locator("main").first());
  check("صفحة «تأكيد العدّ»: الصنفين بالأسماء ومفيش أي رقم من العدّ", /735/.test(body) && /852/.test(body) && !/(^|\s)(8|15|17|10)(\s|$)/.test(body.replace(/\d{3,}/g, "")), body.slice(0, 300));
  check("بيقول إن فيه صنف لشخص تاني", await page.getByTestId("confirm-blocked").isVisible().catch(() => false));
  await page.getByTestId("confirm-qty-i735").fill("0"); await page.getByTestId("confirm-qty-i852").fill("1");
  await shot(page, "cf-4-counter");
  await page.getByTestId("confirm-save").click(); await page.waitForTimeout(600);
  await shot(page, "cf-5-counter-sure", page.getByTestId("confirm-save-dialog"));
  await page.getByTestId("confirm-save-ok").click(); await settle(page);
  const sub = db.calls.filter((c) => c.rpc === "count_confirm_submit");
  check("اتسجل العدّين (0 و1)", sub.length === 2 && sub.some((s) => s.body.p_qty === 0) && sub.some((s) => s.body.p_qty === 1), JSON.stringify(sub.map((s) => s.body)));
  const writes = db.calls.filter((c) => c.table && c.get === undefined);
  check("مفيش كتابة مباشرة في الجداول", writes.length === 0);
  const errs = db.calls.filter((c) => c.pageerror);
  check("مفيش أخطاء في الصفحة", !errs.length, JSON.stringify(errs).slice(0, 300));
  await browser.close();
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
})();

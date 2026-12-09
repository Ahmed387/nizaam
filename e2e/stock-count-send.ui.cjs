// Run: build + vite preview :4173, then node e2e/stock-count-send.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a", CASH = "a3174891-0000-0000-0000-000000000001", MGR = "a3174891-0000-0000-0000-000000000002";
const WH = "a3174891-0000-0000-0000-000000000003";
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
    ],
    user_roles: [
      { user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T },
      { user_id: CASH, role: "cashier", tenant_id: T }, { user_id: MGR, role: "branch_manager", tenant_id: T },
    ],
    branch_users: [
      { user_id: CASH, branch_id: B1, access_level: "manage", tenant_id: T },
      { user_id: CASH, branch_id: B2, access_level: "manage", tenant_id: T },
      { user_id: MGR, branch_id: B1, access_level: "manage", tenant_id: T },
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
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "or", "and"].includes(k)) continue;
    let m;
    if ((m = /^eq\.(.*)$/.exec(v))) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === m[1]);
    else if ((m = /^neq\.(.*)$/.exec(v))) rows = rows.filter((r) => String(r[k]) !== m[1]);
    else if ((m = /^in\.\((.*)\)$/.exec(v))) { const set = m[1].split(",").map((x) => x.replace(/^"|"$/g, "")); rows = rows.filter((r) => r[k] === undefined || set.includes(String(r[k]))); }
    else if (v === "is.null") rows = rows.filter((r) => r[k] == null);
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
      if (db.rpc && name in db.rpc) { const v = db.rpc[name]; return json(typeof v === "function" ? v(body) : v); }
      if (name === "get_open_shift") return json({ id: "shift-e2e", status: "open", opening_status: "accepted", opening_diff_state: "none", opened_at: new Date().toISOString(), opening_cash: 0 });
      if (name === "branch_limit_status") return json({ limit: 3, used: 2, at_limit: false, pending: null });
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { let body = null; try { body = req.postDataJSON(); } catch {} db.calls.push({ table, method, body }); return json([]); }
      let rows = filt(db[table] ?? [], url);
      // the real API embeds the branch in branch_users («branches(*)»)
      if (table === "branch_users" && (url.searchParams.get("select") || "").includes("branches(")) rows = rows.map((r) => ({ ...r, branches: db.branches.find((b) => b.id === r.branch_id) }));
      if (table === "stock_transfers") rows = rows.map((r) => ({ ...r, products: db.products.find((p) => p.id === r.product_id) }));
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}`, "access-control-allow-origin": "*", "access-control-expose-headers": "content-range" }, body: JSON.stringify(rows) });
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
const now = new Date().toISOString();
const errsOf = (db) => db.calls.filter((c) => c.pageerror).map((e) => e.pageerror);


// 0349 (owner «طبق» 2026-12-09): a count may be sent with empty items (zero) after two confirmations; the review marks them
// «ما اتعدّش» with a card, a filter and «سيبهم على كمية النظام». Database faked in the browser.
const SID = "sess1";
function seed(status) {
  const db = makeDb();
  db.approval_requests = []; db.discount_approval_requests = []; db.advance_requests = []; db.below_cost_requests = [];
  db.cashier_shifts = []; db.treasury = []; db.vouchers = []; db.branch_requests = []; db.treasury_transfers = []; db.stock_transfers = [];
  db.inventory_item_doc_links = [];
  db.inventory_sessions = [{ id: SID, tenant_id: T, branch_id: B1, status, session_number: "IC00001", created_at: now }];
  const mk = (id, code, name, sys, act, nc) => ({ id, session_id: SID, product_id: id === "i2" ? "p1" : "px-" + id, product_code: code, product_name: name, unit: "قطعة", system_quantity: sys,
    actual_quantity: act, difference: (act ?? 0) - sys, not_counted: nc, reason: null });
  db.inventory_session_items = status === "counting"
    ? [mk("i1", "1999", "شاشة ارماديللو 32", 3, 1, false), mk("i2", "1982", "غسالة ال جي 8", 2, null, false), mk("i3", "1803", "ثلاجة فريش", 0, null, false)]
    : [mk("i1", "1999", "شاشة ارماديللو 32", 3, 1, false), mk("i2", "1982", "غسالة ال جي 8", 2, 0, true), mk("i3", "1803", "ثلاجة فريش", 0, 0, true)];
  db.rpc = {
    upsert_inventory_counts: (b) => (b._items || []).length,
    submit_inventory_count: null,
    inventory_item_candidates: [{ kind: "purchase", doc_id: "sh1", number: "PO24990", at: now, effect: 2 }, { kind: "sale", doc_id: "in1", number: "IN48012", at: now, effect: -1 }],
    inventory_item_link_doc: (b) => ({ effect: 2, number: "PO24990", difference: 0 }),
    transfer_stock_multi_atomic: "g-count",
    inventory_set_uncounted: (b) => {
      db.inventory_session_items.forEach((i) => { if (i.not_counted && (!b.p_ids || b.p_ids.includes(i.id))) { i.actual_quantity = b.p_mode === "keep" ? i.system_quantity : 0; i.difference = i.actual_quantity - i.system_quantity; } });
      return db.inventory_session_items.filter((i) => i.not_counted && (!b.p_ids || b.p_ids.includes(i.id))).length;
    },
  };
  return db;
}
const rpcs = (db, n) => db.calls.filter((c) => c.rpc === n);

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  {
    const db = seed("counting"); const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/branch/${B1}/inventory-count/${SID}/count`); await settle(page);
    await page.getByTestId("count-send").click(); await page.waitForTimeout(400);
    check("1a. صنف فاضي ما بيمنعش الإرسال: تطلع رسالة العدد", await vis(page.getByTestId("count-empty-dialog")) && (await page.getByTestId("count-empty-dialog").innerText()).includes("يوجد 2 صنفًا"));
    await page.screenshot({ path: `${OUT}/count-empty.png` });
    await page.getByTestId("count-empty-back").click(); await page.waitForTimeout(300);
    check("1b. «ارجع أكمل العد» يقفل الرسالة ومفيش إرسال", !(await vis(page.getByTestId("count-empty-dialog"))) && rpcs(db, "submit_inventory_count").length === 0);
    await page.getByTestId("count-send").click(); await page.waitForTimeout(300);
    await page.getByTestId("count-empty-ok").click(); await page.waitForTimeout(400);
    const list = await page.getByTestId("count-confirm-list").innerText().catch(() => "");
    check("1c. الشاشة التانية فيها اللي اتكتب بس (الشاشة 1)", list.includes("شاشة ارماديللو") && !list.includes("غسالة"), list);
    await page.screenshot({ path: `${OUT}/count-confirm.png` });
    await page.getByTestId("count-confirm-back").click(); await page.waitForTimeout(300);
    check("1d. «ارجع أعدّل» مفيش إرسال", rpcs(db, "submit_inventory_count").length === 0);
    await page.getByTestId("count-send").click(); await page.waitForTimeout(300);
    await page.getByTestId("count-empty-ok").click(); await page.waitForTimeout(300);
    await page.getByTestId("count-confirm-ok").click(); await page.waitForTimeout(900);
    check("1e. «متأكد» يبعت للمراجعة", rpcs(db, "submit_inventory_count").length === 1);
    check("1f. لا أخطاء", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close();
  }
  {
    const db = seed("reviewing"); const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/branch/${B1}/inventory-count/${SID}/review`); await settle(page);
    const card = await page.getByTestId("uncounted-card").innerText().catch(() => "");
    check("2a. كارت «أصناف ما اتعدتش: 2 — منها 1 ليها كمية»", card.includes("2") && card.includes("منها 1"), card);
    check("2b. العلامة «ما اتعدّش — اتحسب صفر» على الصنف", await vis(page.getByTestId("uncounted-i2")));
    await page.getByTestId("uncounted-filter").click(); await page.waitForTimeout(300);
    const rows = await page.locator("tbody tr").count();
    check("2c. الفلتر يعرض اللي ما اتعدتش بس", rows === 2, String(rows));
    await page.screenshot({ path: `${OUT}/count-review.png`, fullPage: true });
    await page.getByTestId("uncounted-keep-all").click(); await page.waitForTimeout(900);
    const k = rpcs(db, "inventory_set_uncounted").pop();
    check("2d. «سيبهم على كمية النظام» يتبعت للكل", !!k && k.body.p_mode === "keep" && k.body.p_ids === null);
    check("2e. بعدها العلامة «على كمية النظام»", (await page.getByTestId("uncounted-i2").innerText().catch(() => "")).includes("كمية النظام"));
    check("2f. لا أخطاء", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close();
  }
  // 3) 0353: «⋮ إجراءات» — surplus / shortage documents, «اربط مستند», and a transfer opened from the count
  {
    const db = seed("reviewing");
    db.inventory_session_items[0].actual_quantity = 5; db.inventory_session_items[0].difference = 2;   // i1: system 3, counted 5 → +2
    const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/branch/${B1}/inventory-count/${SID}/review`); await settle(page);
    const menuOf = async (id) => {
      const row = page.getByTestId(`actions-${id}`);
      await row.getByTestId("row-actions").click(); await page.waitForTimeout(200);
      const items = (await page.locator('[data-testid="row-actions-menu"] [role=menuitem]').allInnerTexts()).map((x) => x.trim());
      await page.keyboard.press("Escape"); return items;
    };
    const plus = await menuOf("i1");
    check("3a. زيادة +2: فاتورة شراء / مرتجع بيع / استلام من فرع / اربط / تسوية", plus.some((x) => x.includes("فاتورة شراء (2 قطعة)")) && plus.some((x) => x.includes("مرتجع بيع")) && plus.some((x) => x.includes("استلام بضاعة من فرع")) && plus.some((x) => x.includes("تسوية")) && !plus.some((x) => x.includes("فاتورة بيع")), plus.join(" | "));
    const minus = await menuOf("i2");
    check("3b. عجز −2: فاتورة بيع / نقل لفرع / مرتجع شراء / اربط / تسوية", minus.some((x) => x.includes("فاتورة بيع (2 قطعة)")) && minus.some((x) => x.includes("نقل بضاعة لفرع")) && minus.some((x) => x.includes("مرتجع شراء")) && !minus.some((x) => x.includes("فاتورة شراء")), minus.join(" | "));
    const href = await page.getByTestId("actions-i2").locator('a[data-label^="فاتورة بيع"]').getAttribute("href");
    check("3c. «فاتورة بيع» تفتح شاشة البيع بالصنف والكمية", href === `/branch/${B1}/sales/new?count_item=i2&count_product=p1&count_qty=2`, href);
    await page.getByTestId("actions-i1").getByTestId("row-actions").click(); await page.waitForTimeout(200);
    await page.locator('[data-testid="row-actions-menu"] [role=menuitem]').filter({ hasText: "اربط مستند" }).first().click(); await page.waitForTimeout(800);
    const list = await page.getByTestId("link-count-list").innerText().catch(() => "");
    check("3d. «اربط مستند» يعرض المستندات بعد بداية الجرد (اللي بيصلّح الأول)", list.indexOf("PO24990") > -1 && list.indexOf("PO24990") < list.indexOf("IN48012") && list.includes("يزيد الفرق"), list);
    await page.screenshot({ path: `${OUT}/count-link.png` });
    await page.getByTestId("link-sh1").click(); await page.waitForTimeout(800);
    const lk = rpcs(db, "inventory_item_link_doc").pop();
    check("3e. الربط يتبعت بالسطر والمستند", !!lk && lk.body.p_item === "i1" && lk.body.p_kind === "purchase" && lk.body.p_doc === "sh1");
    await page.getByTestId("actions-i2").getByTestId("row-actions").click(); await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/count-actions-menu.png` });
    await page.keyboard.press("Escape");
    check("3f. لا أخطاء", !errsOf(db).length, errsOf(db).join(" | "));
    await ctx.close();
  }
  {
    const db = seed("reviewing");
    const { ctx, page } = await open(browser, db, OWNER);
    await page.goto(`${BASE}/branch/${B1}/transfers?count_item=i2&count_product=p1&count_qty=2`); await settle(page);
    const dlg = page.getByRole("dialog");
    check("4a. «نقل بضاعة لفرع» يفتح نافذة الإرسال بالصنف", await vis(dlg) && (await dlg.locator('input[type="number"]').first().inputValue().catch(() => "")) === "2");
    await page.screenshot({ path: `${OUT}/count-transfer.png` });
    await ctx.close();
  }
  await browser.close();
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
})();

// eta-issue (0326, owner 2026-12-04 «نفذ كلها»): «الإصدار لمنظومة الضرائب» page — groups with counts, «قبول / رفض» send
// eta_decide, the 24-hour countdown, «افحص» lists what is missing, settings save the modes, product codes suggest EGS codes and
// save them, the agent token gives a config file; the inbox has «الرفع لمنظومة الضرائب» with the waiting documents; an employee
// without eta_issue.update sees the list without the buttons. Database faked (nothing real is saved).
// Run: npx vite build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/eta-issue.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a", EMP = "a3174891-0000-0000-0000-000000000001";
const B1 = "f2b47364-4837-4e1b-84b0-e39f78940d59";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const inH = (h) => new Date(Date.now() + h * 3600_000).toISOString();
function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true },
      { id: EMP, name: "ا/محمد طه", username: "m.taha", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }, { user_id: EMP, role: "admin", tenant_id: T }],
    branch_users: [], branches: [{ id: B1, name: "شلبى", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [],
    outbox: [
      { id: "o1", kind: "receipt", source_table: "invoices", source_id: "i1", invoice_id: "i1", doc_number: "IN50001", issued_at: inH(-2), amount: 1140, status: "waiting_owner", due_at: inH(22), branch: "شلبى", contact: null, pos: "كاشير شلبى" },
      { id: "o2", kind: "receipt", source_table: "invoices", source_id: "i2", invoice_id: "i2", doc_number: "IN50002", issued_at: inH(-22), amount: 570, status: "waiting_owner", due_at: inH(2), branch: "شلبى", contact: "محمد علي", pos: "كاشير شلبى" },
      { id: "o3", kind: "receipt", source_table: "invoices", source_id: "i3", invoice_id: "i3", doc_number: "IN50003", issued_at: inH(-5), amount: 2280, status: "invalid", due_at: inH(19), branch: "شلبى", contact: null, reason: "كود الصنف غير مسجل", uuid: "x" },
      { id: "o4", kind: "receipt", source_table: "invoices", source_id: "i4", invoice_id: "i4", doc_number: "IN50004", issued_at: inH(-6), amount: 900, status: "valid", due_at: inH(18), branch: "شلبى", uuid: "ab".repeat(32) },
    ],
    codes: [{ sku: "1105", name: "شاشة سينكس 32", item_type: null, item_code: null, unit_type: null }, { sku: "1412", name: "مروحة", item_type: null, item_code: null, unit_type: null }],
  };
}
const GROUPS = { ask: ["waiting_owner"], review: ["review"], sending: ["queued", "sending", "signing", "signed", "submitted"], done: ["valid"], problems: ["invalid", "rejected", "error"], not_sent: ["declined", "skipped"] };
function counts(db) { const c = {}; db.outbox.forEach((o) => { c[o.status] = (c[o.status] ?? 0) + 1; }); return c; }
function rpcMock(db, name, body, me) {
  const owner = me === OWNER;
  if (name === "eta_issue_settings_get") return { is_owner: owner, can_decide: owner, receipts_allowed: true, invoices_allowed: true,
    settings: { env: "preprod", receipts_enabled: true, invoices_enabled: false, receipt_mode: "ask", invoice_mode: "review", rin: "123456789",
      company_trade_name: "A & N", activity_code: "4649", vat_mode: "included", vat_rate: 14, vat_subtype: "V009", buyer_id_threshold: 150000,
      payment_map: {}, signing_mode: "usb", has_agent: false, has_hsm_secret: false },
    branches: [{ id: B1, name: "شلبى", enabled: true, branch_code: "0", governate: "أسيوط", region_city: "ديروط", street: "شارع شلبى", building_number: "1" }],
    pos: [{ id: "p1", branch_id: B1, name: "كاشير شلبى", serial: "SER-1", client_id: "cid", has_secret: true, is_default: true, active: true }],
    devices: [], counts: counts(db), missing_codes: 2 };
  if (name === "eta_outbox_list") {
    const st = GROUPS[body.p_group];
    return { counts: counts(db), rows: db.outbox.filter((o) => !st || st.includes(o.status)) };
  }
  if (name === "eta_decide") {
    if (!owner) return undefined;
    let n = 0;
    db.outbox.forEach((o) => { if (body.p_ids.includes(o.id)) { o.status = body.p_action === "send" ? "queued" : "declined"; n++; } });
    return n;
  }
  if (name === "eta_doc_source") return { id: body.p_outbox, kind: "receipt", source_table: "invoices", number: "IN50001", issued_at: inH(-2), env: "preprod",
    seller: { rin: "123456789", name: "A & N", activity_code: "4649", branch_code: "0", address: { governate: "أسيوط", region_city: "ديروط", street: "x", building_number: "1" } },
    buyer: {}, buyer_id_threshold: 150000, vat: { mode: "included", rate: 14, subtype: "V009" }, invoice_discount: 0,
    lines: [{ internal_code: "1105", description: "شاشة", item_type: null, item_code: null, unit_type: "EA", quantity: 1, unit_price: 1140, discount: 0 }],
    payment_method: "C", reference_uuid: null, old_uuid: null, pos: { id: "p1", serial: "SER-1", name: "كاشير", last_uuid: "" } };
  if (name === "eta_codes_list") return { total: db.codes.length, rows: db.codes };
  if (name === "eta_codes_save") { db.saved_codes = body.p_rows; return body.p_rows.length; }
  if (name === "eta_issue_save_settings") { db.saved_settings = body.p; return null; }
  if (name === "eta_agent_token_new") return `${T}.deadbeef`;
  if (name === "eta_doc_status") return null;
  return undefined;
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
      const r = rpcMock(db, name, body, me); if (r !== undefined) return json(r);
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
// the row's buttons sit in the table's ⋮ menu (owner PDF 2026-11-28): open the first row's ⋮, pick the item
const act = async (page, label) => { await page.getByTestId("row-actions").first().click(); await page.waitForTimeout(250); await page.getByTestId(`row-action-${label}`).click(); await page.waitForTimeout(800); };

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  let { page, ctx } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/admin/eta-issue`); await settle(page);
  check("1. الصفحة فتحت بعنوانها", await page.getByRole("heading", { name: "الإصدار لمنظومة الضرائب" }).count() === 1);
  const askChip = await page.getByTestId("eta-group-ask").innerText().catch(() => "");
  check("2. «تنتظر موافقتك» عليها 2", /2/.test(askChip), askChip);
  check("3. صفين في القائمة", await page.getByTestId("eta-row").count() === 2);
  const body1 = await page.locator("body").innerText();
  check("4. المهلة ظاهرة (متبقٍ) والقريبة منها", /متبقٍ 21 س/.test(body1) && /متبقٍ 1 س|متبقٍ 2 س/.test(body1));
  await page.screenshot({ path: `${OUT}/eta1-ask.png`, fullPage: true });
  await act(page, "قبول");
  const dec = db.calls.filter((c) => c.rpc === "eta_decide").pop();
  check("5. «قبول» بعت eta_decide send", dec?.body.p_action === "send" && dec.body.p_ids.length === 1, JSON.stringify(dec?.body));
  check("6. القائمة اتحدثت (فضل واحد)", await page.getByTestId("eta-row").count() === 1);
  await act(page, "رفض");
  check("7. «رفض» بعت decline", db.calls.filter((c) => c.rpc === "eta_decide").pop()?.body.p_action === "decline");
  await page.getByTestId("eta-group-problems").click(); await settle(page);
  const prob = await page.locator("body").innerText();
  await page.getByTestId("row-actions").first().click(); await page.waitForTimeout(250);
  const menu = await page.locator('[data-testid="row-actions-menu"] [role=menuitem]').allInnerTexts().catch(() => []);
  check("8. «فيها مشكلة» فيها IN50003 وسببها و«أعد المحاولة»", /IN50003/.test(prob) && /كود الصنف غير مسجل/.test(prob) && menu.some((t) => /أعد المحاولة/.test(t)), menu.join(" | "));
  await page.getByTestId("row-action-افحص").click(); await page.waitForTimeout(600);
  const dlg = await page.getByRole("dialog").innerText().catch(() => "");
  check("9. «افحص» بيقول الصنف مالوش كود", /كود/.test(dlg), dlg.slice(0, 200));
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "الإعدادات" }).click(); await page.waitForTimeout(500);
  await page.getByTestId("receipt_mode-review").click();
  await page.getByTestId("eta-save-settings").click(); await page.waitForTimeout(600);
  check("10. حفظ الإعدادات بيبعت طريقة «بمراجعة المالك» وباقي البيانات", db.saved_settings?.receipt_mode === "review" && db.saved_settings?.rin === "123456789", JSON.stringify(db.saved_settings ?? {}).slice(0, 200));
  await page.screenshot({ path: `${OUT}/eta2-settings.png`, fullPage: true });
  await page.getByRole("tab", { name: /أكواد الأصناف/ }).click(); await page.waitForTimeout(800);
  await page.getByRole("button", { name: "اقترح أكواد EGS" }).click(); await page.waitForTimeout(200);
  await page.getByRole("button", { name: /^حفظ 2/ }).click(); await page.waitForTimeout(600);
  check("11. اقتراح وحفظ الأكواد EG-رقم-كود", db.saved_codes?.length === 2 && db.saved_codes[0].item_code === "EG-123456789-1105", JSON.stringify(db.saved_codes ?? []));
  await page.getByRole("tab", { name: "التوقيع" }).click(); await page.waitForTimeout(400);
  await page.getByRole("button", { name: "أنشئ رمز البرنامج" }).click(); await page.waitForTimeout(500);
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }).catch(() => null), page.getByRole("button", { name: "حمّل config.json" }).click()]);
  let cfg = ""; if (dl) { const p = await dl.path(); cfg = require("fs").readFileSync(p, "utf8"); }
  check("12. ملف الإعدادات فيه الرمز وعنوان السيرفر", /deadbeef/.test(cfg) && /functions\/v1\/eta-issue/.test(cfg), cfg.slice(0, 160));
  await page.screenshot({ path: `${OUT}/eta3-signing.png`, fullPage: true });
  db.outbox.push({ id: "o5", kind: "receipt", source_table: "invoices", source_id: "i5", invoice_id: "i5", doc_number: "IN50005", issued_at: inH(-1), amount: 300, status: "waiting_owner", due_at: inH(23), branch: "شلبى" });
  await page.goto(`${BASE}/admin/inbox?cat=eta`); await settle(page);
  const inbox = await page.locator("body").innerText();
  check("13. صندوق الوارد فيه «الرفع لمنظومة الضرائب» والمستند المنتظر", /الرفع لمنظومة الضرائب/.test(inbox) && /IN50005/.test(inbox), inbox.slice(0, 300));
  await page.screenshot({ path: `${OUT}/eta4-inbox.png`, fullPage: true });
  const e1 = db.calls.filter((c) => c.pageerror); if (e1.length) check("مفيش أخطاء (المالك)", false, e1.map((x) => x.pageerror).join(" | "));
  await ctx.close();

  ({ page, ctx } = await open(browser, db, EMP));
  await page.goto(`${BASE}/admin/eta-issue`); await settle(page);
  check("14. مدير من غير صلاحية القرار: يشوف القائمة من غير «قبول / رفض»", await page.getByTestId("eta-row").count() >= 1 && await page.getByTestId("eta-send").count() === 0);
  const e2 = db.calls.filter((c) => c.pageerror); if (e2.length) check("مفيش أخطاء (المدير)", false, e2.map((x) => x.pageerror).join(" | "));
  await ctx.close(); await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})().catch((e) => { console.error("FATAL", e); process.exit(1); });

// «الفروع الداخلية» + hawala between branches (migration 0341, owner «نفذ» 2026-12-09): the company switch on «إدارة الفروع»
// (and its column), the branch card on the branch page (locked while the company switch is off), the tab on the contacts page
// (accounts + statement), and a request from another branch on the till (approve / refuse needs a reason, with chips).
// Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/internal-branches.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "f2b47364-0000-4000-8000-000000000001";
const B2 = "7a9f9e1b-0000-4000-8000-000000000002";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const ACCOUNTS = [{ other_branch_id: B2, name: "معرض عبدالمنعم", balance: 2102, gave: 56052, took: 53950, gave_stock: 0, took_stock: 0, gave_money: 56052, took_money: 53950, gave_hawala: 0, took_hawala: 0, lines: 11, last_date: "2026-12-05" }];
const STATEMENT = [
  { line_date: "2026-12-03", kind: "money", reference: null, description: "تحويل فلوس", amount: 56052, balance: 56052, source_table: "treasury_transfers", source_id: "t1", is_opening: false },
  { line_date: "2026-12-05", kind: "money", reference: null, description: "تحويل فلوس", amount: -53950, balance: 2102, source_table: "treasury_transfers", source_id: "t2", is_opening: false },
];
function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [],
    branches: [
      { id: B1, name: "مكتب ومخزن شلبى", code: "FR-005", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0, created_at: "2026-01-01" },
      { id: B2, name: "معرض عبدالمنعم", code: "FR-004", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0, created_at: "2026-01-01" }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], notifications: [],
    ib: { master: true, can_edit: true, branches: [
      { branch_id: B1, name: "مكتب ومخزن شلبى", enabled: true, mode: "debt", when_off: "record", on: true },
      { branch_id: B2, name: "معرض عبدالمنعم", enabled: true, mode: "debt", when_off: "record", on: true }] },
    contact_transfers: [{ id: "h1", transfer_number: "HW00021", transfer_date: "2026-12-09", amount: 150, notes: "تجربة", branch_id: B2, to_branch_id: B1, requested_branch_id: B2,
      from_side: "customer", to_side: "supplier", pay_method: "cash", pay_from_account: "0100", pay_to_account: null, pay_reference: "OP1", approval_status: "pending", status: "active",
      from_contact: { name: "أ.احمد يوسف" }, to_contact: { name: "شركة قنوات" }, from_branch: { name: "معرض عبدالمنعم" }, to_branch: { name: "مكتب ومخزن شلبى" } }],
  };
}
function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict", "or"].includes(k) || k.includes(".")) continue;
    const m = /^(eq|neq|is|in)\.(.*)$/.exec(v);
    if (!m) continue;
    const [, op, raw] = m;
    rows = rows.filter((r) => {
      const x = r[k];
      if (op === "eq") return x === undefined || String(x) === raw;
      if (op === "neq") return String(x) !== raw;
      if (op === "is") return raw === "null" ? x === null || x === undefined : String(x) === raw;
      return raw.replace(/[()"]/g, "").split(",").includes(String(x));
    });
  }
  return rows;
}

async function open(browser, db) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ar-EG" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => db.calls.push({ pageerror: String(e).slice(0, 300) }));
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(`${SB}/**`, async (route) => {
    const req = route.request(); const url = new URL(req.url()); const path = url.pathname;
    const json = (d, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(d) });
    if (path.startsWith("/auth/v1/user")) return json({ id: db.uid || OWNER, aud: "authenticated", app_metadata: {}, user_metadata: {} });
    if (path.startsWith("/auth/v1/")) return json({});
    if (path.startsWith("/functions/v1/eta-sync")) { db.calls.push({ fn: "eta-sync", body: req.postDataJSON() }); return json({ ok: true, sample: 10 }); }
    if (path.startsWith("/functions/v1/")) return json({ ok: true });
    if (path.startsWith("/rest/v1/rpc/")) {
      const name = path.split("/").pop(); let body = {}; try { body = req.postDataJSON() || {}; } catch {}
      db.calls.push({ rpc: name, body });
      if (name === "ib_settings") return json(db.ib);
      if (name === "ib_set_master") { db.ib.master = body.p_enabled; db.ib.branches.forEach((b) => (b.on = db.ib.master && b.enabled)); return json(db.ib); }
      if (name === "ib_set_branch") { const b = db.ib.branches.find((x) => x.branch_id === body.p_branch); Object.assign(b, { enabled: body.p_enabled, mode: body.p_mode, when_off: body.p_when_off }); b.on = db.ib.master && b.enabled; return json(db.ib); }
      if (name === "ib_accounts") return json({ on: db.ib.master, master: db.ib.master, mode: "debt", rows: ACCOUNTS });
      if (name === "ib_statement") return json(STATEMENT);
      if (name === "decide_contact_transfer") { if (!body.p_approve && !body.p_reason) return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ message: "اكتب سبب الرفض" }) }); db.contact_transfers = []; return json({ id: body.p_id, approval_status: body.p_approve ? "approved" : "rejected" }); }
      if (name === "contacts_page") return json({ rows: [], total: 0, counts: { all: 0, customer: 0, supplier: 0, both: 0 }, totals: { debit_total: 0, debit_count: 0, credit_total: 0, credit_count: 0 }, sides: { customer: true, supplier: true } });
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") return json([]);
      if (table === "contact_transfers") db.calls.push({ ctq: url.search });
      const rows = filt(db[table] ?? [], url);
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}` }, body: JSON.stringify(rows) });
    }
    return json({});
  });
  const uid = db.uid || OWNER;
  const sess = { access_token: jwt(uid), refresh_token: "r", token_type: "bearer", expires_in: 31536000, expires_at: 4102444800, user: { id: uid, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } };
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [`sb-${REF}-auth-token`, JSON.stringify(sess)]);
  return { ctx, page };
}

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "✅" : "❌"} ${name}${extra ? " — " + extra : ""}`);
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(900); };
const shot = (page, n) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: true });

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { page } = await open(browser, db);

  // 1) «إدارة الفروع»: the company switch + the column
  await page.goto(`${BASE}/admin/catalog?tab=branches`); await settle(page);
  await shot(page, "ib-1-branches");
  check("company switch card on «إدارة الفروع»", (await page.getByTestId("ib-master").count()) === 1);
  let body = await page.locator("body").innerText();
  check("column «الفروع الداخلية» shows each branch's state", body.includes("مفعّل — دين يُسدَّد"));
  await page.getByTestId("ib-master-switch").click(); await settle(page);
  check("company switch off → ib_set_master(false)", db.calls.some((c) => c.rpc === "ib_set_master" && c.body.p_enabled === false));
  body = await page.locator("body").innerText();
  check("column turns «موقوف من إدارة الفروع»", body.includes("موقوف من إدارة الفروع"));

  // 2) the branch page: locked while the company switch is off, editable when on
  await page.goto(`${BASE}/admin/branches/${B1}`); await settle(page);
  check("branch card says «موقوف من إدارة الفروع» and shows no switch", (await page.getByTestId("ib-branch-state").innerText()).includes("موقوف من إدارة الفروع") && (await page.getByTestId("ib-branch-switch").count()) === 0);
  db.ib.master = true; db.ib.branches.forEach((b) => (b.on = b.enabled));
  await page.reload(); await settle(page);
  await page.getByTestId("ib-mode-track").click(); await settle(page);
  check("«متابعة فقط» → ib_set_branch(mode track)", db.calls.some((c) => c.rpc === "ib_set_branch" && c.body.p_mode === "track" && c.body.p_branch === B1));
  await page.getByTestId("ib-off-skip").click(); await settle(page);
  check("«لا يسجّل» → ib_set_branch(when_off skip)", db.calls.some((c) => c.rpc === "ib_set_branch" && c.body.p_when_off === "skip"));
  await page.getByTestId("ib-branch-switch").click(); await settle(page);
  check("branch switch off → enabled false, state «معطّل — لا يسجّل»", (await page.getByTestId("ib-branch-state").innerText()).includes("معطّل — لا يسجّل"));
  await shot(page, "ib-2-branch");

  // 3) the contacts page tab
  await page.goto(`${BASE}/branch/${B1}/contacts?tab=internal`); await settle(page);
  check("tab «الفروع الداخلية» on the contacts page", (await page.getByTestId("tab-internal-branches").count()) === 1);
  check("account card: 2,102 مدين, «الفرع الآخر مدين لنا»", (await page.getByTestId("ib-account").count()) === 1 && /2,102[\s\S]{0,30}مدين/.test(await page.getByTestId("ib-account").innerText()));
  await page.getByTestId("ib-open").click(); await settle(page);
  const st = await page.getByTestId("ib-statement").innerText();
  check("statement lists the movements with the running balance", st.includes("56,052") && st.includes("53,950") && st.includes("2,102"));
  await shot(page, "ib-3-statement");
  await page.keyboard.press("Escape");

  // 4) a request from another branch on the till
  await page.goto(`${BASE}/branch/${B1}/treasury?hawala=h1`); await settle(page);
  await shot(page, "ib-4-pending");
  check("pending request from «معرض عبدالمنعم» shown on the till", (await page.getByTestId("pending-hawalas").count()) === 1 && (await page.getByTestId("ph-row").innerText()).includes("HW00021"));
  await page.getByTestId("ph-reject").click(); await page.waitForTimeout(200);
  await page.getByTestId("ph-reject-confirm").click(); await page.waitForTimeout(400);
  check("refuse without a reason is stopped on the screen", !db.calls.some((c) => c.rpc === "decide_contact_transfer"));
  await page.getByTestId("ph-reject-box").getByRole("button", { name: "طلب مكرر" }).click();
  check("a reason chip fills the box", (await page.getByTestId("ph-why").inputValue()) === "طلب مكرر");
  await page.getByTestId("ph-reject-confirm").click(); await settle(page);
  check("refuse → decide_contact_transfer(false, reason)", db.calls.some((c) => c.rpc === "decide_contact_transfer" && c.body.p_approve === false && c.body.p_reason === "طلب مكرر"));
  // 5) the hawala dialog: picking another branch shows the cross-branch note (owner → runs at once)
  await page.getByTestId("treasury-actions").click().catch(() => {}); await page.waitForTimeout(300);
  await page.getByTestId("treasury-actions-menu").locator("[role=menuitem]", { hasText: /حوالة بين حسابين/ }).click(); await page.waitForTimeout(500);
  check("dialog opens on «في نفس الفرع» with no branch picker", (await page.getByTestId("ct-tab-same").getAttribute("aria-selected")) === "true" && (await page.getByTestId("ct-to-branch").count()) === 0);
  await page.getByTestId("ct-tab-cross").click(); await page.waitForTimeout(300);
  const opts = await page.getByTestId("ct-to-branch").locator("option").allInnerTexts();
  check("«مع فرع آخر» lists only the other branches", opts.length === 1 && opts[0].includes("معرض عبدالمنعم"), opts.join(" | "));
  await page.getByTestId("ct-to-branch").selectOption(B2); await page.waitForTimeout(300);
  const note = await page.getByTestId("ct-cross-note").innerText().catch(() => "");
  check("other branch picked → note «تُنفَّذ فوراً لأنك صاحب الشركة» and the date locked", note.includes("تُنفَّذ فوراً") && await page.getByTestId("ct-date").isDisabled(), note);
  await shot(page, "ib-5-dialog");
  await page.getByTestId("ct-tab-same").click(); await page.waitForTimeout(300);
  check("back to «في نفس الفرع»: date open again, no note", !(await page.getByTestId("ct-date").isDisabled()) && (await page.getByTestId("ct-cross-note").count()) === 0);
  await shot(page, "ib-6-same");
  // 6) the other till forms share the same look (owner 2026-12-09 «زي اللي في السفر»)
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  const openItem = async (re) => { await page.getByTestId("treasury-actions").click(); await page.waitForTimeout(300); await page.getByTestId("treasury-actions-menu").locator("[role=menuitem]", { hasText: re }).first().click(); await page.waitForTimeout(500); };
  for (const [re, id, name] of [[/تحويل بين الأوعية/, "vessel-transfer-dialog", "vt"], [/طلب أموال من فرع/, "branch-request-dialog", "br"], [/تحويل لفرع/, "branch-transfer-dialog", "tf"]]) {
    await openItem(re);
    const d = page.getByTestId(id);
    const ok = (await d.count()) === 1 && (await d.locator("input[type=number].h-14").count()) >= 1;
    check(`${name}: new look (band, big amount, footer)`, ok);
    await shot(page, `ib-form-${name}`);
    await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  }
  check("no page errors", !db.calls.some((c) => c.pageerror), db.calls.filter((c) => c.pageerror).map((c) => c.pageerror).join(" | "));

  await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

// «فحص تصرفات الموظفين» (migration 0428, owner 2026-12-19 «أبدأ بالقايمة كلها»): the card on «فحص النظام» lists what employees
// did that needs a look, filters by severity / area / employee, a row opens its document, Excel is enabled, no page error.
// Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/staff-behavior.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "f2b47364-0000-4000-8000-000000000001";
const U1 = "11111111-0000-4000-8000-000000000001";
const U2 = "11111111-0000-4000-8000-000000000002";
const f = (o) => ({ details: null, branch_id: B1, branch_name: "مكتب ومخزن شلبى", doc_type: null, doc_id: null, doc_number: null, amount: null, employee_page_id: null, ...o });
const FINDINGS = [
  f({ check_code: "S2", severity: "warning", area: "shift", title: "زيادة في إغلاق الوردية", details: "المتوقع في الدرج 812 — المعدود فعلياً 60812 — أُلغي الفرق بقرار المالك؛ رقم مُقرّب: غالباً دخل الدرج أو خرج منه مبلغ دون سند",
     employee_id: U1, employee_name: "ا/محمد طه", doc_type: "shift", doc_id: "s1", amount: 60000, happened_at: "2026-12-12T13:16:58Z" }),
  f({ check_code: "I3", severity: "error", area: "sales", title: "ألغى فاتورة أنشأها بنفسه", details: "أُنشئت 2026-12-10 14:02 وأُلغيت 2026-12-12 11:40 — السبب: دون سبب",
     employee_id: U2, employee_name: "ا/محمود علاء ضيف", branch_name: "معرض سكة تلة", doc_type: "invoice", doc_id: "i1", doc_number: "IN47912", amount: 11000, happened_at: "2026-12-12T09:40:00Z" }),
  f({ check_code: "I1", severity: "warning", area: "sales", title: "بيع بأقل من التكلفة", details: "تلاجة ايديال 11 قدم — بيع بـ 14500 والتكلفة 15200 × 1 = خسارة 700",
     employee_id: U2, employee_name: "ا/محمود علاء ضيف", branch_name: "معرض سكة تلة", doc_type: "invoice", doc_id: "i2", doc_number: "IN47950", amount: 700, happened_at: "2026-12-14T17:20:00Z" }),
  f({ check_code: "V1", severity: "warning", area: "vouchers", title: "تعديل سند بعد إنشائه", details: "السبب: خطأ في المبلغ — التغييرات: amount 10000 ← 8910",
     employee_id: U1, employee_name: "ا/محمد طه", doc_type: "voucher", doc_id: "v1", doc_number: "RV-7120", amount: 8910, happened_at: "2026-12-15T10:00:00Z" }),
  f({ check_code: "O1", severity: "info", area: "time", title: "عمل في وقت متأخر: سند صرف", details: "سُجّل الساعة 03:12 يوم 2026-12-13",
     employee_id: U2, employee_name: "ا/محمود علاء ضيف", branch_name: "معرض سكة تلة", doc_type: "voucher", doc_id: "v2", doc_number: "PV-7201", amount: 350, happened_at: "2026-12-13T01:12:00Z" }),
];
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;

const MGR = "598491e8-589f-4ad1-88a6-62d6e9114bde";
function makeMgrDb() {
  const d = makeDb();
  d.isOwner = false;
  d.uid = MGR;
  d.profiles = [{ id: MGR, name: "د/نور ناصر", username: "nour", tenant_id: T, is_active: true }];
  d.user_roles = [{ user_id: MGR, role: "admin", tenant_id: T }];
  d.tenants[0].owner_user_id = OWNER;
  return d;
}
function makeDb() {
  return {
    calls: [], isOwner: true,
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [],
    branches: [{ id: B1, name: "مكتب ومخزن شلبى", code: "FR-005", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], notifications: [],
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
      if (name === "staff_behavior_audit") return json({ checked_at: new Date().toISOString(), took_ms: 420, rows: FINDINGS });
      if (name === "hidden_contacts_list") return db.isOwner ? json([]) : route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ code: "42501", message: "للمالك بس" }) });
      if (name === "ledger_contact_overview") return json({ contact: {},
        customer: { balance: 0, debit: 0, credit: 0 }, supplier: { balance: 0, debit: 0, credit: 0 } });
      if (name === "contacts_page") return json({ rows: [], total: 0, counts: { all: 2, customer: 1, supplier: 0, both: 1 },
        totals: { customers_open: 1500, customers_open_count: 1, customer_advances: 0, customer_advances_count: 0, suppliers_open: 0, suppliers_open_count: 0, supplier_advances: 0, supplier_advances_count: 0, customer_overdue: 0, supplier_overdue: 0, debit_total: 1500, debit_count: 1, credit_total: 0, credit_count: 0 },
        sides: { customer: true, supplier: true } });
      if (name === "set_contact_hidden") { return json({ hidden: false, rows: 0, name: "أ/ منتصر صالح" }); }
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") return json([]);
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

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { ctx, page } = await open(browser, db);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${BASE}/admin/system-health`); await settle(page);
  const card = page.locator("#staff-behavior");
  check("card is on the page", (await card.count()) === 1);
  await card.scrollIntoViewIfNeeded();
  const text = await card.innerText();
  check("title + 5 findings", text.includes("فحص تصرفات الموظفين") && text.includes("الكل (5)"), text.slice(0, 80));
  check("severity buttons count", text.includes("خطأ (1)") && text.includes("تنبيه (3)") && text.includes("معلومة (1)"));
  check("employee buttons", text.includes("ا/محمود علاء ضيف (3 — 1 خطأ)") && text.includes("ا/محمد طه (2)"));
  check("error first", (await card.locator("tbody tr").first().innerText()).includes("ألغى فاتورة أنشأها بنفسه"));
  await card.screenshot({ path: `${OUT}/staff-1-card.png` });
  await card.getByRole("button", { name: /ا\/محمد طه/ }).click(); await page.waitForTimeout(300);
  check("employee filter leaves 2 rows", (await card.locator("tbody tr").count()) === 2);
  await card.getByRole("button", { name: "السندات" }).click(); await page.waitForTimeout(300);
  check("area filter leaves 1 row", (await card.locator("tbody tr").count()) === 1);
  await card.screenshot({ path: `${OUT}/staff-2-filtered.png` });
  await card.locator("tbody tr").first().click(); await page.waitForTimeout(500);
  check("row opens its voucher", page.url().includes(`/branch/${B1}/vouchers/v1`), page.url());
  check("asked the audit once", db.calls.filter((c) => c.rpc === "staff_behavior_audit").length === 1);
  check("no page error", !db.calls.some((c) => c.pageerror), JSON.stringify(db.calls.filter((c) => c.pageerror)));
  console.log(results.join("\n"));
  await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

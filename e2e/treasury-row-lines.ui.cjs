// owner «طبق» 2026-12-09: (1) «رصيد الوعاء بعد الحركة» = the row's OWN vessel (0354) with the vessel word in the cell,
// (2) no category / vessel in English (transfer, vessel_transfer, prior_year_return, «hawala» in the details), (3) every row ONE line —
// a long «البيان» no longer makes its row taller. Database faked.
// Run: npm run build && npx vite preview --host 127.0.0.1 --port 4173, then: node e2e/treasury-row-lines.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "1329f6cc-0000-0000-0000-000000000001";
const B2 = "f2b47364-0000-0000-0000-000000000002";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const TODAY = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
const uuid = (i) => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}`;
const LONG = "تحويل وارد من معرض عبدالمنعم الغربى مجمع المحاكم: تنفيذ طلب BR00008 — المطلوب ارسال للمخزن 20000 نقدي مع الشكر وده كلام طويل جدا";
const tr = (i, type, method, amount, category, description, extra = {}) => ({ id: uuid(i), branch_id: B1, tenant_id: T, type, category,
  amount, description, payment_method: method, transaction_date: TODAY, created_at: `${TODAY}T1${i}:00:00Z`, moved_at: `${TODAY}T1${i}:00:00Z`, reference_number: `R${i}`,
  vessel_account_id: null, transfer_to_account: null, transfer_from_account: null, is_fee: false, reference_id: null, created_by: OWNER, ...extra });
// balance after each row of ITS vessel (what 0354 returns)
const BAL = { [uuid(1)]: 1500, [uuid(2)]: 3800, [uuid(3)]: 20262, [uuid(4)]: 2700, [uuid(5)]: 0, [uuid(6)]: 4800 };
function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [],
    branches: [{ id: B1, name: "معرض سكة تلة", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 },
      { id: B2, name: "مكتب ومخزن شلبى", code: "B2", tenant_id: T, is_active: true, is_system: false, platform_paused: false, low_balance_threshold: 0 }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    employees: [], role_permissions: [], user_permissions: [], permission_templates: [], vessel_access: [], vessel_accounts: [], vessel_transfers: [],
    treasury: [
      tr(1, "income", "cash", 500, "sales", "بيع"),
      tr(2, "expense", "vodafone", 1200, "prior_year_return", "مرتجع قديم"),
      tr(3, "income", "cash", 20000, "transfer", LONG),
      tr(4, "income", "instapay", 700, "vessel_transfer", "تحويل بين الأوعية"),
      tr(5, "expense", "hawala", 45000, "مدفوعات لعملاء", "حوالة HW00005"),
      tr(6, "expense", "cash", 1000, "transfer", LONG + " " + LONG),
    ],
    treasury_transfers: [], vouchers: [], voucher_categories: [],
    transfer_fees: [{ id: "tf-h", tenant_id: T, payment_method: "hawala", label: "حوالات بين الحسابات", kind: "virtual", is_enabled: true, fee_type: "fixed", fee_value: 0, show_in_payments: false }],
    settings: [],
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
      if (name === "set_vessel_access") return json(3);
      if (name === "get_branch_wallet_balances") return json([{ cash_balance: 1000, vodafone_balance: 500, instapay_balance: 0, bank_balance: 0, other_balance: 700, total_balance: 2200 }]);
      if (name === "vessel_account_balances") return json(db.vab);
      if (name === "vessel_account_usage" || name === "vessel_accounts_usage") return json(db.usage);
      if (name === "vessel_account_last_moves") return json(db.moves);
      if (name === "treasury_balance_after") return json((body.p_ids || []).map((id) => ({ id, balance_after: BAL[id] ?? 0 })));
      if (name === "treasury_row_links") return json((body.p_ids || []).map((id) => ({ id, account_name: Number(id.slice(-3)) % 2 ? "جارحي" : "اسامة الراعى الصالح", src_type: null,
        ...(id === uuid(6) ? { cancelled_voucher_id: "v-0099", cancelled_voucher_number: "PV-99" } : {}) })));
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") { let b = null; try { b = req.postDataJSON(); } catch {} db.calls.push({ table, method, body: b, q: decodeURIComponent(url.search) }); return json([]); }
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
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1500); };

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/branch/${B1}/treasury`); await settle(page);
  const table = page.locator("table").filter({ has: page.locator('[data-testid="balance-after"]') }).first();
  await table.waitFor({ timeout: 15000 }).catch(() => {});
  const heads = (await table.locator("thead th").allInnerTexts()).map((t) => t.trim());
  check("header «رصيد الوعاء بعد الحركة»", heads.some((h) => h.includes("رصيد الوعاء بعد الحركة")), heads.join(" | ").slice(0, 300));
  check("the old header is gone", !heads.some((h) => h.trim() === "الرصيد بعد الحركة"));
  const cells = await page.locator('[data-testid="balance-after"]').allInnerTexts();
  const norm = (s) => s.replace(/\s+/g, " ").replace(/[\u200e\u200f\u2066-\u2069]/g, "");
  check("6 balance cells", cells.length === 6, String(cells.length));
  check("cash row shows «نقدي: 1,500»", cells.some((c) => /نقدي:\s*1,500/.test(norm(c))), cells.map(norm).join(" | "));
  check("wallet row shows «محفظة: 3,800»", cells.some((c) => /محفظة:\s*3,800/.test(norm(c))), cells.map(norm).join(" | "));
  check("InstaPay row shows its own vessel «انستاباي: 2,700»", cells.some((c) => /انستاباي:\s*2,700/.test(norm(c))), cells.map(norm).join(" | "));
  check("hawala row shows «حوالات بين الحسابات: 0»", cells.some((c) => /حوالات بين الحسابات:\s*0/.test(norm(c))), cells.map(norm).join(" | "));
  const asked = db.calls.filter((c) => c.rpc === "treasury_balance_after");
  check("asked the server for the balances", asked.length > 0);
  // categories in Arabic
  const catIdx = heads.findIndex((h) => h.includes("التصنيف"));
  const cats = catIdx < 0 ? [] : await table.locator(`tbody tr:not([data-xf-detail]) > td:nth-child(${catIdx + 1})`).allInnerTexts();
  check("no category in English", cats.length >= 6 && cats.every((c) => !/[A-Za-z]/.test(c)), cats.join(" | "));
  check("«تحويل وارد من فرع» / «تحويل صادر إلى فرع»", cats.some((c) => c.includes("تحويل وارد من فرع")) && cats.some((c) => c.includes("تحويل صادر إلى فرع")), cats.join(" | "));
  check("«تحويل بين الأوعية» and «مرتجع فاتورة قبل 2026»", cats.some((c) => c.includes("تحويل بين الأوعية")) && cats.some((c) => c.includes("مرتجع فاتورة قبل 2026")), cats.join(" | "));
  const bodyText = (await table.locator("tbody").innerText()).replace(/\s+/g, " ");
  check("no «transfer» / «hawala» anywhere in the rows", !/\b(transfer|vessel_transfer|prior_year_return|hawala)\b/.test(bodyText), bodyText.slice(0, 200));
  // one line per row
  const hs = await table.locator("tbody > tr:not([data-xf-detail])").evaluateAll((rs) => rs.filter((r) => !r.querySelector("td[colspan]")).map((r) => Math.round(r.getBoundingClientRect().height)));
  check("every row has the same height", hs.length >= 6 && Math.max(...hs) - Math.min(...hs) <= 1, hs.join(","));
  check("rows are one line (≤ 64 px)", hs.length > 0 && Math.max(...hs) <= 64, hs.join(","));
  const descIdx = heads.findIndex((h) => h.includes("البيان"));
  const cut = descIdx < 0 ? null : await table.locator("tbody tr:not([data-xf-detail])", { hasText: "BR00008" }).first().locator(`td:nth-child(${descIdx + 1})`).evaluate((td) => ({ over: td.scrollWidth > td.clientWidth, title: td.getAttribute("title") || td.querySelector("[title]")?.getAttribute("title") || "" }));
  check("the long «البيان» is cut with its full text on hover", !!cut && cut.over && cut.title.includes("BR00008"), JSON.stringify(cut));
  await table.scrollIntoViewIfNeeded().catch(() => {}); await page.evaluate(() => window.scrollTo(0, 0)); await table.locator("tbody").scrollIntoViewIfNeeded().catch(() => {}); await page.waitForTimeout(300); await table.locator("tbody").screenshot({ path: `${OUT}/treasury-row-lines.png` }).catch(() => {});
  // details dialog of the hawala row: the vessel in Arabic
  const hawRow = table.locator("tbody tr", { hasText: "حوالة HW00005" }).first();
  await hawRow.locator("[data-ra-button]").first().click().catch(() => {});
  await page.waitForTimeout(400);
  await page.getByRole("menuitem", { name: "عرض الحركة" }).first().click().catch(async () => { await page.getByText("عرض الحركة").first().click().catch(() => {}); });
  await page.waitForTimeout(600);
  const dlg = page.getByRole("dialog").filter({ hasText: "تفاصيل حركة الخزينة" }).first();
  const dt = (await dlg.innerText().catch(() => "")).replace(/\s+/g, " ");
  check("details dialog opened", dt.includes("تفاصيل حركة الخزينة"), dt.slice(0, 120));
  check("details: «طريقة الدفع: حوالات بين الحسابات», no «hawala»", dt.includes("حوالات بين الحسابات") && !/hawala/i.test(dt), dt.slice(0, 300));
  await page.screenshot({ path: `${OUT}/treasury-row-lines-dialog.png` });
  const errs = db.calls.filter((c) => c.pageerror);
  check("no page errors", errs.length === 0, errs.map((e) => e.pageerror).join(" | ").slice(0, 400));
  console.log(results.join("\n"));
  console.log(results.every((r) => r.startsWith("✅")) ? "ALL PASS" : "SOME FAILED");
  await browser.close();
})();

// «حدود أرقام الأوعية» (migration 0329, owner «نفذ» 2026-12-05 «الأوعية كل أول شهر بتترست … ليمت … من صفحة الرصيد الافتتاحي»،
// «ليمت استلام — ضيفها»): «الأرصدة الافتتاحية ← أرصدة الأوعية بالأرقام» shows every number with its sending and receiving
// limits, «قبل النظام», this month and what is still allowed; only changed numbers are saved; «تصفير» asks first.
// Database faked in the browser. Run: build + vite preview :4173, then node e2e/vessel-limits.ui.cjs
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || __dirname;
const BASE = process.env.BASE || "http://127.0.0.1:4173";
const SB = "https://kkfiplnucefytutlwaiz.supabase.co";
const REF = "kkfiplnucefytutlwaiz";
const T = "5316fbfe-b862-4c91-b48b-1d81c8aa5a71";
const OWNER = "85c76e60-3d27-4a99-8cd7-c8f8b39d914a";
const B1 = "1329f6cc-0000-0000-0000-000000000001";
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (sub) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub, role: "authenticated", aud: "authenticated", exp: 4102444800 })}.sig`;
const A1 = "f5f146e2-6d99-433e-81a0-243d81a8c8dd", A2 = "2f5df077-c1ee-45d0-a7d7-ebe94eb86768";
const USAGE = [
  { id: A1, payment_method: "vodafone", holder_name: "د/نور ناصر", account_number: "01066565891", is_active: true, daily_limit: 60000, monthly_limit: 200000,
    sent_today: 10000, sent_month: 150000, balance: null, daily_receive_limit: null, monthly_receive_limit: 5000, received_today: 0, received_month: 4600,
    sent_before: 20000, received_before: 4500, send_reset_at: null, receive_reset_at: null },
  { id: A2, payment_method: "instapay", holder_name: "احمد ناصر", account_number: "01018232539", is_active: true, daily_limit: 120000, monthly_limit: 400000,
    sent_today: 0, sent_month: 0, balance: null, daily_receive_limit: null, monthly_receive_limit: null, received_today: 0, received_month: 0,
    sent_before: 0, received_before: 0, send_reset_at: null, receive_reset_at: null },
];
function makeDb() {
  return {
    calls: [],
    profiles: [{ id: OWNER, name: "احمد ناصر", username: "an.ayoub98", tenant_id: T, is_active: true }],
    user_roles: [{ user_id: OWNER, role: "owner", tenant_id: T }, { user_id: OWNER, role: "admin", tenant_id: T }],
    branch_users: [], employees: [], role_permissions: [], user_permissions: [], permission_templates: [], settings: [],
    branches: [{ id: B1, name: "شلبى", code: "B1", tenant_id: T, is_active: true, is_system: false, platform_paused: false }],
    tenants: [{ id: T, name: "A & N", slug: "an", is_suspended: false, owner_user_id: OWNER, setup_completed: true }],
    transfer_fees: [{ payment_method: "vodafone", label: "فودافون كاش", fee_type: "fixed", fee_value: 0, is_enabled: true, kind: "wallet", show_in_payments: true }],
  };
}
function filt(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset", "on_conflict"].includes(k)) continue;
    const m = /^eq\.(.*)$/.exec(v);
    if (m) rows = rows.filter((r) => r[k] === undefined || String(r[k]) === m[1]);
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
      if (name === "branch_limit_status") return json({ limit: 3, used: 1, at_limit: false, pending: null });
      if (name === "vessel_account_usage") return json(USAGE);
      if (name === "save_vessel_account_limits" || name === "reset_vessel_account_limit") return json({ ok: true });
      if (name === "vessel_allocation_board") return json({ branches: [] });
      return json(null);
    }
    if (path.startsWith("/rest/v1/")) {
      const table = path.split("/").pop(); const method = req.method();
      if (method !== "GET" && method !== "HEAD") {
        let body = null; try { body = req.postDataJSON(); } catch {}
        db.calls.push({ table, method, body });
        if (table === "settings" && body) {
          const rows = Array.isArray(body) ? body : [body];
          for (const r of rows) { db.settings = db.settings.filter((x) => x.key !== r.key); db.settings.push({ scope: T, ...r }); }
        }
        return json([]);
      }
      const rows = filt(db[table] ?? [], url);
      const single = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
      if (single) return rows.length ? json(rows[0]) : route.fulfill({ status: 406, contentType: "application/json", body: JSON.stringify({ code: "PGRST116", message: "0 rows" }) });
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}` }, body: JSON.stringify(rows) });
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

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const db = makeDb();
  const { ctx, page } = await open(browser, db, OWNER);
  await page.goto(`${BASE}/admin/accounting/opening-balances?section=vessels`); await settle(page);
  const box = page.getByTestId("vessel-limits");
  check("1. «حدود أرقام الأوعية» تحت أرصدة الأوعية بالأرقام", await box.isVisible().catch(() => false));
  const r1 = (await page.getByTestId(`lim-row-${A1}`).innerText()).replace(/\s+/g, " ");
  check("2. الرقم باسمه ووعائه", /د\/نور ناصر/.test(r1) && /01066565891/.test(r1) && /فودافون كاش/.test(r1), r1.slice(0, 120));
  check("3. المتاح للإرسال = أقل الحدين (يومي 50,000)", (await page.getByTestId(`lim-send-left-${A1}`).innerText()).trim() === "50,000");
  check("4. المتاح للاستلام 400 (شهري 5,000 − 4,600)", (await page.getByTestId(`lim-recv-left-${A1}`).innerText()).trim() === "400");
  check("5. الحد الفارغ «بدون حد»", (await page.getByTestId(`lim-recv-left-${A2}`).innerText()).trim() === "بدون حد");
  check("6. «قبل النظام» مكتوب من السيرفر", (await page.getByTestId(`lim-received_before-${A1}`).inputValue()) === "4500");
  check("7. زرار الحفظ مقفول قبل أي تعديل", await page.getByTestId("limits-save").isDisabled());
  await page.getByTestId(`lim-monthly_receive_limit-${A1}`).fill("٣٠٠,٠٠٠");
  await page.getByTestId(`lim-daily_receive_limit-${A2}`).fill("50000");
  await page.getByTestId(`lim-sent_before-${A2}`).fill("1200");
  await page.getByTestId("limits-save").click(); await page.waitForTimeout(800);
  const sv = db.calls.filter((c) => c.rpc === "save_vessel_account_limits").map((c) => c.body.p_rows)[0];
  const norm = (rows) => JSON.stringify((rows ?? []).map((r) => Object.fromEntries(Object.entries(r).sort())));
  check("8. الحفظ بعت الرقمين اللي اتغيروا بس بالقيم الجديدة", norm(sv) === norm([{ id: A1, monthly_receive_limit: 300000 }, { id: A2, daily_receive_limit: 50000, sent_before: 1200 }]), JSON.stringify(sv));
  await page.getByTestId(`lim-daily_receive_limit-${A2}`).fill("9000000");
  await page.getByTestId(`lim-monthly_receive_limit-${A2}`).fill("100");
  check("9. اليومي أكبر من الشهري → رسالة والحفظ ممنوع", await page.getByText(/حد الاستلام اليومي أكبر من الشهري/).first().isVisible());
  await page.getByTestId(`lim-reset-${A1}`).click(); await page.waitForTimeout(400);
  const dlg = page.getByTestId("confirm-dialog");
  check("10. «تصفير» يسأل الأول", await dlg.isVisible().catch(() => false) && /تصفير حدود د\/نور ناصر/.test(await dlg.innerText()));
  await dlg.getByRole("button", { name: "صفّر" }).click(); await page.waitForTimeout(600);
  const rs = db.calls.filter((c) => c.rpc === "reset_vessel_account_limit").map((c) => c.body);
  check("11. التصفير بعت الرقم (إرسال واستلام)", rs.length === 1 && rs[0].p_account === A1 && rs[0].p_kind === null, JSON.stringify(rs));
  await page.screenshot({ path: `${OUT}/vl1-limits.png`, fullPage: true });
  const errs = db.calls.filter((c) => c.pageerror);
  check("12. لا أخطاء في الصفحة", errs.length === 0, errs.map((e) => e.pageerror).join(" | "));
  console.log(results.join("\n"));
  await ctx.close(); await browser.close();
  process.exit(results.some((r) => r.startsWith("❌")) ? 1 : 0);
})();

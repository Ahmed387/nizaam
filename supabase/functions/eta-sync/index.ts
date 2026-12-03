// «الفواتير الإلكترونية الواردة» (migration 0220, owner 2026-11-14 «عاوز استقبل بس»). RECEIVE ONLY.
// Called by pg_cron (eta_sync_all → nizam_cron_call, x-cron-secret = system_cron_tokens 'eta-sync') or by
// eta_sync_now (same path); modes 'test' (connection check), 'detail' (one document's lines, kept in
// eta_documents.detail) and 'pdf' (the portal's own printout of up to 5 documents, GET documents/{uuid}/pdf — returned
// as base64, never stored) are also open to the signed-in owner / admin of the company. Reads the company's ETA credentials (secret from Vault, through eta_credentials, service role),
// gets a token from the ETA identity server, searches the documents RECEIVED by the company
// (GET /api/v1.0/documents/search?direction=Received, windows of ≤ 30 days, pages with continuationToken, one request
// every 2.1 s — the ETA limit), and hands them to eta_ingest (upsert + notifications). Nothing is ever sent to the ETA.
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const HOSTS = {
  prod: { id: "https://id.eta.gov.eg", api: "https://api.invoicing.eta.gov.eg" },
  preprod: { id: "https://id.preprod.eta.gov.eg", api: "https://api.preprod.invoicing.eta.gov.eg" },
} as const;
const DAY = 86_400_000;
const FIRST_SYNC_DAYS = 30;   // first run: the last 30 days
const OVERLAP_DAYS = 8;       // re-read the last 8 days so cancellations / rejections (allowed within 7 days) are caught
const MAX_REQUESTS = 45;      // ≈ 95 s at 2.1 s each — well inside the edge function's limit
const SPACING_MS = 2100;

function errText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.slice(0, 500);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  const body = await req.json().catch(() => ({}));
  const mode = body?.mode === "test" ? "test" : body?.mode === "detail" ? "detail" : body?.mode === "pdf" ? "pdf" : "sync";
  let tenantId = String(body?.tenant_id ?? "");

  // who: the hourly job / eta_sync_now (x-cron-secret) — or, for «اختبار الاتصال» only, the signed-in owner / admin
  const cron = req.headers.get("x-cron-secret") ?? "";
  let viaCron = false;
  if (cron.length >= 16) {
    const { data: tok } = await admin.from("system_cron_tokens").select("token").eq("name", "eta-sync").maybeSingle();
    viaCron = !!tok?.token && tok.token === cron;
  }
  if (!viaCron) {
    if (mode === "sync") return json({ error: "Unauthorized" }, 401);
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Unauthorized" }, 401);
    const authClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: claims } = await authClient.auth.getClaims(auth.replace("Bearer ", ""));
    const uid = claims?.claims?.sub as string | undefined;
    if (!uid) return json({ error: "Unauthorized" }, 401);
    const { data: roles } = await admin.from("user_roles").select("tenant_id").eq("user_id", uid).in("role", ["owner", "admin"]);
    const mine = [...new Set((roles ?? []).map((r: any) => r.tenant_id).filter(Boolean))] as string[];
    if (mine.length !== 1) return json({ error: "للمالك أو المدير فقط" }, 403);
    tenantId = mine[0];
  }
  if (!/^[0-9a-f-]{36}$/.test(tenantId)) return json({ error: "tenant_id مطلوب" }, 400);

  const { data: cred, error: credErr } = await admin.rpc("eta_credentials", { p_tenant: tenantId });
  if (credErr || !cred) return json({ ok: false, error: "احفظ Client ID و Client Secret الأول" }, mode === "test" ? 200 : 400);
  if (!cred.client_id || !cred.client_secret) return json({ ok: false, error: "احفظ Client ID و Client Secret الأول" });
  if (mode === "sync" && !cred.enabled) return json({ ok: true, skipped: "disabled" });
  const host = HOSTS[(cred.env === "preprod" ? "preprod" : "prod") as keyof typeof HOSTS];

  const getToken = async (): Promise<string> => {
    const form = new URLSearchParams({
      grant_type: "client_credentials", client_id: cred.client_id, client_secret: cred.client_secret, scope: "InvoicingAPI",
    });
    let tr: Response;
    try {
      tr = await fetch(`${host.id}/connect/token`, {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form,
      });
    } catch {
      throw new Error("تعذّر الوصول إلى خادم الضرائب الآن — حاول مرة أخرى بعد قليل");
    }
    if (!tr.ok) {
      const t = await tr.text().catch(() => "");
      throw new Error(tr.status === 400 || tr.status === 401
        ? `Client ID أو Client Secret خطأ، أو النظام غير متسجّل في بيئة «${cred.env === "preprod" ? "التجريبية" : "الحقيقية"}» على البوابة`
        : `ردّ خادم الضرائب بـ ${tr.status}: ${t.slice(0, 200)}`);
    }
    const t = (await tr.json())?.access_token as string;
    if (!t) throw new Error("لم يُرجع خادم الضرائب مفتاح دخول");
    return t;
  };

  if (mode === "detail") {
    const docUuid = String(body?.uuid ?? "");
    if (!/^[A-Za-z0-9]{10,40}$/.test(docUuid)) return json({ ok: false, error: "رقم الفاتورة خطأ" }, 400);
    const { data: own } = await admin.from("eta_documents").select("id").eq("tenant_id", tenantId).eq("eta_uuid", docUuid).maybeSingle();
    if (!own) return json({ ok: false, error: "الفاتورة غير موجودة" }, 404);
    try {
      const accessToken = await getToken();
      const r = await fetch(`${host.api}/api/v1.0/documents/${docUuid}/raw`, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      });
      if (!r.ok) throw new Error(`منظومة الضرائب أعادت ${r.status} وهي تجلب تفاصيل الفاتورة`);
      const raw = await r.json();
      let doc = raw?.document ?? raw;
      if (typeof doc === "string") { try { doc = JSON.parse(doc); } catch { /* keep the text */ } }
      const detail = { document: doc, validation: raw?.validationResults?.status ?? null };
      await admin.rpc("eta_save_detail", { p_tenant: tenantId, p_uuid: docUuid, p_detail: detail });
      return json({ ok: true, detail });
    } catch (e) {
      return json({ ok: false, error: errText(e) });
    }
  }

  if (mode === "pdf") {
    // the official printout, exactly as the portal gives it (owner 2026-11-27 «نفس ال PDF اللي علي المنصة»)
    const uuids = (Array.isArray(body?.uuids) ? body.uuids : [body?.uuid]).map((u: unknown) => String(u ?? ""));
    if (!uuids.length || uuids.length > 5 || uuids.some((u: string) => !/^[A-Za-z0-9]{10,40}$/.test(u))) {
      return json({ ok: false, error: "أرسل من 1 إلى 5 فواتير في المرة" }, 400);
    }
    const lang = body?.lang === "en" ? "en" : "ar";
    const { data: own } = await admin.from("eta_documents").select("eta_uuid").eq("tenant_id", tenantId).in("eta_uuid", uuids);
    const mine = new Set((own ?? []).map((r: any) => r.eta_uuid));
    let accessToken: string;
    try { accessToken = await getToken(); } catch (e) { return json({ ok: false, error: errText(e) }); }
    const toB64 = (bytes: Uint8Array) => {
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    };
    const files: { uuid: string; ok: boolean; pdf?: string; size?: number; error?: string }[] = [];
    for (let i = 0; i < uuids.length; i++) {
      const u = uuids[i];
      if (!mine.has(u)) { files.push({ uuid: u, ok: false, error: "الفاتورة غير موجودة لديك" }); continue; }
      if (i > 0) await sleep(1000);
      try {
        let r: Response | null = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          r = await fetch(`${host.api}/api/v1.0/documents/${u}/pdf`, {
            headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/pdf", "Accept-Language": lang },
          });
          if ((r.status !== 429 && r.status < 500) || attempt === 1) break;
          const wait = Math.min(10, Number(r.headers.get("Retry-After")) || 3);
          await sleep(wait * 1000);
        }
        if (!r!.ok) {
          throw new Error(r!.status === 404 ? "لم تجد المنظومة ملف هذه الفاتورة"
            : r!.status === 403 ? "النظام ليس له صلاحية تحميل هذه الفاتورة على البوابة"
            : r!.status === 429 ? "المنظومة مشغولة — حاول مرة أخرى بعد دقيقة"
            : `منظومة الضرائب أعادت ${r!.status} وهي تجلب الـ PDF`);
        }
        const bytes = new Uint8Array(await r!.arrayBuffer());
        if (bytes.length < 5 || String.fromCharCode(...bytes.subarray(0, 4)) !== "%PDF") throw new Error("أعادت المنظومة ملفًا ليس PDF");
        files.push({ uuid: u, ok: true, pdf: toB64(bytes), size: bytes.length });
      } catch (e) {
        files.push({ uuid: u, ok: false, error: errText(e) });
      }
    }
    return json({ ok: true, files });
  }

  if (mode === "test") {
    let ok = false; let msg: string | null = null; let sample = 0;
    try {
      const accessToken = await getToken();
      const q = new URLSearchParams({ direction: "Received", pageSize: "10",
        issueDateFrom: new Date(Date.now() - 30 * DAY).toISOString(), issueDateTo: new Date().toISOString() });
      const r = await fetch(`${host.api}/api/v1.0/documents/search?${q}`, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      });
      if (r.status === 403) throw new Error("نجح الدخول لكن النظام ليس له صلاحية قراءة الفواتير — راجع صلاحيات نظام الـ ERP على البوابة");
      if (!r.ok) throw new Error(`ردّ البحث في الفواتير بـ ${r.status}`);
      const page = await r.json();
      sample = (page?.result ?? []).length;
      ok = true;
    } catch (e) {
      msg = errText(e);
    }
    await admin.rpc("eta_record_test", { p_tenant: tenantId, p_ok: ok, p_error: msg });
    return json({ ok, error: msg ?? undefined, sample });
  }

  const docs: unknown[] = [];
  let until: string | null = null;
  let failure: string | null = null;
  try {
    const accessToken = await getToken();

    // ---- windows ----
    const now = Date.now();
    const from = cred.synced_until
      ? new Date(cred.synced_until).getTime() - OVERLAP_DAYS * DAY
      : now - FIRST_SYNC_DAYS * DAY;
    let requests = 0;
    let reachedEnd = true;
    for (let wStart = from; wStart < now; wStart += 30 * DAY) {
      const wEnd = Math.min(wStart + 30 * DAY - 1000, now);
      let cont: string | null = null;
      for (;;) {
        if (requests >= MAX_REQUESTS) { reachedEnd = false; break; }
        if (requests > 0) await sleep(SPACING_MS);
        requests++;
        const q = new URLSearchParams({
          direction: "Received",
          issueDateFrom: new Date(wStart).toISOString(),
          issueDateTo: new Date(wEnd).toISOString(),
          pageSize: "100",
        });
        if (cont) q.set("continuationToken", cont);
        const r = await fetch(`${host.api}/api/v1.0/documents/search?${q}`, {
          headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        });
        if (r.status === 429) { await sleep(10_000); continue; }
        if (!r.ok) throw new Error(`ETA search ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
        const page = await r.json();
        for (const d of page?.result ?? []) docs.push(d);
        cont = page?.metadata?.continuationToken ?? null;
        if (!cont || cont === "EndofResultSet" || !(page?.result?.length)) break;
      }
      if (!reachedEnd) {
        until = new Date(wStart).toISOString(); // the next run starts again from this window
        break;
      }
    }
    if (reachedEnd) until = new Date(now).toISOString();
  } catch (e) {
    failure = errText(e);
  }

  const { data: res, error: ingErr } = await admin.rpc("eta_ingest", {
    p_tenant: tenantId, p_docs: docs, p_until: failure ? null : until, p_error: failure,
  });
  if (ingErr) return json({ ok: false, error: ingErr.message }, 500);
  return json({ ok: !failure, fetched: docs.length, ...(res ?? {}), error: failure ?? undefined });
});

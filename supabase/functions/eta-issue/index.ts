// «الإصدار للمنظومة» (migration 0326, owner 2026-12-04): SENDS e-receipts (B2C) and e-invoices (B2B) to the Egyptian tax
// system. Nothing here touches a document, a till row or the books — it only reads public._eta_doc_source and writes the
// outcome through eta_issue_report.
//  * pg_cron «eta-issue-tick» → eta_issue_tick → nizam_cron_call('eta-issue', {tenant_id}) (x-cron-secret 'eta-issue'):
//    sends what is queued, asks the ETA about what was submitted.
//  * Receipts: one POS login per POS (client id / secret of the POS + posserial / pososversion / posmodelframework /
//    presharedkey headers), one receipt per submission in issue order, each chained to the POS's previous receipt
//    (previousUUID). A refused one stops that POS's chain until the owner fixes it («أعد المحاولة»).
//  * Invoices: built and serialized here, signed by the issuer — the USB agent (x-agent-token: modes agent-pull /
//    agent-push) or the online HSM (POST hsm_url with the company's key) — then submitted with the ERP credentials saved
//    in «الربط مع الفاتورة الإلكترونية» (eta_credentials).
//  * The owner may test a POS login (mode test-pos) and the HSM (mode test-hsm) from the settings page.
import { createClient } from "npm:@supabase/supabase-js@2";
import { buildReceipt, etaProblems, type EtaSource } from "../_shared/eta/receipt.ts";
import { buildInvoiceDocument, invoiceSigningInput, signedInvoice } from "../_shared/eta/invoice.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret, x-agent-token",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const HOSTS = {
  prod: { id: "https://id.eta.gov.eg", api: "https://api.invoicing.eta.gov.eg" },
  preprod: { id: "https://id.preprod.eta.gov.eg", api: "https://api.preprod.invoicing.eta.gov.eg" },
} as const;
const hostOf = (env: string) => HOSTS[(env === "prod" ? "prod" : "preprod") as keyof typeof HOSTS];
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

type Report = Record<string, unknown> & { id: string; status: string };

/** an ETA error object → one Arabic-led line the owner can read */
function etaErrorText(err: any): string {
  if (!err) return "رفضت المنظومة المستند";
  const parts: string[] = [];
  const walk = (e: any) => {
    if (!e) return;
    const m = [e.message, e.propertyPath ?? e.target].filter(Boolean).join(" — ");
    if (m) parts.push(m);
    (e.details ?? []).forEach(walk);
  };
  walk(err);
  return ("رفضت المنظومة المستند: " + parts.slice(0, 6).join(" | ")).slice(0, 600);
}

async function fetchT(url: string, init: RequestInit, ms = 25000): Promise<Response> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...init, signal: ac.signal }); } finally { clearTimeout(t); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const body = await req.json().catch(() => ({}));
  const mode = String(body?.mode ?? "process");

  // --- the USB signing agent ----------------------------------------------------------------------------------------
  const agentToken = req.headers.get("x-agent-token") ?? "";
  if (agentToken) {
    const { data: tenant } = await admin.rpc("eta_agent_check", { p_token: agentToken });
    if (!tenant) return json({ ok: false, error: "رمز برنامج التوقيع غير صحيح — أنشئ رمزاً جديداً من الإعدادات" }, 401);
    if (mode === "agent-pull") {
      const { data, error } = await admin.rpc("eta_sign_pull", { p_tenant: tenant });
      if (error) return json({ ok: false, error: error.message }, 500);
      return json({ ok: true, items: data ?? [] });
    }
    if (mode === "agent-push") {
      const { data, error } = await admin.rpc("eta_sign_push", {
        p_tenant: tenant, p_id: String(body?.id ?? ""), p_signature: String(body?.signature ?? ""), p_error: body?.error ? String(body.error) : null,
      });
      if (error) return json({ ok: false, error: error.message }, 400);
      return json({ ok: !!data });
    }
    return json({ ok: false, error: "unknown mode" }, 400);
  }

  // --- who: the scheduler, or the owner for the tests --------------------------------------------------------------
  let tenantId = String(body?.tenant_id ?? "");
  let viaCron = false;
  const cron = req.headers.get("x-cron-secret") ?? "";
  if (cron.length >= 16) {
    const { data: tok } = await admin.from("system_cron_tokens").select("token").eq("name", "eta-issue").maybeSingle();
    viaCron = !!tok?.token && tok.token === cron;
  }
  if (!viaCron) {
    if (mode === "process") return json({ error: "Unauthorized" }, 401);
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Unauthorized" }, 401);
    const authClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: claims } = await authClient.auth.getClaims(auth.replace("Bearer ", ""));
    const uid = claims?.claims?.sub as string | undefined;
    if (!uid) return json({ error: "Unauthorized" }, 401);
    const { data: roles } = await admin.from("user_roles").select("tenant_id").eq("user_id", uid).eq("role", "owner");
    const mine = [...new Set((roles ?? []).map((r: any) => r.tenant_id).filter(Boolean))] as string[];
    if (mine.length !== 1) return json({ error: "لصاحب الشركة فقط" }, 403);
    tenantId = mine[0];
  }
  if (!/^[0-9a-f-]{36}$/.test(tenantId)) return json({ error: "tenant_id مطلوب" }, 400);

  const { data: settings } = await admin.from("eta_issue_settings").select("*").eq("tenant_id", tenantId).maybeSingle();
  if (!settings) return json({ ok: false, error: "إعدادات الإصدار غير محفوظة" });
  const host = hostOf(settings.env);

  // POS login, cached per run
  const posTokens = new Map<string, { token: string; cred: any }>();
  const posLogin = async (posId: string, force = false) => {
    if (!force && posTokens.has(posId)) return posTokens.get(posId)!;
    const { data: cred } = await admin.rpc("eta_pos_credentials", { p_pos: posId });
    if (!cred?.client_id || !cred?.client_secret) throw new Error("نقطة البيع بلا Client ID أو Client Secret — أكملها في الإعدادات");
    const headers: Record<string, string> = {
      "Content-Type": "application/x-www-form-urlencoded", posserial: cred.serial, pososversion: cred.os_version || "os",
      posmodelframework: cred.model_framework || "1",
    };
    if (cred.preshared_key) headers.presharedkey = cred.preshared_key;
    let r: Response;
    try {
      r = await fetchT(`${host.id}/connect/token`, {
        method: "POST", headers,
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: cred.client_id, client_secret: cred.client_secret }),
      });
    } catch { throw new Error("تعذّر الوصول إلى خادم الضرائب الآن"); }
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      let code = ""; try { code = JSON.parse(t)?.error ?? ""; } catch { /* text */ }
      const why: Record<string, string> = {
        invalid_posserial: "الرقم التسلسلي لنقطة البيع غير مطابق لما على البوابة",
        invalid_pososversion: "إصدار نظام نقطة البيع غير مطابق لما على البوابة",
        invalid_presharedkey: "المفتاح المشترك (Pre-shared key) غير صحيح",
        unauthorized_client: "Client ID أو Client Secret لنقطة البيع خطأ، أو الشركة ليس لها صلاحية الإيصال (B2C)",
        invalid_client: "Client ID أو Client Secret لنقطة البيع خطأ",
      };
      throw new Error(why[code] ?? `ردّ خادم الضرائب بـ ${r.status}: ${t.slice(0, 200)}`);
    }
    const token = (await r.json())?.access_token as string;
    if (!token) throw new Error("لم يُرجع خادم الضرائب مفتاح دخول");
    const v = { token, cred };
    posTokens.set(posId, v);
    return v;
  };

  // ERP login (invoices) with the receive-side connection
  let erp: { token: string; host: (typeof HOSTS)[keyof typeof HOSTS] } | null = null;
  const erpLogin = async () => {
    if (erp) return erp;
    const { data: cred } = await admin.rpc("eta_credentials", { p_tenant: tenantId });
    if (!cred?.client_id || !cred?.client_secret) throw new Error("اربط حساب الشركة في «الربط مع الفاتورة الإلكترونية» أولاً");
    const h = hostOf(cred.env);
    const r = await fetchT(`${h.id}/connect/token`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: cred.client_id, client_secret: cred.client_secret, scope: "InvoicingAPI" }),
    });
    if (!r.ok) throw new Error("Client ID أو Client Secret للشركة خطأ (الربط مع الفاتورة الإلكترونية)");
    erp = { token: (await r.json())?.access_token, host: h };
    return erp;
  };

  const hsmSign = async (serialized: string, sha256: string, id: string): Promise<string> => {
    const { data: h } = await admin.rpc("eta_hsm_credentials", { p_tenant: tenantId });
    if (!h?.url) throw new Error("عنوان جهاز التوقيع غير مسجل في الإعدادات");
    const bytes = new TextEncoder().encode(serialized);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const b64 = btoa(bin);
    const r = await fetchT(h.url, {
      method: "POST", headers: { "Content-Type": "application/json", ...(h.secret ? { Authorization: `Bearer ${h.secret}` } : {}) },
      body: JSON.stringify({ id, data_base64: b64, sha256 }),
    }, 30000);
    if (!r.ok) throw new Error(`جهاز التوقيع ردّ بـ ${r.status}`);
    const sig = (await r.json().catch(() => ({})))?.signature as string;
    if (!sig || sig.length < 100) throw new Error("جهاز التوقيع لم يُرجع توقيعاً صالحاً");
    return sig;
  };

  // --- owner tests -----------------------------------------------------------------------------------------------------
  if (mode === "test-pos") {
    const posId = String(body?.pos_id ?? "");
    const { data: own } = await admin.from("eta_pos").select("id").eq("id", posId).eq("tenant_id", tenantId).maybeSingle();
    if (!own) return json({ ok: false, error: "نقطة البيع غير موجودة" }, 404);
    try {
      await posLogin(posId, true);
      await admin.rpc("eta_pos_test_result", { p_pos: posId, p_ok: true, p_error: null });
      return json({ ok: true });
    } catch (e) {
      await admin.rpc("eta_pos_test_result", { p_pos: posId, p_ok: false, p_error: errText(e) });
      return json({ ok: false, error: errText(e) });
    }
  }
  if (mode === "test-hsm") {
    try {
      const sig = await hsmSign("\"TEST\"\"1\"", "test", "test");
      return json({ ok: true, length: sig.length });
    } catch (e) { return json({ ok: false, error: errText(e) }); }
  }
  if (mode !== "process") return json({ ok: false, error: "unknown mode" }, 400);

  // --- the scheduled run ---------------------------------------------------------------------------------------------
  const reports: Report[] = [];
  const flush = async () => {
    if (!reports.length) return;
    const batch = reports.splice(0, reports.length);
    const { error } = await admin.rpc("eta_issue_report", { p_items: batch });
    if (error) console.error("eta_issue_report", error.message);
  };
  let runError: string | null = null;
  try {
    const { data: claimed, error: cErr } = await admin.rpc("eta_issue_claim", { p_tenant: tenantId, p_limit: 20 });
    if (cErr) throw new Error(cErr.message);
    const items = (claimed ?? []) as { outbox: string; status: string; payload: any; serialized: string | null; signature: string | null; source: EtaSource }[];

    // receipts, by POS, in issue order
    const byPos = new Map<string, typeof items>();
    for (const it of items.filter((i) => i.source.kind === "receipt" || i.source.kind === "return_receipt")) {
      const k = it.source.pos?.id ?? "none";
      byPos.set(k, [...(byPos.get(k) ?? []), it]);
    }
    for (const [posId, list] of byPos) {
      if (posId === "none") {
        for (const it of list) reports.push({ id: it.outbox, status: "error", reason: "لا توجد نقطة بيع مسجلة لهذا الفرع", errors: null });
        continue;
      }
      let login: { token: string; cred: any };
      try { login = await posLogin(posId); } catch (e) {
        for (const it of list) reports.push({ id: it.outbox, status: "queued", reason: errText(e), retry_in_s: 300 });
        continue;
      }
      let previous: string = login.cred.last_uuid ?? "";
      let stop = false;
      for (const it of list) {
        if (stop) { reports.push({ id: it.outbox, status: "queued", retry_in_s: 60 }); continue; }
        const problems = etaProblems(it.source);
        if (problems.length) { reports.push({ id: it.outbox, status: "error", reason: problems.join(" — "), errors: problems }); continue; }
        const { receipt, uuid } = await buildReceipt(it.source, previous);
        const send = async (withSig: boolean) => fetchT(`${host.api}/api/v1/receiptsubmissions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${login.token}`, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(withSig ? { receipts: [receipt], signatures: [{ signatureType: "I", value: "" }] } : { receipts: [receipt] }),
        });
        let r = await send(false);
        if (r.status === 401) { login = await posLogin(posId, true); r = await send(false); }
        let txt = await r.text().catch(() => "");
        if (r.status === 400 && /signature/i.test(txt)) { r = await send(true); txt = await r.text().catch(() => ""); }
        let res: any = null; try { res = JSON.parse(txt); } catch { /* text */ }
        if (r.status === 202 || r.status === 200) {
          const acc = (res?.acceptedDocuments ?? [])[0];
          const rej = (res?.rejectedDocuments ?? [])[0];
          if (acc) {
            previous = acc.uuid ?? uuid;
            reports.push({ id: it.outbox, status: "submitted", uuid: acc.uuid ?? uuid, previous_uuid: (receipt.header as any).previousUUID,
              long_id: acc.longId ?? null, submission_uuid: res?.submissionUUID ?? res?.submissionId ?? null, payload: receipt,
              reason: null, errors: null, pos_id: posId, pos_last_uuid: previous });
          } else {
            stop = true;
            reports.push({ id: it.outbox, status: "rejected", uuid, payload: receipt, reason: etaErrorText(rej?.error), errors: rej ?? res });
          }
        } else if (r.status === 429 || r.status >= 500 || r.status === 422) {
          stop = true;
          const wait = Number(r.headers.get("Retry-After") ?? "") || 120;
          reports.push({ id: it.outbox, status: "queued", reason: `المنظومة مشغولة (${r.status}) — سيُعاد الإرسال تلقائياً`, retry_in_s: wait });
        } else {
          stop = true;
          reports.push({ id: it.outbox, status: "rejected", uuid, payload: receipt, reason: etaErrorText(res?.error ?? { message: `${r.status} ${txt.slice(0, 200)}` }), errors: res });
        }
        await sleep(300);
      }
    }

    // invoices / credit notes
    for (const it of items.filter((i) => i.source.kind === "invoice" || i.source.kind === "credit_note")) {
      try {
        let doc: Record<string, unknown>;
        let signature: string | null = null;
        if (it.status === "signed" && it.payload && it.signature) {
          doc = it.payload; signature = it.signature;
        } else {
          const problems = etaProblems(it.source);
          if (problems.length) { reports.push({ id: it.outbox, status: "error", reason: problems.join(" — "), errors: problems }); continue; }
          doc = buildInvoiceDocument(it.source);
          const { serialized, sha256 } = await invoiceSigningInput(doc);
          if (settings.signing_mode === "hsm") {
            signature = await hsmSign(serialized, sha256, it.outbox);
          } else {
            // the USB agent on the company's PC signs it, then the next run submits it
            reports.push({ id: it.outbox, status: "signing", payload: doc, serialized, reason: "بانتظار برنامج التوقيع (الفلاشة)" });
            continue;
          }
        }
        const e = await erpLogin();
        const r = await fetchT(`${e.host.api}/api/v1.0/documentsubmissions`, {
          method: "POST", headers: { Authorization: `Bearer ${e.token}`, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ documents: [signedInvoice(doc, signature!)] }),
        });
        const txt = await r.text().catch(() => "");
        let res: any = null; try { res = JSON.parse(txt); } catch { /* text */ }
        const acc = (res?.acceptedDocuments ?? [])[0];
        const rej = (res?.rejectedDocuments ?? [])[0];
        if ((r.status === 202 || r.status === 200) && acc) {
          reports.push({ id: it.outbox, status: "submitted", uuid: acc.uuid, long_id: acc.longId ?? null,
            submission_uuid: res?.submissionId ?? res?.submissionUUID ?? null, payload: doc, signature, reason: null, errors: null });
        } else if (r.status === 429 || r.status >= 500) {
          reports.push({ id: it.outbox, status: "signed", payload: doc, signature, reason: `المنظومة مشغولة (${r.status})`, retry_in_s: 120 });
        } else {
          reports.push({ id: it.outbox, status: "rejected", payload: doc, signature, reason: etaErrorText(rej?.error ?? res?.error), errors: rej ?? res });
        }
      } catch (e) {
        reports.push({ id: it.outbox, status: it.status === "signed" ? "signed" : "queued", reason: errText(e), retry_in_s: 300 });
      }
    }
    await flush();

    // what the ETA has decided about earlier submissions
    const { data: pending } = await admin.rpc("eta_issue_pending", { p_tenant: tenantId, p_limit: 40 });
    for (const p of (pending ?? []) as { id: string; kind: string; uuid: string; pos_id: string | null }[]) {
      try {
        let r: Response;
        if (p.kind === "receipt" || p.kind === "return_receipt") {
          if (!p.pos_id) continue;
          const login = await posLogin(p.pos_id);
          r = await fetchT(`${host.api}/api/v1/receipts/${p.uuid}/raw`, { headers: { Authorization: `Bearer ${login.token}`, Accept: "application/json" } });
        } else {
          const e = await erpLogin();
          r = await fetchT(`${e.host.api}/api/v1.0/documents/${p.uuid}/details`, { headers: { Authorization: `Bearer ${e.token}`, Accept: "application/json" } });
        }
        if (r.status === 404) continue;
        if (!r.ok) continue;
        const res = await r.json().catch(() => null);
        const st = String(res?.status ?? res?.receipt?.status ?? res?.documentStatus ?? "").toLowerCase();
        if (st === "valid") reports.push({ id: p.id, status: "valid", reason: null });
        else if (st === "invalid" || st === "rejected") {
          const steps = res?.validationResults?.validationSteps ?? res?.receipt?.validationResults?.validationSteps ?? [];
          const bad = steps.filter((s: any) => String(s?.status).toLowerCase() === "invalid").map((s: any) => s?.error ?? s);
          reports.push({ id: p.id, status: st === "rejected" ? "rejected" : "invalid", reason: etaErrorText(bad[0] ?? { message: "مستند غير صالح" }), errors: bad });
        }
        await sleep(250);
      } catch { /* try again next run */ }
    }
    await flush();
  } catch (e) {
    runError = errText(e);
  }
  await admin.from("eta_issue_settings").update({ last_error: runError, last_tick_at: new Date().toISOString() }).eq("tenant_id", tenantId);
  return json({ ok: !runError, error: runError });
});

// «اربط Google Drive» in one step (migration 0309, owner 2026-11-30 «الربط سهل على العميل من خطوة واحدة», every company).
//   POST {action: "start"}       (company owner) → { url } of Google's consent screen
//   GET  ?code=…&state=…         Google sends the owner back here → token kept, folder made, browser back to the app
//   POST {action: "disconnect"}  (company owner) → access revoked, link removed (files on Drive stay his)
// verify_jwt is OFF (Google's redirect has no JWT): the POST actions check the owner's JWT themselves, the callback
// trusts only a one-time `state` (15 min) that a signed-in owner created.
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  DRIVE_SCOPE, callbackUrl, createFolder, emailFromIdToken, exchangeCode, oauthClient, revokeToken,
} from "../_shared/googleDrive.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function back(returnUrl: string, result: "connected" | "error", message?: string): Response {
  const u = new URL(returnUrl);
  u.searchParams.set("drive", result);
  if (message) u.searchParams.set("drive_msg", message.slice(0, 200));
  return new Response(null, { status: 302, headers: { Location: u.toString() } });
}

function safeReturnUrl(raw: unknown, origin: string | null): string | null {
  try {
    const u = new URL(String(raw ?? ""));
    if (u.protocol !== "https:" && !(u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return null;
    if (origin && new URL(origin).origin !== u.origin) return null; // only back to the page that asked
    u.searchParams.delete("drive");
    u.searchParams.delete("drive_msg");
    return u.toString();
  } catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  // ------------------------------------------------------------ Google comes back here
  if (req.method === "GET") {
    const q = new URL(req.url).searchParams;
    const state = q.get("state") ?? "";
    const { data: st } = await admin.from("drive_oauth_states").select("*").eq("state", state).maybeSingle();
    if (!st) return new Response("انتهت صلاحية الرابط — ارجع إلى النظام واضغط «اربط Google Drive» مرة أخرى", { status: 400 });
    await admin.from("drive_oauth_states").delete().eq("state", state);
    if (Date.now() - Date.parse(st.created_at) > 15 * 60_000) return back(st.return_url, "error", "انتهت صلاحية الرابط — اضغط «اربط Google Drive» مرة أخرى");
    if (q.get("error")) return back(st.return_url, "error", q.get("error") === "access_denied" ? "أُلغي الربط من Google — لم يتغير شيء" : `Google: ${q.get("error")}`);
    try {
      const tok = await exchangeCode(q.get("code") ?? "");
      if (!tok.refresh_token) return back(st.return_url, "error", "لم يُرجع Google إذنًا دائمًا — حاول مرة أخرى");
      const email = emailFromIdToken(tok.id_token);
      const { data: tenant } = await admin.from("tenants").select("name").eq("id", st.tenant_id).maybeSingle();
      const folderName = `Nizam — ${tenant?.name ?? "الشركة"}`;
      const folderId = await createFolder(tok.access_token, folderName);
      const { error: e1 } = await admin.from("backup_drive_tokens").upsert({
        tenant_id: st.tenant_id, refresh_token: tok.refresh_token, google_email: email,
        connected_at: new Date().toISOString(), connected_by: st.user_id,
      }, { onConflict: "tenant_id" });
      if (e1) throw e1;
      const { error: e2 } = await admin.from("backup_settings").upsert({
        tenant_id: st.tenant_id, drive_connected: true, drive_folder_id: folderId, drive_folder_name: folderName,
        drive_email: email, drive_connected_at: new Date().toISOString(), drive_file_id: null, last_error: null,
      }, { onConflict: "tenant_id" });
      if (e2) throw e2;
      return back(st.return_url, "connected");
    } catch (e: any) {
      return back(st.return_url, "error", e?.message ?? String(e));
    }
  }

  // ------------------------------------------------------------ the owner's buttons
  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Unauthorized" }, 401);
    const authClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: claims } = await authClient.auth.getClaims(auth.replace("Bearer ", ""));
    const uid = claims?.claims?.sub as string | undefined;
    if (!uid) return json({ error: "Unauthorized" }, 401);
    const { data: roles } = await admin.from("user_roles").select("tenant_id").eq("user_id", uid).eq("role", "owner");
    const { data: prof } = await admin.from("profiles").select("tenant_id").eq("id", uid).maybeSingle();
    const tenantId = prof?.tenant_id as string | undefined;
    if (!tenantId || !(roles ?? []).some((r: any) => r.tenant_id === tenantId)) {
      return json({ error: "ربط Google Drive لصاحب الشركة فقط" }, 403);
    }
    const body = await req.json().catch(() => ({}));

    if (body?.action === "start") {
      const c = oauthClient();
      if (!c) return json({ error: "setup", message: "ربط Google Drive غير مُجهَّز على المنصة بعد — على صاحب المنصة إضافة بيانات تطبيق Google مرة واحدة" }, 200);
      const returnUrl = safeReturnUrl(body?.return_url, req.headers.get("Origin"));
      if (!returnUrl) return json({ error: "رابط الرجوع غير مقبول" }, 400);
      const state = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
      const { error } = await admin.from("drive_oauth_states").insert({ state, tenant_id: tenantId, user_id: uid, return_url: returnUrl });
      if (error) throw error;
      const g = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      g.searchParams.set("client_id", c.id);
      g.searchParams.set("redirect_uri", callbackUrl());
      g.searchParams.set("response_type", "code");
      g.searchParams.set("scope", `openid email ${DRIVE_SCOPE}`);
      g.searchParams.set("access_type", "offline");
      g.searchParams.set("prompt", "consent");
      g.searchParams.set("include_granted_scopes", "true");
      g.searchParams.set("state", state);
      return json({ url: g.toString() });
    }

    if (body?.action === "disconnect") {
      const { data: tok } = await admin.from("backup_drive_tokens").select("refresh_token").eq("tenant_id", tenantId).maybeSingle();
      if (tok?.refresh_token) await revokeToken(tok.refresh_token);
      await admin.from("backup_drive_tokens").delete().eq("tenant_id", tenantId);
      await admin.from("backup_settings").update({ drive_connected: false, last_error: null }).eq("tenant_id", tenantId);
      return json({ ok: true });
    }

    return json({ error: "action غير معروف" }, 400);
  } catch (e: any) {
    return json({ error: e?.message ?? String(e) }, 500);
  }
});

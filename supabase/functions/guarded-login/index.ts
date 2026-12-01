// Sign-in door of the login screen (owner 2026-11-29): ONE field = email OR Egyptian mobile number + password.
//  * lockout: 7 wrong tries for one account from one address → that address is locked out of it for 15 minutes;
//    30 wrong tries from one address across accounts locks the address (login_lock_check / login_fail / login_ok).
//    The account-wide limit (25 from everywhere) is the Auth hook's (hook_password_verification_attempt).
//  * a number is turned into the account's email here on the server (login_resolve_phone), never in the browser.
//  * every failure answers the SAME sentence (no hint whether the email / number exists) — except a suspended
//    account or company, which gets a clear message (owner's choice), and only after the right password.
//  * old accounts still go through employee-signin / partner-signin as before.

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const BAD = "البريد الإلكتروني أو الرقم أو كلمة السر خطأ";
const STATE_TEXT: Record<string, string> = {
  suspended: "حسابك موقوف — تواصل مع الإدارة",
  company_suspended: "حساب الشركة موقوف — تواصل مع مسؤول النظام",
};
const minutesLeft = (until: string) => Math.max(1, Math.ceil((new Date(until).getTime() - Date.now()) / 60000));
const lockedAnswer = (until: string) => json({ ok: false, locked: true, retry_after_min: minutesLeft(until),
  error: `دخلت كلمة مرور خطأ كذا مرة — جرّب بعد ${minutesLeft(until)} دقيقة، أو تواصل مع مدير الشركة` });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const typed = String(body.email ?? body.login ?? "").trim().toLowerCase().slice(0, 200);
    const password = String(body.password ?? "");
    if (!typed || !password) return json({ ok: false, error: "اكتب البريد الإلكتروني أو رقم الموبايل وكلمة السر" });

    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const anon = () => createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "?";

    const isPhone = !typed.includes("@");
    let id = typed;
    if (isPhone) {
      const { data: n } = await admin.rpc("normalize_eg_phone", { p: typed });
      id = String(n || typed);
    }

    const { data: until, error: lockErr } = await admin.rpc("login_lock_check", { p_id: id, p_ip: ip });
    if (lockErr) throw lockErr;
    if (until) return lockedAnswer(until as string);

    const signIn = async (mail: string) => {
      const { data, error } = await anon().auth.signInWithPassword({ email: mail, password });
      if (error) {
        // the Auth hook refuses a suspended account with its own sentence
        const m = String(error.message ?? "");
        if (m.includes("موقوف")) return { refused: m };
        return null;
      }
      return data.session ? { session: data.session } : null;
    };
    const callFn = async (name: string, mail: string) => {
      const r = await fetch(`${url}/functions/v1/${name}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: anonKey, Authorization: `Bearer ${anonKey}` },
        body: JSON.stringify({ email: mail, password }),
      }).catch(() => null);
      const j = r ? await r.json().catch(() => null) : null;
      return j?.ok ? j : null;
    };

    let email = typed;
    if (isPhone) {
      const { data: e } = await admin.rpc("login_resolve_phone", { p_phone: typed });
      email = String(e ?? "");
    }
    let res = email ? await signIn(email) : null;
    if (!res && email) {
      const resolved = (await callFn("employee-signin", email)) ?? (await callFn("partner-signin", email));
      if (resolved?.email) res = await signIn(String(resolved.email));
    }

    if (res && "refused" in res) {
      await admin.rpc("login_ok", { p_id: id, p_ip: ip });
      return json({ ok: false, suspended: true, error: res.refused });
    }
    if (res && "session" in res) {
      const s = res.session;
      const { data: state } = await admin.rpc("login_account_state", { p_user: s.user.id });
      await admin.rpc("login_ok", { p_id: id, p_ip: ip });
      if (state && state !== "ok") {
        await admin.auth.admin.signOut(s.access_token).catch(() => null);
        return json({ ok: false, suspended: true, error: STATE_TEXT[String(state)] ?? STATE_TEXT.suspended });
      }
      return json({ ok: true, session: { access_token: s.access_token, refresh_token: s.refresh_token } });
    }
    const { data: f } = await admin.rpc("login_fail", { p_id: id, p_ip: ip });
    if (f?.locked_until) return lockedAnswer(f.locked_until as string);
    return json({ ok: false, error: BAD });
  } catch (e) {
    console.error("guarded-login", e);
    return json({ ok: false, error: "حصل خطأ أثناء الدخول — حاول مرة أخرى" });
  }
});

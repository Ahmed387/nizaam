// «شريك بحساب» (owner 2026-11-29): gives an EXISTING partner (equity_partners row, made by save_partner) a sign-in
// account. Company owner only. One account form for everybody: email required (stored lower-case), password
// (8+ with a letter and a digit), sign-in mobile optional (profiles.login_phone, unique). The account sees the partner
// portal only (role partner; the viewer role is added by trigger). One audit row (partner_account_create).
// A new Auth user made here is removed again if any later step fails. An email that already has an account is
// refused — that person is added through «موظف موجود» instead.

import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";

const reply = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const fail = (error: string) => reply({ error });
const friendlyAuthError = (raw?: string | null) => {
  const m = String(raw ?? "").toLowerCase();
  if (m.includes("weak") || m.includes("pwned") || m.includes("easy to guess")) return "كلمة السر ضعيفة — اختر كلمة أقوى فيها حروف وأرقام";
  if (m.includes("already")) return "هذا البريد الإلكتروني لديه حساب بالفعل";
  if (m.includes("invalid email")) return "اكتب بريد إلكتروني صحيح";
  if (m.includes("rate limit") || m.includes("too many")) return "محاولات كثيرة — انتظر قليلاً وحاول مرة أخرى";
  return "حصل خطأ — حاول مرة أخرى";
};

function normalizeEgPhone(t: string): string {
  const d = (t ?? "").replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c)))
    .replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/\D/g, "");
  if (/^0020/.test(d) && d.length === 14) return "0" + d.slice(4);
  if (/^20/.test(d) && d.length === 12) return "0" + d.slice(2);
  if (/^1/.test(d) && d.length === 10) return "0" + d;
  return d;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return reply({ error: "Unauthorized" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

    const { data: claims, error: claimsErr } = await anon.auth.getClaims(authHeader.replace("Bearer ", ""));
    if (claimsErr || !claims?.claims) return reply({ error: "Unauthorized" }, 401);
    const callerId = claims.claims.sub as string;

    const { data: isOwner } = await admin.rpc("is_owner", { _user_id: callerId });
    let owner = !!isOwner;
    if (!owner) {
      const { data: roles } = await admin.from("user_roles").select("role").eq("user_id", callerId);
      owner = (roles ?? []).some((r: any) => r.role === "owner");
    }
    if (!owner) return fail("حساب الشريك يتم إنشاؤه من المالك فقط");

    const { data: me } = await admin.from("profiles").select("tenant_id, name").eq("id", callerId).maybeSingle();
    if (!me?.tenant_id) return fail("حسابك غير مربوط بشركة");
    const tenant = me.tenant_id as string;

    const body = await req.json().catch(() => ({}));
    const partnerId = String(body.partner_id ?? "");
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const phone = String(body.phone ?? "").trim() ? normalizeEgPhone(String(body.phone)) : "";

    const { data: partner } = await admin.from("equity_partners").select("id, name, tenant_id, employee_id")
      .eq("id", partnerId).maybeSingle();
    if (!partner || partner.tenant_id !== tenant) return fail("الشريك غير موجود");
    const { data: linked } = await admin.from("partner_users").select("id").eq("partner_id", partnerId).limit(1);
    if (linked?.length) return fail("هذا الشريك لديه حساب بالفعل");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("اكتب بريد إلكتروني صحيح");
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      return fail("كلمة السر يجب 8 حروف على الأقل وفيها حرف ورقم");
    }
    if (phone && !/^01[0-9]{9}$/.test(phone)) return fail("رقم الموبايل يجب يبقى 11 رقم ويبدأ بـ 01");
    if (phone) {
      const { data: taken } = await admin.from("profiles").select("id").eq("login_phone", phone).limit(1);
      if (taken?.length) return fail("هذا الرقم رقم دخول لحساب آخر");
    }

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { name: partner.name }, app_metadata: { tenant_id: tenant },
    });
    if (createErr || !created?.user) {
      const msg = String(createErr?.message ?? "").toLowerCase();
      if (msg.includes("already")) return fail("هذا البريد الإلكتروني لديه حساب بالفعل — لو صاحبه موظف لدينا اختر «موظف موجود»");
      return fail(friendlyAuthError(createErr?.message));
    }
    const userId = created.user.id;
    try {
      const { error: pErr } = await admin.from("profiles").upsert({
        id: userId, name: partner.name, tenant_id: tenant, is_active: true, login_phone: phone || null,
      });
      if (pErr) throw pErr;
      const { error: rErr } = await admin.from("user_roles").upsert({ user_id: userId, role: "partner", tenant_id: tenant }, { onConflict: "user_id,role" });
      if (rErr) throw rErr;
      const { error: lErr } = await admin.from("partner_users").insert({
        tenant_id: tenant, user_id: userId, partner_id: partnerId, is_active: true, created_by: callerId,
      });
      if (lErr) throw lErr;
      await admin.from("audit_log").insert({
        user_id: callerId, user_name: me.name ?? null, action: "partner_account_create", entity: "equity_partners",
        entity_id: partnerId, details: { name: partner.name, email, phone: phone || null }, tenant_id: tenant, source: "server",
      });
      return reply({ ok: true, user_id: userId, email });
    } catch (e) {
      await admin.auth.admin.deleteUser(userId).catch(() => {});
      return fail(friendlyAuthError((e as Error).message));
    }
  } catch (e) {
    console.error("partner-account", e);
    return reply({ error: "حصل خطأ — حاول مرة أخرى" }, 500);
  }
});

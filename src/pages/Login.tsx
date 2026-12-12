import { FieldTitle } from "@/components/forms/Field";
import { withAuthRetry, isNetworkError } from "@/lib/authRetry";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Loader2, Store, Eye, EyeOff } from "lucide-react";
import { loginKind, loginToSend } from "@/lib/loginInput";

const BAD_LOGIN = "البريد الإلكتروني أو الرقم أو كلمة السر خطأ";
const NET = "تعذر الاتصال بالخادم — تأكد من الإنترنت وحاول مرة أخرى";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);

  const { user, isAdmin, isSuperAdmin, branches, loading, hasRole, ctxReady, roles, can } = useAuth();
  const nav = useNavigate();

  useEffect(() => {
    if (loading || !user || !ctxReady) return;
    if (isSuperAdmin) nav("/super/dashboard", { replace: true });
    else if (isAdmin) nav("/admin/dashboard", { replace: true });
    else if (hasRole("partner")) nav("/partner/dashboard", { replace: true });
    else if (can("admin_home.view")) nav("/admin/dashboard", { replace: true });
    else if (can("admin_ask_me.view")) nav("/admin/ask-me", { replace: true });
    else if (can("admin_catalog.view")) nav("/admin/catalog", { replace: true });
    else if (can("admin_contacts.view")) nav("/admin/contacts", { replace: true });
    else if (can("admin_employees.view")) nav("/admin/employees", { replace: true });
    else if (can("admin_finance.view")) nav("/admin/finance", { replace: true });
    else if (can("admin_reports_hub.view")) nav("/admin/reports-hub", { replace: true });
    else if (branches[0]) nav(`/branch/${branches[0].id}/dashboard`, { replace: true });
    else if (roles.length > 0) nav("/admin/dashboard", { replace: true });
    else toast.error("حسابك غير مرتبط بأي فرع أو صلاحية — تواصل مع مدير الشركة");
  }, [user, isAdmin, isSuperAdmin, branches, loading, hasRole, nav, ctxReady, roles, can]);

  // ONE door (owner 2026-11-29): email OR mobile + password through `guarded-login` (lockout, number → email on the
  // server, one sentence for every failure, a clear «حسابك موقوف»). If that door can't be reached at all, an email
  // still signs in directly so the shops never stop; a number needs the server.
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const kind = loginKind(email);
    if (kind === "empty" || !password) return toast.error("اكتب البريد الإلكتروني أو رقم الموبايل وكلمة السر");
    if (kind === "bad") return toast.error("اكتب بريد إلكتروني صحيح أو رقم موبايل 11 رقم يبدأ بـ 01");
    const login = loginToSend(email);
    setBusy(true);
    try {
      const { data, error: fnErr } = await supabase.functions.invoke("guarded-login", { body: { email: login, password } });
      if (!fnErr && data) {
        if (!data.ok) { toast.error(data.error || BAD_LOGIN); return; }
        const { error: setErr } = await supabase.auth.setSession(data.session);
        if (setErr) { toast.error(isNetworkError(setErr) ? NET : BAD_LOGIN); return; }
        toast.success("تم تسجيل الدخول بنجاح");
        return;
      }
      // the door itself is unreachable → direct sign-in for an email only
      if (kind !== "email") { toast.error("الدخول بالرقم محتاج اتصال بالسيرفر — حاول مرة أخرى أو ادخل بالبريد الإلكتروني"); return; }
      const { error } = await withAuthRetry(() => supabase.auth.signInWithPassword({ email: login, password }));
      if (!error) { toast.success("تم تسجيل الدخول بنجاح"); return; }
      if (isNetworkError(error)) { toast.error(NET); return; }
      toast.error(String(error.message ?? "").includes("موقوف") ? String(error.message) : BAD_LOGIN);
    } catch (err: any) {
      toast.error(isNetworkError(err) ? NET : "حصل خطأ أثناء الدخول — حاول مرة أخرى");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 relative overflow-hidden bg-background">
      <Helmet>
        <title>تسجيل الدخول | Nizam</title>
        <meta name="description" content="ادخل إلى حساب Nizam لإدارة المتاجر متعددة الفروع: مبيعات، مخزون، خزينة، موظفين وتقارير في مكان واحد." />
        <link rel="canonical" href="https://nizaam.lovable.app/login" />
        <meta property="og:title" content="تسجيل الدخول | Nizam" />
        <meta property="og:url" content="https://nizaam.lovable.app/login" />
        <meta property="og:description" content="ادخل إلى حساب Nizam لإدارة المتاجر متعددة الفروع." />
      </Helmet>
      <div className="absolute inset-0 opacity-30 pointer-events-none">
        <div className="absolute top-1/4 right-1/4 w-96 h-96 rounded-full blur-3xl gradient-primary" />
        <div className="absolute bottom-1/4 left-1/4 w-96 h-96 rounded-full blur-3xl bg-secondary/40" />
      </div>

      <div className="relative w-full max-w-md card-elevated p-8">
        <div className="flex flex-col items-center mb-6">
          <div className="w-16 h-16 rounded-2xl gradient-primary flex items-center justify-center mb-4 shadow-lg">
            <Store className="w-9 h-9 text-white" />
          </div>
          <h1 className="text-3xl font-extrabold gradient-text">Nizam</h1>
          <p className="text-muted-foreground text-sm mt-1">نظام إدارة المتاجر متعددة الفروع</p>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <FieldTitle htmlFor="email">البريد الإلكتروني أو رقم الموبايل</FieldTitle>
            <Input id="email" type="text" inputMode="email" required dir="ltr" className="text-right"
              autoComplete="username"
              value={email} onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com أو 01012345678" />
          </div>
          <div>
            <Label htmlFor="password">كلمة السر</Label>
            <div className="relative mt-1.5">
              <Input id="password" type={showPassword ? "text" : "password"} required className="pl-10"
                autoComplete="current-password"
                value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••" />
              <button type="button" onClick={() => setShowPassword((v) => !v)}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                tabIndex={-1}>
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <Button type="submit" disabled={busy} className="w-full h-11 btn-gradient text-base">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "تسجيل الدخول"}
          </Button>
          <p className="text-xs text-muted-foreground text-center">
            دخول موحّد للمدير والموظف — النظام يحدد صلاحياتك وصفحتك تلقائياً.
          </p>
          <div className="text-center">
            <a href="/forgot-password" className="text-xs text-primary hover:underline font-medium">
              نسيت كلمة المرور؟
            </a>
          </div>
        </form>

        <p className="text-xs text-muted-foreground text-center mt-6">
          حسابات الشركات تُنشأ من إدارة النظام فقط — تواصل مع مسؤول النظام لفتح حساب شركتك.
        </p>
      </div>
    </div>
  );
}


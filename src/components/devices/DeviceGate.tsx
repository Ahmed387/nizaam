import { ReactNode, useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Loader2, Lock, MonitorSmartphone, RefreshCw, LogOut, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { deviceKind, deviceLockText, deviceToken, resetDeviceToken, type DeviceCheck } from "@/lib/devices";

/** pages that open before sign-in */
const FREE = /^\/(login|welcome|reset-password|auth|branch-paused)?(\/|$)/;
const OK_KEY = "nizam.device.ok";
const RECHECK_MS = 10 * 60 * 1000;

/**
 * «الأجهزة» (0325): every signed-in page asks `device_check` whether this browser is one of the company's devices
 * (on open, every 10 minutes and when the tab comes back). Not one → a locked screen saying why. The platform owner and
 * companies without a device limit pass at once. A failed check never locks anyone out: writes are refused by the
 * server anyway (`assert_access` → `device_session_ok`).
 */
export function DeviceGate({ children }: { children: ReactNode }) {
  const { user, loading, isSuperAdmin, signOut } = useAuth();
  const { pathname } = useLocation();
  const skip = !user || loading || isSuperAdmin || FREE.test(pathname);   // roles still loading → ask after
  const cachedOk = !!user && sessionStorage.getItem(OK_KEY) === user.id;
  const [check, setCheck] = useState<DeviceCheck | null>(cachedOk ? { state: "ok" } : null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    if (!user) return;
    setBusy(true);
    try {
      const { data, error } = await (supabase.rpc as any)("device_check", {
        p_token: deviceToken(), p_kind: deviceKind(navigator as any), p_ua: navigator.userAgent.slice(0, 300),
      });
      const c: DeviceCheck = error || !data ? { state: "ok" } : data;
      if (c.state === "ok") sessionStorage.setItem(OK_KEY, user.id); else sessionStorage.removeItem(OK_KEY);
      setCheck(c);
    } catch {
      setCheck({ state: "ok" });
    } finally { setBusy(false); }
  }, [user?.id]);

  useEffect(() => {
    if (skip) return;
    run();
    const t = window.setInterval(run, RECHECK_MS);
    const onVis = () => { if (document.visibilityState === "visible") run(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [skip, run]);

  if (skip) return <>{children}</>;
  if (!check) return <div className="flex justify-center p-12"><Loader2 className="w-6 h-6 animate-spin text-primary" aria-label="جارٍ التحقق من الجهاز" /></div>;
  if (check.state === "ok") return <>{children}</>;

  const t = deviceLockText(check);
  return (
    <div dir="rtl" className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <div role="alert" className="w-full max-w-md rounded-2xl border bg-card p-6 text-center space-y-4">
        <div className={`mx-auto w-14 h-14 rounded-full flex items-center justify-center ${check.state === "pending" ? "bg-warning/15 text-warning" : "bg-destructive/10 text-destructive"}`}>
          {check.state === "pending" ? <MonitorSmartphone className="w-7 h-7" aria-hidden="true" /> : <Lock className="w-7 h-7" aria-hidden="true" />}
        </div>
        <h1 className="text-lg font-extrabold">{t.title}</h1>
        <p className="text-sm text-muted-foreground leading-relaxed">{t.body}</p>
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          <Button onClick={run} disabled={busy}><RefreshCw className={`w-4 h-4 ml-1 ${busy ? "animate-spin" : ""}`} /> إعادة المحاولة</Button>
          {t.canAskAgain && (
            <Button variant="outline" disabled={busy} onClick={() => { resetDeviceToken(); run(); }}><Send className="w-4 h-4 ml-1" /> اطلب مرة أخرى</Button>
          )}
          <Button variant="ghost" onClick={() => { sessionStorage.removeItem(OK_KEY); signOut(); }}><LogOut className="w-4 h-4 ml-1" /> تسجيل الخروج</Button>
        </div>
      </div>
    </div>
  );
}

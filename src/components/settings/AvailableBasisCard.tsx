import { useCallback, useEffect, useState } from "react";
import { CircleCheck, Circle, Send, Eye } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { saveCompanySetting } from "@/lib/companySettings";
import { rpcErrorText } from "@/lib/rpcError";
import { Switch } from "@/components/ui/switch";
import { OptionHint } from "@/components/ui/OptionHint";
import {
  BASIS_OPTIONS, DEFAULT_BASIS, VESSEL_PREFS_KEY, basisOf, fetchBasis, fetchPrefs, hiddenInCard, withPref,
  type AvailableBasis, type VesselPref, type VesselPrefs,
} from "@/lib/vesselAvailable";

/**
 * Settings → طرق الدفع: the per-vessel settings (owner 2026-12-19, replaces the one company card of 2026-12-03).
 * Loaded once for the whole tab; each save reads the row again first so two vessels saved one after the other keep both.
 */
export function useVesselPrefs() {
  const { tenantId, user } = useAuth() as any;
  const [prefs, setPrefs] = useState<VesselPrefs>({});
  const [fallback, setFallback] = useState<AvailableBasis>(DEFAULT_BASIS);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    fetchPrefs(tenantId).then(setPrefs).catch(() => {});
    fetchBasis(tenantId).then(setFallback).catch(() => {});
  }, [tenantId]);
  const save = useCallback(async (method: string, patch: VesselPref, done: string) => {
    setBusy(method);
    try {
      const fresh = await fetchPrefs(tenantId).catch(() => prefs);
      const next = withPref(fresh, method, patch);
      await saveCompanySetting(VESSEL_PREFS_KEY, next, user?.id);
      setPrefs(next);
      toast.success(done);
    } catch (e) {
      toast.error(rpcErrorText(e));
    } finally {
      setBusy(null);
    }
  }, [tenantId, user?.id, prefs]);
  return { prefs, fallback, busy, save };
}

/**
 * Inside each vessel's card, owner only: how «المتاح للإرسال» on ITS numbers is computed (a vessel with numbers and a
 * limit only — not cash, not a book vessel) and whether it shows in «الأوعية» on the treasury page.
 * Display only: the limit is enforced by the server whatever is chosen, and a hidden vessel keeps its money and movements.
 */
export function VesselPrefsBox({ method, name, withBasis, vp }: {
  method: string; name: string; withBasis: boolean; vp: ReturnType<typeof useVesselPrefs>;
}) {
  const { isOwner } = useAuth() as any;
  if (!isOwner) return null;
  const basis = basisOf(vp.prefs, method, vp.fallback);
  const hidden = hiddenInCard(vp.prefs, method);
  const busy = vp.busy === method;
  return (
    <div className="mb-3 space-y-3" data-testid={`vessel-prefs-${method}`}>
      <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 p-2.5">
        <div className="text-sm">
          <div className="flex items-center gap-1.5 font-semibold"><Eye className="h-4 w-4 text-primary" /> يظهر في كارت الأوعية</div>
          <div className="text-xs text-muted-foreground">إذا أغلقته يختفي «{name}» من كارت الأوعية في الخزينة. رصيده وحركاته والتحويل منه تبقى كما هي.</div>
        </div>
        <Switch checked={!hidden} disabled={busy} data-testid={`vessel-show-${method}`}
          onCheckedChange={(v) => vp.save(method, { hidden: !v }, v ? `«${name}» يظهر في كارت الأوعية` : `«${name}» أُخفي من كارت الأوعية`)} />
      </div>
      {withBasis && (
        <div className="rounded-md border border-border/60 p-2.5">
          <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><Send className="h-4 w-4 text-primary" /> «المتاح للإرسال» على أرقام هذا الوعاء يُحسب على</div>
          <p className="mb-2 text-xs text-muted-foreground">لهذا الوعاء فقط. الحد اليومي والشهري يُطبَّق على كل تحويل في كل الأحوال.</p>
          <div className="grid gap-2" role="radiogroup" aria-label={`طريقة حساب المتاح للإرسال — ${name}`}>
            {BASIS_OPTIONS.map((o) => {
              const on = o.value === basis;
              return (
                <button key={o.value} type="button" role="radio" aria-checked={on} disabled={busy}
                  onClick={() => { if (!on) vp.save(method, { basis: o.value }, `تم الحفظ لـ«${name}»`); }}
                  data-testid={`basis-${method}-${o.value}`}
                  className={`flex items-start gap-3 rounded-lg border p-3 text-start transition ${on ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}>
                  {on ? <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" /> : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />}
                  <span className="flex-1"><span className="flex items-center gap-1.5 font-semibold">{o.title} <OptionHint title={o.title} text={o.hint} example={o.example} testId={`hint-basis-${method}-${o.value}`} /></span><span className="block text-sm text-muted-foreground">{o.hint}</span></span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

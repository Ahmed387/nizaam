/**
 * «جهّز شركتك» on the company owner's home (owner 2026-12-17 «يقدر يفعل كل حاجة دايركت من غير مساعدتي»):
 * the steps from `owner_setup_progress` (0402), each with where it is done; Telegram is linked right here by the company QR.
 * Hidden when everything is done or when the owner presses «إخفاء» (`owner_setup_dismiss`).
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Circle, Rocket, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { CompanyTelegramQR } from "@/components/telegram/CompanyTelegramQR";
import type { CompanyTgState } from "@/lib/companyTelegramLink";
import { SETUP_STEPS, nextStep, setupPercent, showSetupCard, type SetupProgress } from "@/lib/setupSteps";

export function CompanySetupCard() {
  const [p, setP] = useState<SetupProgress | null>(null);
  const [tg, setTg] = useState<CompanyTgState | null>(null);

  const load = useCallback(async (): Promise<CompanyTgState | null> => {
    const [a, b] = await Promise.all([
      (supabase.rpc as any)("owner_setup_progress"),
      (supabase.rpc as any)("tg_link_status"),
    ]);
    if (a.error) { setP(null); return null; }
    setP(a.data as SetupProgress);
    const st = (b.data ?? {}) as any;
    const next: CompanyTgState = { owner: !!st.owner_linked, group: !!st.group_linked, docs: !!st.docs_enabled, daily: !!st.daily_report_enabled, planDaily: st.plan_daily_report !== false };
    setTg(next);
    return next;
  }, []);
  useEffect(() => { load(); }, [load]);

  const hide = async () => {
    const { data, error } = await (supabase.rpc as any)("owner_setup_dismiss", { p_hidden: true });
    if (!error) setP(data as SetupProgress);
  };

  if (!p || !showSetupCard(p)) return null;
  const next = nextStep(p);
  return (
    <div className="card-elevated p-4 mb-4 border-primary/40" data-testid="company-setup-card">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="font-bold flex items-center gap-2"><Rocket className="w-4 h-4 text-primary" /> جهّز شركتك — {p.done} من {p.total}</h3>
        <Button size="sm" variant="ghost" onClick={hide} title="إخفاء الكارت"><X className="w-4 h-4" /></Button>
      </div>
      <div className="h-2 rounded-full bg-muted mb-3 overflow-hidden"><div className="h-full bg-primary" style={{ width: `${setupPercent(p)}%` }} /></div>
      <ul className="grid gap-2 md:grid-cols-2">
        {p.steps.map((s) => {
          const meta = SETUP_STEPS[s.key] ?? { label: s.key, hint: "" };
          return (
            <li key={s.key} className={`flex items-start gap-2 rounded-lg border p-2 text-sm ${s.key === next ? "border-primary/50 bg-primary/5" : ""}`} data-testid={`setup-${s.key}`}>
              {s.done ? <CheckCircle2 className="w-4 h-4 mt-0.5 text-success shrink-0" /> : <Circle className="w-4 h-4 mt-0.5 text-muted-foreground shrink-0" />}
              <div className="flex-1 min-w-0">
                <div className={`font-semibold ${s.done ? "text-muted-foreground line-through" : ""}`}>{meta.label}</div>
                {!s.done && <div className="text-xs text-muted-foreground">{meta.hint}</div>}
              </div>
              {!s.done && meta.to && <Button size="sm" variant="outline" asChild><Link to={meta.to}>فتح</Link></Button>}
            </li>
          );
        })}
      </ul>
      {next === "telegram" && tg && (
        <div className="mt-3">
          <CompanyTelegramQR state={tg} botReady={!!p.bot_ready} canLink refresh={load} />
        </div>
      )}
    </div>
  );
}

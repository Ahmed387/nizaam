/**
 * Platform owner → one company → «تليجرام الشركة» (0273, simplified by 0402, owner 2026-12-17): ONE QR (`CompanyTelegramQR`,
 * `super_tg_company_link`) — sent to the company owner on WhatsApp; Start links his chat and turns the daily report on,
 * the bot's button links the group and turns the documents on. The two switches stay for the platform owner.
 * Server: `super_tg_company_link`, `super_tg_docs_set`, `super_tg_daily_set`, `super_tenant_ops_get` (super admin only).
 */
import { useCallback, useEffect, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";
import { tgSetupSteps, tgSetupDone, type TgSetupState } from "@/lib/telegramSetup";
import { CompanyTelegramQR } from "@/components/telegram/CompanyTelegramQR";

type Ops = TgSetupState & { bot_username: string | null; docs_sent_today?: number; docs_failed?: number };
const stateOf = (o: Ops) => ({ owner: o.tg_linked, group: o.group_linked, docs: o.docs_enabled, daily: o.daily_report_enabled, planDaily: o.plan_daily_report });

export function TenantTelegramSetup({ tenantId, onChange }: { tenantId: string; onChange?: (ops: any) => void }) {
  const [ops, setOps] = useState<Ops | null>(null);
  const [busy, setBusy] = useState<"" | "docs" | "daily">("");

  const load = useCallback(async () => {
    const { data, error } = await (supabase.rpc as any)("super_tenant_ops_get", { p_tenant: tenantId });
    if (error) { toast.error(rpcErrorText(error)); return null; }
    setOps(data as Ops);
    onChange?.(data);
    return data as Ops;
  }, [tenantId, onChange]);
  useEffect(() => { load(); }, [load]);
  const refresh = useCallback(async () => { const o = await load(); return o ? stateOf(o) : null; }, [load]);

  const toggle = async (key: "docs" | "daily", on: boolean) => {
    setBusy(key);
    const { data, error } = await (supabase.rpc as any)(key === "docs" ? "super_tg_docs_set" : "super_tg_daily_set", { p_tenant: tenantId, p_enabled: on });
    setBusy("");
    if (error) return toast.error(rpcErrorText(error));
    setOps(data as Ops);
    onChange?.(data);
    toast.success(on ? "تم فتح" : "تم إغلاق");
  };

  if (!ops) return <div className="flex justify-center p-4"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  const steps = tgSetupSteps(ops).filter((s) => s.key === "docs" || s.key === "daily");

  return (
    <div className="rounded-lg border p-3 space-y-3" data-testid="tg-setup">
      <div className="flex items-center gap-2 font-bold">
        تليجرام الشركة
        <Badge variant="outline" data-testid="tg-setup-progress">{tgSetupDone(ops)} من 4</Badge>
      </div>
      <CompanyTelegramQR tenantId={tenantId} state={stateOf(ops)} botReady={ops.bot_ready} ownerPhone={ops.owner_phone} canLink refresh={refresh} />
      <div className="space-y-2">
        {steps.map((st) => (
          <div key={st.key} className="flex items-start justify-between gap-3 rounded-md border p-2 text-sm" data-testid={`tg-step-${st.key}`}>
            <div>
              <div className="font-bold">{st.title} — <span className={st.done ? "text-success" : "text-muted-foreground"}>{st.detail}</span></div>
              <div className="text-xs text-muted-foreground">{st.blocked ?? st.hint}</div>
              {st.key === "docs" && ops.docs_enabled && (
                <div className="text-xs">تم إرساله اليوم: <b className="tabular-nums">{ops.docs_sent_today ?? 0}</b>
                  {(ops.docs_failed ?? 0) > 0 && <span className="text-destructive"> — {ops.docs_failed} لم تُرسل بعد 5 محاولات</span>}</div>
              )}
            </div>
            <Switch checked={st.done} disabled={(!!st.blocked && !st.done) || busy !== ""}
              onCheckedChange={(v) => toggle(st.key as "docs" | "daily", v)} aria-label={st.title} />
          </div>
        ))}
      </div>
    </div>
  );
}

// «حدود أرقام الأوعية» (migration 0329, owner «نفذ» 2026-12-05 «الأوعية كل أول شهر بتترست … احدد الليمت … من صفحة الرصيد
// الافتتاحي»، «ليمت استلام — ضيفها»): every vessel number with its SENDING and RECEIVING limits (daily / monthly; empty = no
// limit), what it already sent / received this month before it was used in the system, what it used this month and what is
// still allowed, and «تصفير» (from now until the end of the month only later movements count). The day restarts at
// midnight and the month on the 1st by themselves. Company owner only (`save_vessel_account_limits`,
// `reset_vessel_account_limit`); nothing here moves money.
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, RotateCcw, Save } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PermTable } from "@/components/PermTable";
import { confirmAlert } from "@/components/ConfirmDialog";
import { rpcErrorText } from "@/lib/rpcError";
import { loadAllPaymentMethods } from "@/lib/paymentMethods";
import {
  allowedNow, limitRowsToSave, loadAccountUsage, receiveAllowedNow, type AccountUsage, type LimitDraft, type LimitField,
} from "@/lib/vesselAccounts";

const num = (n: number | null | undefined) => (n == null ? "—" : Math.round(Number(n)).toLocaleString("en-US"));
const asText = (n: number | null | undefined) => (n == null ? "" : String(Number(n)));

export function VesselLimitsEditor() {
  const [labels, setLabels] = useState<Record<string, string>>({});
  useEffect(() => {
    loadAllPaymentMethods().then((o) => setLabels(Object.fromEntries(o.map((x) => [x.value, x.label.replace(/^[^\p{L}]+/u, "")]))), () => {});
  }, []);
  const [usage, setUsage] = useState<AccountUsage[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, LimitDraft>>({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { loadAccountUsage().then((u) => { setUsage(u); setDrafts({}); }); }, []);
  useEffect(load, [load]);

  const plan = useMemo(() => limitRowsToSave(usage ?? [], drafts), [usage, drafts]);
  const val = (u: AccountUsage, f: LimitField) => drafts[u.id]?.[f] ?? asText((u as any)[f]);
  const set = (id: string, f: LimitField, v: string) => setDrafts((d) => ({ ...d, [id]: { ...d[id], [f]: v } }));

  const save = async () => {
    if (plan.problems.length) { toast.error(plan.problems[0]); return; }
    if (!plan.rows.length) return;
    setBusy(true);
    const { error } = await (supabase.rpc as any)("save_vessel_account_limits", { p_rows: plan.rows });
    setBusy(false);
    if (error) { toast.error(rpcErrorText(error)); return; }
    toast.success(`تم حفظ حدود ${plan.rows.length} رقم`);
    load();
  };

  const reset = async (u: AccountUsage) => {
    const ok = await confirmAlert({
      title: `تصفير حدود ${u.holder_name} (${u.account_number})`,
      description: "من الآن وحتى آخر الشهر تُحسب الحركات الجديدة فقط في الإرسال والاستلام — مثلاً لو الشركة صفّرت الحد أو غيّرت الخط. لا تتغير أي أموال.",
      confirmLabel: "صفّر", tone: "warning",
    });
    if (!ok) return;
    const { error } = await (supabase.rpc as any)("reset_vessel_account_limit", { p_account: u.id, p_kind: null });
    if (error) { toast.error(rpcErrorText(error)); return; }
    toast.success("تم التصفير");
    load();
  };

  if (!usage) return <Card><CardContent className="p-6 text-center text-muted-foreground"><Loader2 className="inline h-4 w-4 animate-spin" /> جارٍ التحميل…</CardContent></Card>;
  if (!usage.length) return <Card><CardContent className="p-6 text-center text-muted-foreground">لا توجد أرقام أوعية — تُضاف من الإعدادات ← طرق الدفع.</CardContent></Card>;

  const cell = (u: AccountUsage, f: LimitField, placeholder: string) => (
    <Input inputMode="decimal" dir="ltr" className="h-8 w-28 min-w-[7rem] text-center tabular-nums" value={val(u, f)} placeholder={placeholder}
      onChange={(e) => set(u.id, f, e.target.value)} data-testid={`lim-${f}-${u.id}`} aria-label={f} />
  );

  return (
    <Card data-testid="vessel-limits">
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="me-auto">
            <h3 className="font-bold">حدود أرقام الأوعية (الإرسال والاستلام)</h3>
            <p className="text-xs text-muted-foreground">
              الحد الفارغ = بدون حد. اليومي يبدأ من جديد كل يوم، والشهري أول كل شهر. «قبل النظام» = ما أرسله أو استلمه الرقم هذا الشهر قبل استخدامه في النظام، ويُحسب مع حركات الشهر.
            </p>
          </div>
          {plan.rows.length > 0 && <span className="text-xs text-warning">{plan.rows.length} رقم لم يُحفظ</span>}
          <Button onClick={save} disabled={busy || !plan.rows.length} className="gap-2" data-testid="limits-save">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} حفظ الحدود
          </Button>
        </div>
        {plan.problems.length > 0 && <div className="text-sm text-destructive">{plan.problems.join(" — ")}</div>}
        <div className="overflow-x-auto" data-wide>
          <PermTable className="w-full min-w-[1250px] text-sm">
            <thead>
              <tr className="bg-surface-2">
                <th className="p-2" rowSpan={2}>الرقم</th>
                <th className="p-2 border-s border-border" colSpan={5}>الإرسال</th>
                <th className="p-2 border-s border-border" colSpan={5}>الاستلام</th>
                <th className="p-2 border-s border-border" rowSpan={2} />
              </tr>
              <tr className="bg-surface-2 text-xs">
                <th className="p-2 border-s border-border">يومي</th><th className="p-2">شهري</th><th className="p-2">قبل النظام</th><th className="p-2">هذا الشهر</th><th className="p-2">المتاح</th>
                <th className="p-2 border-s border-border">يومي</th><th className="p-2">شهري</th><th className="p-2">قبل النظام</th><th className="p-2">هذا الشهر</th><th className="p-2">المتاح</th>
              </tr>
            </thead>
            <tbody>
              {usage.map((u) => {
                const sendLeft = allowedNow(u); const recvLeft = receiveAllowedNow(u);
                return (
                  <tr key={u.id} className="border-t border-border" data-testid={`lim-row-${u.id}`}>
                    <td className="p-2 whitespace-nowrap min-w-[10rem]">
                      <div className="font-semibold">{u.holder_name}</div>
                      <div className="text-xs text-muted-foreground" dir="ltr">{u.account_number}</div>
                      <div className="text-[11px] text-muted-foreground">{labels[u.payment_method] ?? u.payment_method}{u.is_active ? "" : " — موقوف"}</div>
                    </td>
                    <td className="p-1 border-s border-border">{cell(u, "daily_limit", "بدون حد")}</td>
                    <td className="p-1">{cell(u, "monthly_limit", "بدون حد")}</td>
                    <td className="p-1">{cell(u, "sent_before", "0")}</td>
                    <td className="p-2 tabular-nums">{num(u.sent_month)}{u.send_reset_at ? <div className="text-[10px] text-muted-foreground">بعد التصفير</div> : null}</td>
                    <td className={`p-2 tabular-nums font-semibold ${sendLeft === 0 ? "text-destructive" : ""}`} data-testid={`lim-send-left-${u.id}`}>{sendLeft == null ? "بدون حد" : num(sendLeft)}</td>
                    <td className="p-1 border-s border-border">{cell(u, "daily_receive_limit", "بدون حد")}</td>
                    <td className="p-1">{cell(u, "monthly_receive_limit", "بدون حد")}</td>
                    <td className="p-1">{cell(u, "received_before", "0")}</td>
                    <td className="p-2 tabular-nums">{num(u.received_month ?? 0)}{u.receive_reset_at ? <div className="text-[10px] text-muted-foreground">بعد التصفير</div> : null}</td>
                    <td className={`p-2 tabular-nums font-semibold ${recvLeft === 0 ? "text-destructive" : ""}`} data-testid={`lim-recv-left-${u.id}`}>{recvLeft == null ? "بدون حد" : num(recvLeft)}</td>
                    <td className="p-1 border-s border-border">
                      <Button size="sm" variant="ghost" className="gap-1" onClick={() => reset(u)} data-testid={`lim-reset-${u.id}`}><RotateCcw className="h-3.5 w-3.5" /> تصفير</Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </PermTable>
        </div>
      </CardContent>
    </Card>
  );
}

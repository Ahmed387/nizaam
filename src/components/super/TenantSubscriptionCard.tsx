/**
 * Platform owner → one company → «الاشتراك» (migrations 0239 / 0334). A monthly / yearly subscription starts or renews ONLY by
 * recording its payment (owner 2026-12-05 «لو معملتش الخطوة دي الاشتراك ميتمش»): the plan's full price, how it was paid, the number
 * it was transferred to, the moment it was paid. A renewal starts the day after the running period. The payments are listed; only
 * the last one can be cancelled (with a reason). «غير محدود (داخلي)», grace days and notes stay a plain setting.
 */
import { FieldTitle } from "@/components/forms/Field";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useFormGuard } from "@/hooks/useUnsavedChanges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Save, CheckCircle2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";
import { countdownText, limitText, statusLabel, type Cycle, type Plan } from "@/lib/plans";
import { activationProblem, cycleLabel, fullPrice, methodLabel, nextStart, PAY_METHODS, periodOf, type PayCycle, type PayMethod } from "@/lib/subscriptionPay";
import { cairoNowTime } from "@/lib/movementTime";

interface Sub {
  plan_id: string; plan_name: string; cycle: Cycle; starts_on: string; ends_on: string | null; price: number; discount_pct: number;
  amount_due: number; paid: boolean; paid_amount: number | null; paid_on: string | null; paid_note: string | null; grace_days: number;
  unlimited: boolean; notes: string | null; days_left: number | null; status: string;
}
interface Resp { subscription: Sub | null; usage: { branches: number; users: number; invoices_month: number }; events: { at: string; event: string; data: any; by: string | null }[] }
interface Payment {
  id: string; payment_number: string; plan_name: string; cycle: PayCycle; starts_on: string; ends_on: string; amount: number; method: string;
  to_account: string | null; reference_number: string | null; paid_at: string; note: string | null; status: string; cancel_reason: string | null;
}

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const money = (n: number | null | undefined) => Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const when = (iso: string) => new Date(iso).toLocaleString("ar-EG", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "short" });
const EVENT: Record<string, string> = { start: "بداية اشتراك", renew: "تجديد", change: "تعديل الإعدادات", paid: "تم دفع", unpaid: "إلغاء دفعة" };

export function TenantSubscriptionCard({ tenantId }: { tenantId: string }) {
  const [resp, setResp] = useState<Resp | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [a, setA] = useState({ planId: "", cycle: "monthly" as PayCycle, amount: "", method: "" as PayMethod | "", toAccount: "", reference: "", paidDay: today(), paidTime: cairoNowTime(), note: "" });
  const [cfg, setCfg] = useState({ grace_days: "7", notes: "", unlimited: false });
  const [busy, setBusy] = useState<"" | "pay" | "cfg" | "cancel">("");
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  // owner 2026-12-05: leaving with a payment typed and not saved asks first
  const payGuard = useFormGuard({ amount: a.amount, toAccount: a.toAccount, reference: a.reference, note: a.note }, true);

  const load = useCallback(async () => {
    const [r, p, pay] = await Promise.all([
      (supabase.rpc as any)("super_tenant_subscription_get", { p_tenant: tenantId }),
      (supabase.rpc as any)("super_plans_list"),
      supabase.from("subscription_payments" as any).select("*").eq("tenant_id", tenantId).order("starts_on", { ascending: false }),
    ]);
    if (r.error) return toast.error(rpcErrorText(r.error));
    const data = r.data as Resp;
    setResp(data);
    if (!p.error) setPlans(((p.data as any).plans as Plan[]));
    setPayments(((pay.data ?? []) as unknown) as Payment[]);
    const s = data.subscription;
    if (s) {
      setCfg({ grace_days: String(s.grace_days), notes: s.notes ?? "", unlimited: s.unlimited });
      setA((x) => ({ ...x, planId: x.planId || (s.unlimited ? "" : s.plan_id), cycle: s.cycle === "yearly" ? "yearly" : "monthly" }));
    }
  }, [tenantId]);
  useEffect(() => { load(); }, [load]);

  const plan = plans.find((p) => p.id === a.planId) ?? null;
  const price = useMemo(() => fullPrice(plan, a.cycle), [plan, a.cycle]);
  useEffect(() => { setA((x) => ({ ...x, amount: price ? String(price) : "" })); }, [price]);
  const s = resp?.subscription ?? null;
  const period = periodOf(nextStart(s ? { ends_on: s.ends_on, paid: s.paid, unlimited: s.unlimited } : null, today()), a.cycle);
  const problem = activationProblem(a, price, today(), cairoNowTime());
  const lastActive = payments.find((p) => p.status === "active");

  const activate = async () => {
    if (problem) return toast.error(problem);
    setBusy("pay");
    const paidAt = new Date(`${a.paidDay}T${a.paidTime || "00:00"}:00+02:00`).toISOString();
    const { data, error } = await (supabase.rpc as any)("super_subscription_activate", {
      p_tenant: tenantId, p_plan: a.planId, p_cycle: a.cycle, p_amount: Number(a.amount), p_method: a.method,
      p_to_account: a.method === "cash" ? null : a.toAccount.trim(), p_reference: a.reference.trim() || null, p_paid_at: paidAt, p_starts_on: null, p_note: a.note.trim() || null,
    });
    setBusy("");
    if (error) return toast.error(rpcErrorText(error));
    toast.success(`تم تفعيل الاشتراك ${(data as any)?.payment_number ?? ""} — من ${(data as any)?.starts_on} حتى ${(data as any)?.ends_on}`);
    setA((x) => ({ ...x, toAccount: "", reference: "", note: "", paidDay: today(), paidTime: cairoNowTime() }));
    setTimeout(() => payGuard.markSaved(), 0);
    load();
  };
  const cancelPayment = async (p: Payment) => {
    if (!why.trim()) return toast.error("اكتب سبب الإلغاء");
    setBusy("cancel");
    const { error } = await (supabase.rpc as any)("super_subscription_payment_cancel", { p_id: p.id, p_reason: why.trim() });
    setBusy("");
    if (error) return toast.error(rpcErrorText(error));
    toast.success(`تم إلغاء الدفعة ${p.payment_number}`); setCancelId(null); setWhy(""); load();
  };
  const saveCfg = async () => {
    const planId = s?.plan_id ?? plans.find((p) => p.name.includes("غير محدود"))?.id;
    if (!planId) return toast.error("اختر الباقة");
    setBusy("cfg");
    const unl = cfg.unlimited;
    const { error } = await (supabase.rpc as any)("super_tenant_subscription_set", {
      p_tenant: tenantId,
      p: unl ? { plan_id: plans.find((p) => p.name.includes("غير محدود"))?.id ?? planId, cycle: "unlimited", unlimited: true, grace_days: cfg.grace_days, notes: cfg.notes }
             : { plan_id: s!.plan_id, cycle: s!.cycle, starts_on: s!.starts_on, ends_on: s!.ends_on, price: s!.price, discount_pct: s!.discount_pct,
                 grace_days: cfg.grace_days, unlimited: false, notes: cfg.notes },
    });
    setBusy("");
    if (error) return toast.error(rpcErrorText(error));
    toast.success("تم حفظ الإعدادات"); load();
  };

  if (!resp) return <section className="card-elevated p-5 mb-5"><Loader2 className="w-5 h-5 animate-spin" /></section>;
  return (
    <section className="card-elevated p-5 mb-5 grid gap-4" data-testid="tenant-subscription">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-lg font-extrabold">الاشتراك</h2>
        {s ? (
          <>
            <Badge variant="outline">{s.plan_name}</Badge>
            <Badge variant="outline">{cycleLabel(s.cycle)}</Badge>
            <Badge variant="outline">{statusLabel(s.status)}</Badge>
            <span className={`text-sm font-bold ${s.status === "expired" || s.status === "grace" ? "text-destructive" : s.status === "ending" ? "text-warning" : "text-success"}`}>
              ⏱ {countdownText(s.days_left)}{s.ends_on ? ` (حتى ${s.ends_on})` : ""}
            </span>
            {s.unlimited ? <Badge className="bg-success/15 text-success border-success/30">غير محدود</Badge>
              : s.paid ? <Badge className="bg-success/15 text-success border-success/30">مدفوع {money(s.paid_amount)}</Badge>
              : <Badge className="bg-destructive/15 text-destructive border-destructive/30">غير مفعّل — لم يُسجَّل دفع</Badge>}
          </>
        ) : <Badge variant="outline">لا يوجد اشتراك</Badge>}
      </div>
      <div className="text-xs text-muted-foreground">
        الاستخدام: {resp.usage.branches} فرع — {resp.usage.users} مستخدم — {resp.usage.invoices_month} فاتورة بيع هذا الشهر
        {plan && ` (حدود «${plan.name}»: ${limitText(plan.max_branches)} فرع، ${limitText(plan.max_users)} مستخدم، ${limitText(plan.max_invoices_month)} فاتورة)`}
      </div>

      <div className="rounded-lg border-2 border-primary/30 p-4 grid gap-3" data-testid="sub-activate">
        <div className="font-extrabold">تفعيل / تجديد الاشتراك — بتسجيل الدفع</div>
        <div className="grid gap-3 md:grid-cols-4">
          <div><FieldTitle>الباقة</FieldTitle>
            <select className="w-full h-10 rounded-md border bg-background px-2" value={a.planId} onChange={(e) => setA({ ...a, planId: e.target.value })} data-testid="sub-plan">
              <option value="">اختر…</option>
              {plans.filter((p) => p.is_active && !p.name.includes("غير محدود")).map((p) => <option key={p.id!} value={p.id!}>{p.name}</option>)}
            </select>
          </div>
          <div><FieldTitle>المدة</FieldTitle>
            <select className="w-full h-10 rounded-md border bg-background px-2" value={a.cycle} onChange={(e) => setA({ ...a, cycle: e.target.value as PayCycle })} data-testid="sub-cycle">
              <option value="monthly">شهري</option><option value="yearly">سنوي</option>
            </select>
          </div>
          <div className="md:col-span-2"><Label>الفترة</Label>
            <div className="h-10 flex items-center text-sm font-bold" data-testid="sub-period">من {period.start} حتى {period.end ?? "—"}</div></div>
          <div><Label>سعر الباقة كاملاً</Label><div className="h-10 flex items-center text-lg font-extrabold" data-testid="sub-price">{money(price)} ج.م</div></div>
          <div><FieldTitle>المبلغ المدفوع</FieldTitle><Input type="number" min={0} value={a.amount} onChange={(e) => setA({ ...a, amount: e.target.value })} data-testid="sub-amount" /></div>
          <div><FieldTitle>طريقة الدفع</FieldTitle>
            <select className="w-full h-10 rounded-md border bg-background px-2" value={a.method} onChange={(e) => setA({ ...a, method: e.target.value as PayMethod })} data-testid="sub-method">
              <option value="">اختر…</option>
              {PAY_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </div>
          <div><FieldTitle>الرقم / الحساب الذي تم التحويل عليه</FieldTitle><Input dir="ltr" className="text-right" value={a.toAccount} disabled={a.method === "cash"}
            onChange={(e) => setA({ ...a, toAccount: e.target.value })} placeholder={a.method === "cash" ? "نقدي" : "01xxxxxxxxx"} data-testid="sub-to" /></div>
          <div><FieldTitle>رقم العملية (اختياري)</FieldTitle><Input dir="ltr" className="text-right" value={a.reference} onChange={(e) => setA({ ...a, reference: e.target.value })} /></div>
          <div><FieldTitle>تاريخ الدفع</FieldTitle><Input type="date" value={a.paidDay} max={today()} onChange={(e) => setA({ ...a, paidDay: e.target.value })} data-testid="sub-day" /></div>
          <div><FieldTitle>الساعة</FieldTitle><Input type="time" value={a.paidTime} onChange={(e) => setA({ ...a, paidTime: e.target.value })} data-testid="sub-time" /></div>
          <div><FieldTitle>ملاحظة</FieldTitle><Input value={a.note} onChange={(e) => setA({ ...a, note: e.target.value })} /></div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={activate} disabled={busy !== "" || !!problem} data-testid="sub-activate-btn">
            {busy === "pay" ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} تفعيل الاشتراك
          </Button>
          {problem && <span className="text-xs text-destructive" data-testid="sub-problem">{problem}</span>}
        </div>
      </div>

      <div className="grid gap-1" data-testid="sub-payments">
        <div className="font-bold text-sm">دفعات الاشتراك</div>
        {payments.length === 0 && <div className="text-xs text-muted-foreground">لا توجد دفعات بعد.</div>}
        {payments.map((p) => (
          <div key={p.id} className={`rounded border px-3 py-2 text-xs ${p.status === "cancelled" ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><b dir="ltr">{p.payment_number}</b> · {p.plan_name} ({cycleLabel(p.cycle)}) · {p.starts_on} ← {p.ends_on} · <b>{money(p.amount)} ج.م</b> · {methodLabel(p.method)}
                {p.to_account ? <> على <span dir="ltr">{p.to_account}</span></> : null}{p.reference_number ? ` · عملية ${p.reference_number}` : ""} · {when(p.paid_at)}
                {p.status === "cancelled" ? ` · ملغاة (${p.cancel_reason ?? ""})` : ""}</span>
              {p.id === lastActive?.id && (
                <Button size="sm" variant="ghost" className="h-6 px-2 text-destructive" onClick={() => { setCancelId(cancelId === p.id ? null : p.id); setWhy(""); }}>إلغاء الدفعة</Button>
              )}
            </div>
            {cancelId === p.id && (
              <div className="mt-1 flex items-center gap-2">
                <Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="سبب الإلغاء" className="h-7 text-xs" />
                <Button size="sm" variant="destructive" className="h-7" disabled={busy !== ""} onClick={() => cancelPayment(p)}>تأكيد الإلغاء</Button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="rounded-lg border p-3 grid gap-3 md:grid-cols-4 items-end">
        <div className="md:col-span-4 font-bold text-sm">إعدادات</div>
        <div><FieldTitle>أيام السماح بعد النهاية</FieldTitle><Input type="number" min={0} max={60} value={cfg.grace_days} onChange={(e) => setCfg({ ...cfg, grace_days: e.target.value })} /></div>
        <label className="flex items-center gap-2 text-sm md:col-span-2"><input type="checkbox" checked={cfg.unlimited} onChange={(e) => setCfg({ ...cfg, unlimited: e.target.checked })} /> غير محدود (داخلي — بدون دفع ولا حدود)</label>
        <div className="md:col-span-4"><FieldTitle>ملاحظات</FieldTitle><Textarea rows={1} value={cfg.notes} onChange={(e) => setCfg({ ...cfg, notes: e.target.value })} /></div>
        <div><Button variant="outline" onClick={saveCfg} disabled={busy !== "" || (!s && !cfg.unlimited)}>{busy === "cfg" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} حفظ الإعدادات</Button></div>
      </div>

      {resp.events.length > 0 && (
        <div className="text-xs space-y-1">
          <div className="font-bold text-sm">السجل</div>
          {resp.events.map((e, i) => (
            <div key={i} className="text-muted-foreground">
              {new Date(e.at).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })} — {EVENT[e.event] ?? e.event}
              {e.data?.payment ? ` ${e.data.payment}` : ""}{e.data?.plan ? ` — ${e.data.plan}` : ""}{e.data?.ends_on ? ` حتى ${e.data.ends_on}` : ""}
              {e.data?.amount != null ? ` — ${money(e.data.amount)}` : ""}{e.by ? ` — ${e.by}` : ""}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowDownCircle, ArrowUpCircle, Gift, PlusCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StatCard } from "@/components/StatCard";
import { PermCard } from "@/contexts/PermCustomize";
import { useAuth } from "@/contexts/AuthContext";
import { formatEGP } from "@/lib/format";
import { pct, payRuleText, ruleForMonth, type PartnerCards } from "@/lib/partners";
import { cairoTodayDay } from "@/lib/cairoDate";
import { PartnerWizard } from "@/components/partners/PartnerWizard";
import { PartnerMoneyDialog } from "@/components/partners/PartnerMoneyDialog";
import { PartnerPayDialog } from "@/components/partners/PartnerPayDialog";
import { takeDraft, type WizardDraft } from "@/lib/partnerWizard";
import { PartnerArchiveActions } from "@/components/partners/PartnerArchiveActions";
import type { usePartnersData } from "@/components/partners/usePartnersData";

/**
 * «الشركاء» (0137, owner «غيرها كلها من الاول»): every partner with his five numbers, and the three things the owner does
 * here — add / promote a partner, put money in / take it out (branch, vessel, day), and book the operating shares /
 * % salaries of a period before distributing it.
 */
export default function PartnersList({ data }: { data: ReturnType<typeof usePartnersData> }) {
  const { rows, rules, loading, load } = data;
  const { isOwner, isAdmin } = useAuth();
  const canWrite = isOwner || isAdmin;
  const [adding, setAdding] = useState(false);
  // «موظف وشريك جديد»: back from the employees page (?partner_employee=<id>) → the wizard opens again to finish him
  const [params, setParams] = useSearchParams();
  const [resume, setResume] = useState<{ employeeId: string; draft: WizardDraft | null } | null>(null);
  useEffect(() => {
    const emp = params.get("partner_employee");
    if (!emp) return;
    setResume({ employeeId: emp, draft: takeDraft() });
    setAdding(true);
    const next = new URLSearchParams(params); next.delete("partner_employee"); setParams(next, { replace: true });
  }, [params, setParams]);
  // «تحديد حصة التشغيل» right after an employee-partner is added: opens once his row is loaded
  const [payFor, setPayFor] = useState<string | null>(null);
  const payCards = payFor ? rows.find((r) => r.partner.id === payFor) ?? null : null;
  const [money, setMoney] = useState<{ kind: "contribution" | "withdrawal"; cards: PartnerCards } | null>(null);
  const [showOld, setShowOld] = useState<"none" | "stopped" | "archived">("none");
  const thisMonth = cairoTodayDay().slice(0, 7);

  const active = rows.filter((r) => r.partner.is_active);
  // 0295: «مؤرشف» (archived_at) apart from «موقوف» (is_active off by «بياناته»)
  const archivedRows = rows.filter((r) => !!r.partner.archived_at);
  const stopped = rows.filter((r) => !r.partner.is_active && !r.partner.archived_at);
  const shown = showOld === "archived" ? archivedRows : showOld === "stopped" ? [...active, ...stopped] : active;
  const totals = useMemo(() => active.reduce((s, r) => ({
    capital: s.capital + Number(r.capital), profit: s.profit + Number(r.profit), advances: s.advances + Number(r.advances),
  }), { capital: 0, profit: 0, advances: 0 }), [active]);
  const shareOf = data.shares;

  return (
    <div dir="rtl" className="text-right space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-extrabold">الشركاء</h2>
          <p className="text-sm text-muted-foreground">رأس مال كل شريك ونصيبه من الربح ومرتبه — اضغط على أي شريك ترى حركاته.</p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            {/* 0300: a new partner is the company owner's only */}
            {isOwner && <Button onClick={() => setAdding(true)} className="gap-2"><PlusCircle className="w-4 h-4" /> شريك جديد</Button>}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <StatCard label="رأس المال حتى اليوم" value={formatEGP(totals.capital)} icon={<ArrowUpCircle className="w-5 h-5" />} accent="primary"
          metricHint={{ meaning: "رأس مال كل الشركاء النشطين", source: "حركات الشركاء (partners_overview)", formula: "Σ (المساهمات − المسحوبات من رأس المال)" }} />
        <StatCard label="صافي ربح الشركاء" value={formatEGP(totals.profit)} hint="يُحتسب لهم ولم يسحبوه بعد" icon={<Gift className="w-5 h-5" />} accent="success"
          metricHint={{ meaning: "الربح الذي احتُسب للشركاء وما زال في الشركة", source: "حركات الشركاء (partners_overview)", formula: "Σ (نصيب + حصة تشغيل + مرتب من الربح − سحب من الربح − سداد سلف)" }} />
        <StatCard label="السلف" value={formatEGP(totals.advances)} hint="يتم خصم من التوزيع القادم" icon={<ArrowDownCircle className="w-5 h-5" />} accent={totals.advances > 0 ? "warning" : "secondary"}
          metricHint={{ meaning: "ما الشركاء سحبوه أكثر من ربحهم", source: "سلف الشركاء المفتوحة", formula: "Σ الباقي من كل سلفة مفتوحة" }} />
      </div>

      {loading ? (
        <div className="text-sm text-muted-foreground">جاري التحميل…</div>
      ) : shown.length === 0 ? (
        <Card><CardContent className="p-6 text-center text-muted-foreground">لا يوجد شركاء حتى الآن — اضغط «شريك جديد».</CardContent></Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {shown.map((r) => (
            <PermCard key={r.partner.id} label="كارت الشريك">
              <Card className={`overflow-hidden ${r.partner.is_active ? "" : "opacity-60"}`}>
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <Link to={`/admin/financial-position/partner/${r.partner.id}`} className="text-lg font-bold hover:underline">{r.partner.name}</Link>
                      <div className="flex flex-wrap gap-1 mt-1">
                        <Badge variant="secondary">{r.partner.role_kind === "employee_partner" ? "موظف وشريك" : "شريك"}</Badge>
                        <Badge variant="outline" data-testid="partner-pay">{payRuleText(ruleForMonth(rules, r.partner.id, thisMonth))}</Badge>
                        {r.partner.archived_at ? <Badge variant="outline" data-testid="partner-archived-badge">مؤرشف{r.partner.archive_reason ? ` — ${r.partner.archive_reason}` : ""}</Badge>
                          : !r.partner.is_active && <Badge variant="destructive">موقوف</Badge>}
                      </div>
                    </div>
                    <div className="text-left">
                      <div className="text-xs text-muted-foreground">نصيبه من الربح</div>
                      <div className="text-2xl font-extrabold text-primary tabular-nums" data-testid="partner-share">{pct(shareOf[r.partner.id]?.share ?? 0)}</div>
                      {r.partner.is_active && !shareOf[r.partner.id]?.fromCapital && (
                        <div className="text-[11px] text-warning">لا يوجد حتى الآن رأس مال مسجَّل</div>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                    <Num label="المساهمات" v={r.contributions} />
                    <Num label="مسحوب من رأس المال" v={r.capital_withdrawals} tone="destructive" />
                    <Num label="رأس المال" v={r.capital} tone="primary" strong />
                    <Num label="صافي الربح" v={r.profit} tone={r.profit < 0 ? "destructive" : "success"} strong />
                    <Num label="السلف" v={r.advances} tone={r.advances > 0 ? "warning" : undefined} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" asChild><Link to={`/admin/financial-position/partner/${r.partner.id}`}>افتح صفحته</Link></Button>
                  {canWrite && r.partner.is_active && (
                    <>
                      <Button size="sm" variant="outline" className="gap-1" onClick={() => setMoney({ kind: "contribution", cards: r })}><ArrowUpCircle className="w-4 h-4" /> مساهمة</Button>
                      <Button size="sm" variant="outline" className="gap-1" onClick={() => setMoney({ kind: "withdrawal", cards: r })}><ArrowDownCircle className="w-4 h-4" /> سحب</Button>
                    </>
                  )}
                  {canWrite && <PartnerArchiveActions cards={r} onDone={load} />}
                  </div>
                </CardContent>
              </Card>
            </PermCard>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-4">
        {stopped.length > 0 && (
          <Button variant="link" className="px-0" onClick={() => setShowOld((v) => v === "stopped" ? "none" : "stopped")}>{showOld === "stopped" ? "اخفي الموقوفين" : `اعرض الموقوفين (${stopped.length})`}</Button>
        )}
        {archivedRows.length > 0 && (
          <Button variant="link" className="px-0" data-testid="show-archived" onClick={() => setShowOld((v) => v === "archived" ? "none" : "archived")}>{showOld === "archived" ? "العودة إلى الشركاء النشطين" : `المؤرشفين (${archivedRows.length})`}</Button>
        )}
      </div>

      {adding && <PartnerWizard resume={resume ?? undefined} onClose={() => { setAdding(false); setResume(null); }} onDone={load} onSetPay={setPayFor} />}
      {payCards && <PartnerPayDialog cards={payCards} active={active} shares={shareOf} rules={rules} onClose={() => setPayFor(null)} onDone={load} />}
      {money && <PartnerMoneyDialog kind={money.kind} cards={money.cards} active={active} onClose={() => setMoney(null)} onDone={load} />}
    </div>
  );
}

const TONE = { primary: "text-primary", success: "text-success", destructive: "text-destructive", warning: "text-warning" } as const;

function Num({ label, v, tone, strong }: { label: string; v: number; tone?: "primary" | "success" | "destructive" | "warning"; strong?: boolean }) {
  const c = tone ? TONE[tone] : "";
  return (
    <div className="rounded-lg bg-muted/40 p-2">
      <div className="text-muted-foreground">{label}</div>
      <div className={`mt-1 ${strong ? "font-extrabold text-sm" : "font-semibold"} ${c}`}>{formatEGP(v)}</div>
    </div>
  );
}

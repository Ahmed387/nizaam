import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AdminLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { CalendarClock, Lock, PieChart, Plus, ExternalLink, Save, ShieldAlert } from "lucide-react";
import { cairoTodayDay } from "@/lib/cairoDate";

const fmt = (n: number) => Number(n || 0).toLocaleString("en-EG", { maximumFractionDigits: 2 });

type Period = { id: string; name: string; period_start: string; period_end: string; status: string; net_profit: number | null; closed_at: string | null; closing_entry_id: string | null };
type Partner = { id: string; name: string; capital_share: number; is_active: boolean };
type Distribution = { id: string; distribution_date: string; total_amount: number; status: string; journal_entry_id: string | null; fiscal_period_id: string | null; notes: string | null };

const DEFAULT_CLOSE_MMDD = "12-31";

export default function FiscalClosing() {
  const { tenantId, isOwner } = useAuth();
  const [periods, setPeriods] = useState<Period[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [distributions, setDistributions] = useState<Distribution[]>([]);
  const [closeMMDD, setCloseMMDD] = useState<string>(DEFAULT_CLOSE_MMDD);
  const [savingSetting, setSavingSetting] = useState(false);

  const today = cairoTodayDay();
  const [openPeriod, setOpenPeriod] = useState(false);
  const [openDist, setOpenDist] = useState(false);
  const [closeTarget, setCloseTarget] = useState<Period | null>(null);
  const [closeReason, setCloseReason] = useState("");
  const [closeConfirmText, setCloseConfirmText] = useState("");
  const [closeBusy, setCloseBusy] = useState(false);
  const y = new Date().getFullYear();
  const [pForm, setPForm] = useState({ name: `السنة المالية ${y}`, period_start: `${y}-01-01`, period_end: `${y}-12-31` });
  const [dForm, setDForm] = useState({ fiscal_period_id: "", total_amount: "", distribution_date: today, notes: "" });
  const [preview, setPreview] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const settingKey = tenantId ? `fiscal_close_date_${tenantId}` : "";

  const load = async () => {
    if (!tenantId) return;
    const [p, e, d, s] = await Promise.all([
      supabase.from("fiscal_periods" as any).select("*").eq("tenant_id", tenantId).order("period_end", { ascending: false }),
      supabase.from("equity_partners" as any).select("id,name,capital_share,is_active").eq("tenant_id", tenantId).eq("is_active", true),
      supabase.from("profit_distributions" as any).select("*").eq("tenant_id", tenantId).order("distribution_date", { ascending: false }).limit(50),
      supabase.from("settings" as any).select("value").eq("key", settingKey).maybeSingle(),
    ]);
    setPeriods((p.data as any) ?? []);
    setPartners((e.data as any) ?? []);
    setDistributions((d.data as any) ?? []);
    const savedMMDD = (s.data as any)?.value?.mmdd;
    if (savedMMDD && /^\d{2}-\d{2}$/.test(savedMMDD)) {
      setCloseMMDD(savedMMDD);
      setPForm(f => ({ ...f, period_end: `${y}-${savedMMDD}` }));
    }
  };
  useEffect(() => { load(); }, [tenantId]);

  const totalShare = partners.reduce((s, p) => s + Number(p.capital_share || 0), 0);
  const previewAmount = Number(dForm.total_amount) || 0;

  // Fetch server-side preview whenever amount / period changes — matches actual distribute_profits logic
  useEffect(() => {
    if (!tenantId || !openDist) { setPreview(null); return; }
    const per = periods.find(p => p.id === dForm.fiscal_period_id);
    const from = per?.period_start || `${y}-01-01`;
    const to = per?.period_end || `${y}-12-31`;
    const amt = previewAmount > 0 ? previewAmount : null;
    let cancelled = false;
    setPreviewLoading(true);
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc("preview_flexible_distribution" as any, {
        p_tenant_id: tenantId, p_from: from, p_to: to, p_amount: amt,
      }) as any;
      if (cancelled) return;
      setPreviewLoading(false);
      if (error) { setPreview(null); return; }
      setPreview(data);
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [tenantId, openDist, dForm.fiscal_period_id, previewAmount, periods, y]);


  const saveCloseDate = async () => {
    if (!tenantId) return;
    if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(closeMMDD)) {
      toast.error("صيغة غير صحيحة — استخدم MM-DD (مثلاً 01-07)");
      return;
    }
    setSavingSetting(true);
    const { error } = await supabase.from("settings" as any).upsert({
      key: settingKey, value: { mmdd: closeMMDD } as any, tenant_id: tenantId,
    } as any, { onConflict: "scope,key" });
    setSavingSetting(false);
    if (error) { toast.error(error.message); return; }
    toast.success("تم حفظ تاريخ الإقفال الافتراضي");
    setPForm(f => ({ ...f, period_end: `${y}-${closeMMDD}` }));
  };

  const createPeriod = async () => {
    if (!tenantId) return;
    if (!pForm.name.trim()) { toast.error("أدخل اسم الفترة"); return; }
    const { error } = await supabase.from("fiscal_periods" as any).insert({
      tenant_id: tenantId, name: pForm.name.trim(),
      period_start: pForm.period_start, period_end: pForm.period_end,
    });
    if (error) { toast.error(error.message); return; }
    toast.success("تم إنشاء الفترة");
    setOpenPeriod(false); load();
  };

  const daysAfterEnd = (endStr: string) => {
    const end = new Date(endStr + "T00:00:00");
    const now = new Date(); now.setHours(0, 0, 0, 0);
    return Math.floor((now.getTime() - end.getTime()) / 86400000);
  };
  const isYearEnd = (p: Period) => !periods.some(o => o.period_start > p.period_end);
  const canCloseNow = (p: Period): { ok: boolean; reason?: string } => {
    if (p.status === "closed") return { ok: false, reason: "مغلقة بالفعل" };
    const d = daysAfterEnd(p.period_end);
    if (d < 0) return { ok: false, reason: `الفترة ما زالت مفتوحة — تنتهي ${p.period_end}` };
    if (d > 14 && !isYearEnd(p)) return { ok: false, reason: "انتهت فترة الإقفال (14 يوم) — تواصل مع الدعم" };
    return { ok: true };
  };

  const openCloseDialog = (p: Period) => {
    if (!isOwner) { toast.error("غير مصرح — فقط صاحب الشركة يمكنه الإقفال"); return; }
    const chk = canCloseNow(p);
    if (!chk.ok) { toast.error(chk.reason || "لا يمكن الإقفال الآن"); return; }
    setCloseReason(""); setCloseConfirmText(""); setCloseTarget(p);
  };

  const confirmClose = async () => {
    if (!closeTarget) return;
    if (closeReason.trim().length < 5) { toast.error("اكتب سبب الإقفال (5 أحرف على الأقل)"); return; }
    if (closeConfirmText.trim() !== "أؤكد") { toast.error('اكتب "أؤكد" للمتابعة'); return; }
    setCloseBusy(true);
    const { data, error } = await supabase.rpc("close_fiscal_period" as any, {
      p_period_id: closeTarget.id, p_reason: closeReason.trim(),
    }) as any;
    setCloseBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success(`تم الإقفال — صافي الربح: ${fmt(Number(data?.net_profit || 0))} ج.م`);

    const periodEnd = closeTarget.period_end;
    setCloseTarget(null);
    try {
      const closedYear = new Date(periodEnd).getFullYear();
      const nextYear = closedYear + 1;
      const nextStart = `${nextYear}-01-01`;
      const nextEnd = `${nextYear}-${closeMMDD}`;
      const nextName = `السنة المالية ${nextYear}`;
      const { data: existing } = await supabase.from("fiscal_periods" as any)
        .select("id").eq("tenant_id", tenantId).eq("period_start", nextStart).maybeSingle();
      if (!existing) {
        const { error: insErr } = await supabase.from("fiscal_periods" as any).insert({
          tenant_id: tenantId, name: nextName, period_start: nextStart, period_end: nextEnd,
        });
        if (!insErr) toast.success(`تم فتح ${nextName} تلقائياً (${nextStart} → ${nextEnd})`);
      }
    } catch {}
    load();
  };


  const doDistribute = async () => {
    if (!tenantId) return;
    const amt = Number(dForm.total_amount);
    if (!amt || amt <= 0) { toast.error("أدخل مبلغ التوزيع"); return; }
    if (partners.length === 0) { toast.error("لا يوجد شركاء نشطين"); return; }
    const per = periods.find(p => p.id === dForm.fiscal_period_id);
    const { error } = await supabase.rpc("distribute_profits" as any, {
      p_tenant_id: tenantId,
      p_fiscal_period_id: dForm.fiscal_period_id || null,
      p_total_amount: amt,
      p_distribution_date: dForm.distribution_date,
      p_notes: dForm.notes || null,
      p_period_from: per?.period_start || `${y}-01-01`,
      p_period_to: per?.period_end || `${y}-12-31`,
    });
    if (error) { toast.error(error.message); return; }
    toast.success("تم توزيع الأرباح");
    setOpenDist(false);
    setDForm({ fiscal_period_id: "", total_amount: "", distribution_date: today, notes: "" });
    load();
  };

  return (
    <AdminLayout>
      <div dir="rtl" className="text-right space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <PageHeader title="الإغلاق المحاسبي وتوزيع الأرباح" subtitle="إقفال الفترات المالية وتوزيع صافي الأرباح على الشركاء" />
          <Button asChild variant="default">
            <Link to="/admin/accounting/flexible-distribution">
              <PieChart className="w-4 h-4 ml-1" />توزيع أرباح مرن (بدون إقفال)
            </Link>
          </Button>
        </div>

        {/* Fiscal Close Date Setting */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarClock className="w-5 h-5 text-primary" />
              تاريخ الإقفال السنوي الافتراضي
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-end gap-3 flex-wrap">
              <div className="flex-1 min-w-[200px]">
                <FieldTitle>MM-DD (مثال: 01-07 = 7 يناير)</FieldTitle>
                <Input
                  value={closeMMDD}
                  onChange={e => setCloseMMDD(e.target.value)}
                  placeholder="12-31"
                  className="ltr text-center font-mono"
                />
              </div>
              <Button onClick={saveCloseDate} disabled={savingSetting} className="gap-1">
                <Save className="w-4 h-4" /> حفظ
              </Button>
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              الفترة الجديدة تبدأ دائماً من <b>1 يناير</b> من السنة القادمة بعد أي إقفال — حتى لو الإقفال بعد نهاية السنة (لتغطية الأقساط المتبقية).
            </p>
          </CardContent>
        </Card>



        {/* Fiscal Periods */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2"><CalendarClock className="w-5 h-5 text-primary" />الفترات المحاسبية</CardTitle>
            <Dialog open={openPeriod} onOpenChange={setOpenPeriod}>
              <DialogTrigger asChild><Button size="sm"><Plus className="w-4 h-4 ml-1" />فترة جديدة</Button></DialogTrigger>
              <DialogContent dir="rtl">
                <DialogHeader><DialogTitle>إنشاء فترة محاسبية</DialogTitle></DialogHeader>
                <div className="space-y-3">
                  <div><FieldTitle>الاسم</FieldTitle><Input value={pForm.name} onChange={e => setPForm({ ...pForm, name: e.target.value })} /></div>
                  <div className="grid grid-cols-2 gap-3">
                    <div><FieldTitle>من</FieldTitle><Input type="date" value={pForm.period_start} onChange={e => setPForm({ ...pForm, period_start: e.target.value })} /></div>
                    <div><FieldTitle>إلى</FieldTitle><Input type="date" value={pForm.period_end} onChange={e => setPForm({ ...pForm, period_end: e.target.value })} /></div>
                  </div>
                </div>
                <DialogFooter><Button onClick={createPeriod}>حفظ</Button></DialogFooter>
              </DialogContent>
            </Dialog>
          </CardHeader>
          <CardContent>
            {periods.length === 0 ? <div className="text-muted-foreground text-center py-8">لا توجد فترات</div> : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead className="text-right">الاسم</TableHead>
                  <TableHead className="text-right">الفترة</TableHead>
                  <TableHead className="text-right">الحالة</TableHead>
                  <TableHead className="text-right">صافي الربح</TableHead>
                  <TableHead className="text-right">قيد الإقفال</TableHead>
                  <TableHead></TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {periods.map(p => (
                    <TableRow key={p.id}>
                      <TableCell className="font-medium">{p.name}</TableCell>
                      <TableCell>{p.period_start} → {p.period_end}</TableCell>
                      <TableCell>
                        <Badge variant={p.status === "closed" ? "default" : "outline"}>
                          {p.status === "closed" ? "مغلقة" : "مفتوحة"}
                        </Badge>
                      </TableCell>
                      <TableCell className={Number(p.net_profit || 0) >= 0 ? "text-success" : "text-destructive"}>
                        {p.net_profit != null ? fmt(Number(p.net_profit)) : "—"}
                      </TableCell>
                      <TableCell>
                        {p.closing_entry_id ? (
                          <Link className="text-primary hover:underline inline-flex items-center gap-1" to={`/admin/accounting/journal/${p.closing_entry_id}`}>
                            <ExternalLink className="w-3 h-3" />عرض
                          </Link>
                        ) : "—"}
                      </TableCell>
                      <TableCell>
                        {p.status === "closed" ? (
                          <Badge variant="default">مغلقة</Badge>
                        ) : (() => {
                          const chk = canCloseNow(p);
                          const disabled = !isOwner || !chk.ok;
                          const tip = !isOwner
                            ? "فقط صاحب الشركة يمكنه الإقفال"
                            : chk.ok ? "" : chk.reason || "";
                          const btn = (
                            <Button size="sm" variant="outline" disabled={disabled}
                              onClick={() => openCloseDialog(p)}>
                              <Lock className="w-4 h-4 ml-1" />إقفال
                            </Button>
                          );
                          return tip ? (
                            <TooltipProvider><Tooltip>
                              <TooltipTrigger asChild><span>{btn}</span></TooltipTrigger>
                              <TooltipContent>{tip}</TooltipContent>
                            </Tooltip></TooltipProvider>
                          ) : btn;
                        })()}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {/* Profit Distribution */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2"><PieChart className="w-5 h-5 text-primary" />توزيع الأرباح</CardTitle>
            <Dialog open={openDist} onOpenChange={setOpenDist}>
              <DialogTrigger asChild><Button size="sm" disabled={partners.length === 0}><Plus className="w-4 h-4 ml-1" />توزيع جديد</Button></DialogTrigger>
              <DialogContent dir="rtl" className="max-w-lg">
                <DialogHeader><DialogTitle>توزيع أرباح على الشركاء</DialogTitle></DialogHeader>
                <div className="space-y-3">
                  <div>
                    <FieldTitle>الفترة المحاسبية (اختياري)</FieldTitle>
                    <Select value={dForm.fiscal_period_id || "none"} onValueChange={v => setDForm({ ...dForm, fiscal_period_id: v === "none" ? "" : v })}>
                      <SelectTrigger><SelectValue placeholder="اختر" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">بدون ربط بفترة</SelectItem>
                        {periods.filter(p => p.status === "closed").map(p => (
                          <SelectItem key={p.id} value={p.id}>{p.name} (ربح: {fmt(Number(p.net_profit || 0))})</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div><FieldTitle required>المبلغ الإجمالي</FieldTitle><Input type="number" value={dForm.total_amount} onChange={e => setDForm({ ...dForm, total_amount: e.target.value })} /></div>
                    <div><FieldTitle>تاريخ التوزيع</FieldTitle><Input type="date" value={dForm.distribution_date} onChange={e => setDForm({ ...dForm, distribution_date: e.target.value })} /></div>
                  </div>
                  <div><FieldTitle>ملاحظات</FieldTitle><Textarea rows={2} value={dForm.notes} onChange={e => setDForm({ ...dForm, notes: e.target.value })} /></div>

                  {/* Preview — server-side via preview_flexible_distribution (matches actual distribute_profits exactly) */}
                  <div className="border rounded-lg p-3 bg-muted/30">
                    <div className="flex items-center justify-between mb-2">
                      <div className="font-semibold text-sm">معاينة التوزيع (من قاعدة البيانات)</div>
                      {previewLoading && <span className="text-xs text-muted-foreground">جاري الحساب...</span>}
                    </div>
                    {(() => {
                      const rows = (preview?.partners as any[]) || [];
                      const sumPct = rows.reduce((s, r) => s + Number(r.share_pct || 0), 0);
                      const sumNet = rows.reduce((s, r) => s + Number(r.net_payable || 0), 0);
                      const sumOffset = rows.reduce((s, r) => s + Number(r.advance_offset || 0), 0);
                      const sharesValid = rows.length === 0 || Math.abs(sumPct - 100) < 0.5;
                      return (
                        <>
                          <Table noFilter>
                            <TableHeader><TableRow>
                              <TableHead className="text-right">الشريك</TableHead>
                              <TableHead className="text-right">النسبة</TableHead>
                              <TableHead className="text-right">النصيب</TableHead>
                              <TableHead className="text-right">خصم سلف</TableHead>
                              <TableHead className="text-right">صافي مستحق</TableHead>
                            </TableRow></TableHeader>
                            <TableBody>
                              {rows.length === 0 ? (
                                <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">أدخل مبلغ للمعاينة</TableCell></TableRow>
                              ) : rows.map((r: any) => (
                                <TableRow key={r.partner_id}>
                                  <TableCell>{r.name}</TableCell>
                                  <TableCell>{Number(r.share_pct).toFixed(2)}%</TableCell>
                                  <TableCell className="font-medium">{fmt(Number(r.gross))}</TableCell>
                                  <TableCell className="text-warning">{Number(r.advance_offset) > 0 ? fmt(Number(r.advance_offset)) : "—"}</TableCell>
                                  <TableCell className="font-semibold text-success">{fmt(Number(r.net_payable))}</TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                          {rows.length > 0 && (
                            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                              <Badge variant={sharesValid ? "default" : "destructive"}>
                                مجموع النسب: {sumPct.toFixed(2)}% {sharesValid ? "✓" : "⚠️ لا يساوي 100%"}
                              </Badge>
                              <Badge variant="outline">إجمالي خصم السلف: {fmt(sumOffset)}</Badge>
                              <Badge variant="outline">إجمالي الصافي المستحق: {fmt(sumNet)}</Badge>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
                <DialogFooter><Button onClick={doDistribute}>تنفيذ التوزيع</Button></DialogFooter>
              </DialogContent>
            </Dialog>
          </CardHeader>
          <CardContent>
            {distributions.length === 0 ? <div className="text-muted-foreground text-center py-8">لا توجد توزيعات</div> : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead className="text-right">التاريخ</TableHead>
                  <TableHead className="text-right">الفترة</TableHead>
                  <TableHead className="text-right">المبلغ</TableHead>
                  <TableHead className="text-right">الحالة</TableHead>
                  <TableHead className="text-right">القيد</TableHead>
                  <TableHead className="text-right">ملاحظات</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {distributions.map(d => {
                    const per = periods.find(p => p.id === d.fiscal_period_id);
                    return (
                      <TableRow key={d.id}>
                        <TableCell>{d.distribution_date}</TableCell>
                        <TableCell>{per?.name || "—"}</TableCell>
                        <TableCell className="font-medium">{fmt(d.total_amount)}</TableCell>
                        <TableCell><Badge variant={d.status === "posted" ? "default" : "outline"}>{d.status === "posted" ? "مرحّل" : d.status}</Badge></TableCell>
                        <TableCell>
                          {d.journal_entry_id ? (
                            <Link className="text-primary hover:underline inline-flex items-center gap-1" to={`/admin/accounting/journal/${d.journal_entry_id}`}>
                              <ExternalLink className="w-3 h-3" />عرض
                            </Link>
                          ) : "—"}
                        </TableCell>
                        <TableCell className="max-w-[200px] truncate">{d.notes || "—"}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <AlertDialog open={!!closeTarget} onOpenChange={(o) => { if (!o && !closeBusy) { setCloseTarget(null); setCloseReason(""); setCloseConfirmText(""); } }}>
          <AlertDialogContent dir="rtl" className="max-w-lg">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-destructive flex items-center gap-2">
                <ShieldAlert className="w-5 h-5" />
                ⚠️ إقفال نهائي غير قابل للتراجع
              </AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2 text-right">
                  <div>
                    ستُغلق الفترة <b>{closeTarget?.name}</b> ({closeTarget?.period_start} → {closeTarget?.period_end}).
                  </div>
                  <ul className="list-disc pr-5 space-y-1 text-sm">
                    <li>سيتم إنشاء <b>قيد إقفال تلقائي</b> يرحّل الإيرادات والمصروفات.</li>
                    <li>سيتم <b>إغلاق الفترة</b> ومنع أي تعديل على قيودها.</li>
                    <li>صافي الربح سيتم تحويله لحساب <b>الأرباح المحتجزة</b>.</li>
                    <li>الفترة الجديدة ستفتح تلقائياً من 1 يناير للسنة القادمة.</li>
                    <li className="text-destructive font-semibold">لا يمكن التراجع بعد التنفيذ.</li>
                  </ul>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-3">
              <div>
                <FieldTitle>سبب الإقفال * (5 أحرف على الأقل)</FieldTitle>
                <Textarea rows={2} value={closeReason} onChange={e => setCloseReason(e.target.value)}
                  placeholder="مثال: إقفال نهاية السنة المالية 2026" />
                <div className="text-xs text-muted-foreground mt-1">{closeReason.trim().length}/5</div>
              </div>
              <div>
                <FieldTitle>اكتب <b>أؤكد</b> للمتابعة</FieldTitle>
                <Input value={closeConfirmText} onChange={e => setCloseConfirmText(e.target.value)} placeholder="أؤكد" />
              </div>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={closeBusy}>إلغاء</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => { e.preventDefault(); confirmClose(); }}
                disabled={closeBusy || closeReason.trim().length < 5 || closeConfirmText.trim() !== "أؤكد"}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                {closeBusy ? "جاري الإقفال..." : "تأكيد الإقفال"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </AdminLayout>
  );
}

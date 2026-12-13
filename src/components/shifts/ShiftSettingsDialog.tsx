import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useMemo, useState } from "react";
import { Loader2, MapPin, Save, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ShiftBlindSettings } from "@/components/shifts/ShiftBlindSettings";
import { ShiftPeopleTab } from "@/components/shifts/ShiftPeopleTab";
import { fetchShiftSettings, getLocation, saveShiftSettings, settingsProblem, type ShiftSettings } from "@/lib/shiftWatch";

/**
 * «إعدادات الورديات» (0369, owner 2026-12-11 «كل حاجة تخص الورديات تكون موجودة بصفحة سجل الورديات … اقدر اظبط
 * الاعدادات»): per branch — the closing-time message, the auto-close, «هل أنت موجود؟», the branch's place; plus the
 * company switch «إخفاء المتوقع». Owner / admin only (the server checks again).
 */
export function ShiftSettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [list, setList] = useState<ShiftSettings[] | null>(null);
  const [branch, setBranch] = useState("");
  const [f, setF] = useState<ShiftSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [locBusy, setLocBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    fetchShiftSettings().then((l) => { setList(l); const b = branch && l.find((x) => x.branch_id === branch) ? branch : l[0]?.branch_id ?? ""; setBranch(b); })
      .catch((e) => toast.error(e?.message ?? "تعذّر تحميل الإعدادات"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => { setF(list?.find((x) => x.branch_id === branch) ?? null); }, [list, branch]);

  const problem = useMemo(() => (f ? settingsProblem(f) : null), [f]);
  const set = (p: Partial<ShiftSettings>) => setF((x) => (x ? { ...x, ...p } : x));
  const num = (v: string) => (v === "" ? (NaN as any) : Number(v));

  const save = async () => {
    if (!f || problem) return toast.error(problem ?? "اختر الفرع");
    setBusy(true);
    try {
      const saved = await saveShiftSettings(f.branch_id, f);
      setList((l) => (l ?? []).map((x) => (x.branch_id === saved.branch_id ? saved : x)));
      toast.success(`تم حفظ إعدادات ورديات ${saved.name}`);
    } catch (e: any) { toast.error(e?.message ?? "تعذّر الحفظ"); } finally { setBusy(false); }
  };

  const hereNow = async () => {
    setLocBusy(true);
    const g = await getLocation(10000);
    setLocBusy(false);
    if (g.geo_status !== "ok") return toast.error(g.geo_status === "denied" ? "رفض المتصفح إعطاء الموقع — اسمح بالموقع من إعدادات المتصفح" : "تعذّر معرفة الموقع من هذا الجهاز");
    set({ geo_lat: Number(g.lat!.toFixed(6)), geo_lng: Number(g.lng!.toFixed(6)) });
    toast.success(`تم أخذ موقعك الحالي (دقة ${g.accuracy} متر) — اضغط «حفظ»`);
  };

  return (
    <FormShell open={open} onOpenChange={onOpenChange} wide testId="shift-settings" icon={<Settings2 className="h-5 w-5" />}
      title="إعدادات الورديات" subtitle={f?.name}
      description="كل ما يخص الورديات لكل فرع: القفل التلقائي ورسالته، سؤال «هل أنت موجود؟»، مكان الفرع، إخفاء المتوقع، ومن يفتح وردية."
      chips={f ? [
        { label: "القفل التلقائي", value: `${f.auto_close_hours || "—"} ساعة` },
        { label: "هل أنت موجود؟", value: f.presence_enabled ? `كل ${f.presence_every_minutes} دقيقة` : "متوقف" },
        { label: "مكان الفرع", value: f.geo_lat != null ? `محدد (${f.geo_radius_m} متر)` : "غير محدد" },
      ] : []}
      primaryLabel={<><Save className="h-4 w-4 me-1" />حفظ إعدادات الفرع</>} onPrimary={save} busy={busy} problem={problem} primaryTestId="ss-save" backLabel="إغلاق">
        {!list ? <div className="flex justify-center p-8"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div> : (
          <div className="space-y-4">
            <div>
              <FieldTitle>الفرع</FieldTitle>
              <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={branch} onChange={(e) => setBranch(e.target.value)} data-testid="ss-branch">
                {list.map((b) => <option key={b.branch_id} value={b.branch_id}>{b.name}</option>)}
              </select>
            </div>
            {f && (
              <Tabs defaultValue="close">
                <TabsList className="flex flex-wrap h-auto">
                  <TabsTrigger value="close">القفل التلقائي والرسالة</TabsTrigger>
                  <TabsTrigger value="presence">هل أنت موجود؟</TabsTrigger>
                  <TabsTrigger value="place">مكان الفرع</TabsTrigger>
                  <TabsTrigger value="blind">إخفاء المتوقع</TabsTrigger>
                  <TabsTrigger value="people" data-testid="ss-people-tab">من يفتح وردية</TabsTrigger>
                </TabsList>

                <TabsContent value="close" className="space-y-3 pt-3">
                  <ShellField label="تُقفل الوردية تلقائيًا بعد (ساعة)" hint="من وقت فتحها. تُقفل «بدون عدّ» ويُعدّ الدرج عند فتح الوردية التالية.">
                    <Input type="number" min={1} max={72} value={Number.isNaN(f.auto_close_hours) ? "" : f.auto_close_hours} onChange={(e) => set({ auto_close_hours: num(e.target.value) })} data-testid="ss-hours" />
                  </ShellField>
                  <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                    <span><span className="font-semibold">رسالة «الوردية ستُقفل قريبًا»</span><span className="block text-xs text-muted-foreground">تظهر أسفل الشاشة قبل القفل التلقائي.</span></span>
                    <Switch checked={f.long_alert_enabled} onCheckedChange={(v) => set({ long_alert_enabled: v })} data-testid="ss-alert-on" />
                  </label>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <ShellField label="تظهر قبل القفل بـ (دقيقة)"><Input type="number" min={0} max={1440} disabled={!f.long_alert_enabled} value={Number.isNaN(f.alert_lead_minutes) ? "" : f.alert_lead_minutes} onChange={(e) => set({ alert_lead_minutes: num(e.target.value) })} data-testid="ss-lead" /></ShellField>
                    <ShellField label="تتكرر بعد «تأجيل» كل (دقيقة)"><Input type="number" min={5} max={1440} disabled={!f.long_alert_enabled} value={Number.isNaN(f.long_alert_repeat_minutes) ? "" : f.long_alert_repeat_minutes} onChange={(e) => set({ long_alert_repeat_minutes: num(e.target.value) })} data-testid="ss-repeat" /></ShellField>
                  </div>
                  <ShellField label="من يرى الرسالة">
                    <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" disabled={!f.long_alert_enabled} value={f.alert_audience} onChange={(e) => set({ alert_audience: e.target.value as any })} data-testid="ss-audience">
                      <option value="all">الكاشير والمالك والمديرون</option>
                      <option value="cashier">كاشير فقط</option>
                    </select>
                  </ShellField>
                  {!problem && (
                    <EffectBox testId="ss-close-effect">
                      <EffectLine label="الوردية مفتوحة" before={`${f.auto_close_hours} ساعة`} after="تُقفل تلقائيًا بدون عدّ" warn />
                      {f.long_alert_enabled && <EffectLine label="قبلها بـ" before={`${f.alert_lead_minutes} دقيقة`} after={f.alert_audience === "cashier" ? "تظهر الرسالة للكاشير" : "تظهر الرسالة له وللمالك والمديرين"} />}
                    </EffectBox>
                  )}
                </TabsContent>

                <TabsContent value="presence" className="space-y-3 pt-3">
                  <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                    <span><span className="font-semibold">سؤال «هل أنت موجود؟»</span><span className="block text-xs text-muted-foreground">سؤال قصير (عن النظام أو معلومة عامة) يتأكد أن الكاشير أمام الجهاز. لا يظهر أثناء كتابته.</span></span>
                    <Switch checked={f.presence_enabled} onCheckedChange={(v) => set({ presence_enabled: v })} data-testid="ss-presence-on" />
                  </label>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <ShellField label="السؤال كل (دقيقة)"><Input type="number" min={10} max={720} disabled={!f.presence_enabled} value={Number.isNaN(f.presence_every_minutes) ? "" : f.presence_every_minutes} onChange={(e) => set({ presence_every_minutes: num(e.target.value) })} data-testid="ss-every" /></ShellField>
                    <ShellField label="رسالة ثانية بجرس بعد (دقيقة)"><Input type="number" min={1} max={60} disabled={!f.presence_enabled} value={Number.isNaN(f.presence_reply_minutes) ? "" : f.presence_reply_minutes} onChange={(e) => set({ presence_reply_minutes: num(e.target.value) })} data-testid="ss-reply" /></ShellField>
                    <ShellField label="ثم تُقفل الوردية بعد (دقيقة)"><Input type="number" min={1} max={120} disabled={!f.presence_enabled} value={Number.isNaN(f.presence_close_minutes) ? "" : f.presence_close_minutes} onChange={(e) => set({ presence_close_minutes: num(e.target.value) })} data-testid="ss-close" /></ShellField>
                  </div>
                  {f.presence_enabled && !problem && (
                    <EffectBox testId="ss-presence-example" note="الإجابة الخاطئة تُثبت الوجود أيضًا، وتظهر له الإجابة الصحيحة. وإذا أُغلق الجهاز تُقفل الوردية في نفس الموعد.">
                      <EffectLine label="بعد آخر رد بـ" before={`${f.presence_every_minutes} دقيقة`} after="يظهر السؤال" />
                      <EffectLine label="بدون رد بعد" before={`${f.presence_reply_minutes} دقيقة`} after="رسالة ثانية بجرس" />
                      <EffectLine label="بدون رد بعد" before={`${f.presence_close_minutes} دقيقة أخرى`} after="تُقفل الوردية بدون عدّ ويُسجَّل خروجه" warn />
                    </EffectBox>
                  )}
                </TabsContent>

                <TabsContent value="place" className="space-y-3 pt-3">
                  <div className="text-xs text-muted-foreground">عند فتح الوردية أو قفلها يُحفظ موقع الجهاز. إذا كان أبعد من النطاق أو رفض الموظف إعطاء الموقع يصلك إشعار.</div>
                  <Button type="button" variant="outline" onClick={hereNow} disabled={locBusy} data-testid="ss-here">
                    {locBusy ? <Loader2 className="h-4 w-4 animate-spin me-1" /> : <MapPin className="h-4 w-4 me-1" />}خذ موقعي الآن (وأنا داخل الفرع)
                  </Button>
                  <div className="grid sm:grid-cols-3 gap-3">
                    <ShellField label="خط العرض"><Input dir="ltr" value={f.geo_lat ?? ""} onChange={(e) => set({ geo_lat: e.target.value === "" ? null : Number(e.target.value) })} data-testid="ss-lat" /></ShellField>
                    <ShellField label="خط الطول"><Input dir="ltr" value={f.geo_lng ?? ""} onChange={(e) => set({ geo_lng: e.target.value === "" ? null : Number(e.target.value) })} data-testid="ss-lng" /></ShellField>
                    <ShellField label="النطاق المسموح (متر)"><Input type="number" min={20} max={20000} value={Number.isNaN(f.geo_radius_m) ? "" : f.geo_radius_m} onChange={(e) => set({ geo_radius_m: num(e.target.value) })} data-testid="ss-radius" /></ShellField>
                  </div>
                  {f.geo_lat != null && f.geo_lng != null && (
                    <a className="text-xs text-primary underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${f.geo_lat},${f.geo_lng}`}>افتح المكان على الخريطة</a>
                  )}
                  {f.geo_lat == null && <div className="text-xs text-warning">لم يُحدَّد مكان هذا الفرع بعد — يُحفظ موقع الجهاز بدون حساب المسافة.</div>}
                </TabsContent>

                <TabsContent value="blind" className="pt-3"><ShiftBlindSettings /></TabsContent>
                <TabsContent value="people" className="pt-3"><ShiftPeopleTab branchId={f.branch_id} /></TabsContent>
              </Tabs>
            )}
          </div>
        )}
    </FormShell>
  );
}

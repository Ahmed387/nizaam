import { useEffect, useState } from "react";
import { Loader2, MapPin, MonitorSmartphone } from "lucide-react";
import { FormShell } from "@/components/forms/FormShell";
import { Badge } from "@/components/ui/badge";
import { shortDateTime } from "@/lib/shiftRows";
import { deviceLabel, fetchShiftDevices, type ShiftDeviceRow } from "@/lib/shiftWatch";

/** «الجهاز والموقع» of one shift (0369): who opened / closed it, from which device and where. */
export function ShiftDevicesDialog({ shiftId, title, onClose }: { shiftId: string | null; title?: string; onClose: () => void }) {
  const [rows, setRows] = useState<ShiftDeviceRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!shiftId) return;
    setRows(null); setErr(null);
    fetchShiftDevices(shiftId).then(setRows).catch((e) => setErr(e?.message ?? "تعذّر التحميل"));
  }, [shiftId]);
  return (
    <FormShell open={!!shiftId} onOpenChange={(o) => !o && onClose()} testId="shift-devices" icon={<MonitorSmartphone className="h-5 w-5" />} tone="info"
      title="الجهاز والموقع" subtitle={title} description="من أي جهاز ومن أي مكان فُتحت الوردية وأُغلقت."
      chips={rows ? [{ label: "مرات", value: rows.length }, { label: "بعيد عن الفرع", value: rows.filter((r) => r.outside || r.geo_status !== "ok").length }] : []}
      primaryLabel="تم" onPrimary={onClose} backLabel="رجوع">
        {err ? <div className="text-sm text-destructive">{err}</div> : !rows ? <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
          : rows.length === 0 ? <div className="text-sm text-muted-foreground">لا توجد بيانات جهاز لهذه الوردية (فُتحت قبل تفعيل هذه الميزة أو من شاشة قديمة).</div>
          : (
          <div className="space-y-3">
            {rows.map((r, i) => (
              <div key={i} className="rounded-lg border p-3 text-sm space-y-1.5" data-testid="device-row">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">{r.kind === "open" ? "فتح الوردية" : "قفل الوردية"} — {r.by ?? "—"}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{shortDateTime(r.at)}</span>
                </div>
                <div>{deviceLabel(r.user_agent)} <span className="text-xs text-muted-foreground">({r.device_kind === "mobile" ? "موبايل / تابلت" : "كمبيوتر"}{r.screen ? ` — شاشة ${r.screen}` : ""})</span></div>
                <div className="text-xs text-muted-foreground">
                  عنوان الإنترنت: <span dir="ltr">{r.ip ?? "—"}</span>{r.time_zone ? ` — المنطقة الزمنية ${r.time_zone}` : ""}{r.device_token ? ` — رقم الجهاز ${r.device_token.slice(0, 8)}` : ""}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <MapPin className="h-4 w-4 text-primary" />
                  {r.geo_status !== "ok" ? <Badge variant="destructive">{r.geo_status === "denied" ? "رفض إعطاء الموقع" : "الجهاز لم يعطِ الموقع"}</Badge> : (<>
                    {r.distance_m == null ? <span className="text-xs">مكان الفرع غير محدد</span>
                      : r.outside ? <Badge variant="destructive">على بعد {r.distance_m} متر من الفرع</Badge>
                      : <Badge className="bg-success text-success-foreground">داخل الفرع ({r.distance_m} متر)</Badge>}
                    <a className="text-xs text-primary underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${r.lat},${r.lng}`}>افتح على الخريطة</a>
                    {r.accuracy_m != null && <span className="text-[11px] text-muted-foreground">(الدقة {Math.round(r.accuracy_m)} متر)</span>}
                  </>)}
                </div>
              </div>
            ))}
          </div>
        )}
    </FormShell>
  );
}

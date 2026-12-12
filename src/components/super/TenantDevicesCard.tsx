import { FieldTitle } from "@/components/forms/Field";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Monitor, Smartphone, Pencil, Trash2, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { rpcErrorText } from "@/lib/rpcError";
import { deviceLabel, kindLabel, usedText, type DeviceKind } from "@/lib/devices";
import { formatDateTime } from "@/lib/format";

type Dev = { id: string; kind: DeviceKind; name: string | null; status: string; is_owner_device: boolean; requested_by_name: string | null;
  requested_branch: string | null; created_at: string; approved_at: string | null; last_seen_at: string | null; last_user_name: string | null;
  user_agent: string | null; removed_at: string | null; removed_reason: string | null };
type Req = { id: string; device_id: string; device: string | null; kind: DeviceKind; status: string; reason: string | null; by: string | null; created_at: string };
type Data = { mode: "plan" | "custom" | "unlimited"; pc: number | null; mobile: number | null;
  limits: { mode: string; pc?: number | null; mobile?: number | null; source?: string; plan?: string };
  used: { pc: number; mobile: number }; devices: Dev[]; replace_requests: Req[] };

const STATUS: Record<string, string> = { active: "مسجَّل", pending: "بانتظار المالك", rejected: "مرفوض", removed: "أُزيل" };

/**
 * «أجهزة الشركة» for the platform owner (0325): how many computers / phones the company may use (its plan, a number of
 * its own, or بلا حد), every device with rename / change kind / remove, and the owner's «طلب استبدال» requests.
 */
export function TenantDevicesCard({ tenantId }: { tenantId: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [mode, setMode] = useState<Data["mode"]>("plan");
  const [pc, setPc] = useState("");
  const [mobile, setMobile] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ dev: Dev; name: string; kind: DeviceKind } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await (supabase.rpc as any)("super_tenant_devices", { p_tenant: tenantId });
    if (error) return toast.error(rpcErrorText(error));
    setD(data); setMode(data.mode); setPc(data.pc == null ? "" : String(data.pc)); setMobile(data.mobile == null ? "" : String(data.mobile));
  }, [tenantId]);
  useEffect(() => { load(); }, [load]);

  const saveLimits = async () => {
    setBusy(true);
    const { error } = await (supabase.rpc as any)("super_set_device_limits", {
      p_tenant: tenantId, p_mode: mode, p_pc: pc === "" ? null : Number(pc), p_mobile: mobile === "" ? null : Number(mobile),
    });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("تم حفظ عدد الأجهزة"); load();
  };
  const remove = async (dev: Dev, why: string) => {
    if (!window.confirm(`إزالة «${dev.name ?? "الجهاز"}» من أجهزة الشركة؟ سيُفرَّغ مكانه، ويُقفل النظام على من يفتح منه.`)) return;
    const { error } = await (supabase.rpc as any)("super_device_remove", { p_device: dev.id, p_reason: why });
    if (error) return toast.error(rpcErrorText(error));
    toast.success("أُزيل الجهاز — وصل إشعار لصاحب الشركة"); load();
  };
  const reject = async (r: Req) => {
    const note = window.prompt("سبب الرفض (يوصل لصاحب الشركة)", "") ?? "";
    const { error } = await (supabase.rpc as any)("super_device_replace_reject", { p_request: r.id, p_note: note });
    if (error) return toast.error(rpcErrorText(error));
    toast.success("رُفض الطلب"); load();
  };
  const saveEdit = async () => {
    if (!edit) return;
    const { error } = await (supabase.rpc as any)("super_device_edit", { p_device: edit.dev.id, p_name: edit.name, p_kind: edit.kind });
    if (error) return toast.error(rpcErrorText(error));
    setEdit(null); toast.success("تم تعديل الجهاز"); load();
  };

  if (!d) return <section id="devices" className="card-elevated p-6 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-primary" /></section>;
  const lim = d.limits;
  const pending = d.replace_requests.filter((r) => r.status === "pending");

  return (
    <section id="devices" className="card-elevated p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-extrabold text-lg">أجهزة الشركة</h2>
        <div className="text-sm text-muted-foreground">
          {lim.mode === "unlimited" ? "بلا حد" : lim.mode === "open" ? "لم يُحدَّد بعد — مفتوحة على أي جهاز"
            : `كمبيوتر ${usedText(d.used.pc, lim.pc ?? 0)} — موبايل ${usedText(d.used.mobile, lim.mobile ?? 0)}${lim.source === "plan" ? ` (من باقة ${lim.plan})` : ""}`}
        </div>
      </div>
      {lim.mode === "open" && (
        <div className="flex gap-2 rounded-lg bg-warning/10 text-warning p-3 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          لم يُحدَّد لهذه الشركة عدد أجهزة بعد (لا باقة ولا عدد خاص) — حدِّد لها عدداً أو اختر «بلا حد».</div>
      )}

      <div className="grid sm:grid-cols-4 gap-3 items-end">
        <div className="sm:col-span-2">
          <Label>عدد الأجهزة</Label>
          <div role="radiogroup" aria-label="عدد الأجهزة" className="flex flex-wrap gap-1.5 mt-1">
            {([["plan", "حسب الباقة"], ["custom", "عدد خاص"], ["unlimited", "بلا حد"]] as const).map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => setMode(v)}
                className={`rounded-lg border px-3 py-1.5 text-sm font-bold ${mode === v ? "bg-primary text-primary-foreground border-primary" : "hover:border-primary/50"}`}>{l}</button>
            ))}
          </div>
        </div>
        {mode === "custom" && (<>
          <div><FieldTitle htmlFor="dev-pc">كمبيوتر / لابتوب</FieldTitle><Input id="dev-pc" type="number" min={0} value={pc} onChange={(e) => setPc(e.target.value)} /></div>
          <div><FieldTitle htmlFor="dev-mob">موبايل / تابلت</FieldTitle><Input id="dev-mob" type="number" min={0} value={mobile} onChange={(e) => setMobile(e.target.value)} /></div>
        </>)}
      </div>
      <Button onClick={saveLimits} disabled={busy}>{busy && <Loader2 className="w-4 h-4 ml-1 animate-spin" />} حفظ عدد الأجهزة</Button>

      {pending.length > 0 && (
        <div className="rounded-lg border border-warning/50 p-3 space-y-2">
          <div className="font-bold text-sm">طلبات استبدال ({pending.length})</div>
          {pending.map((r) => {
            const dev = d.devices.find((x) => x.id === r.device_id);
            return (
              <div key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-bold">{r.device ?? "جهاز"}</span> ({kindLabel(r.kind)}) — {r.by ?? "—"}{r.reason ? ` — ${r.reason}` : ""} — {formatDateTime(r.created_at)}
                {dev && <Button size="sm" onClick={() => remove(dev, "استبدال بطلب صاحب الشركة")}><Check className="w-4 h-4 ml-1" /> موافقة (يُزال الجهاز)</Button>}
                <Button size="sm" variant="outline" onClick={() => reject(r)}><X className="w-4 h-4 ml-1" /> ارفض</Button>
              </div>
            );
          })}
        </div>
      )}

      <PermTableLess devices={d.devices} onEdit={(dev) => setEdit({ dev, name: dev.name ?? "", kind: dev.kind })} onRemove={(dev) => remove(dev, "أزاله صاحب المنصة")} />

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent dir="rtl">
          <DialogHeader><DialogTitle>تعديل الجهاز</DialogTitle></DialogHeader>
          {edit && (
            <div className="space-y-3">
              <div><FieldTitle htmlFor="dev-name">الاسم</FieldTitle><Input id="dev-name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
              <div role="radiogroup" aria-label="النوع" className="flex gap-2">
                {(["pc", "mobile"] as const).map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={edit.kind === k} onClick={() => setEdit({ ...edit, kind: k })}
                    className={`rounded-lg border px-3 py-1.5 text-sm font-bold ${edit.kind === k ? "bg-primary text-primary-foreground border-primary" : ""}`}>{kindLabel(k)}</button>
                ))}
              </div>
            </div>
          )}
          <DialogFooter className="gap-2"><Button variant="outline" onClick={() => setEdit(null)}>إلغاء</Button><Button onClick={saveEdit}>حفظ</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** the device list (plain rows: a few devices per company) */
function PermTableLess({ devices, onEdit, onRemove }: { devices: Dev[]; onEdit: (d: Dev) => void; onRemove: (d: Dev) => void }) {
  if (!devices.length) return <div className="text-sm text-muted-foreground">لا توجد أجهزة بعد — عندما يفتح صاحب الشركة النظام يُسجَّل جهازه.</div>;
  return (
    <div className="divide-y rounded-lg border">
      {devices.map((x) => (
        <div key={x.id} className={`flex flex-wrap items-center gap-3 p-3 ${x.status === "removed" || x.status === "rejected" ? "opacity-60" : ""}`}>
          {x.kind === "pc" ? <Monitor className="w-5 h-5 text-muted-foreground" aria-hidden="true" /> : <Smartphone className="w-5 h-5 text-muted-foreground" aria-hidden="true" />}
          <div className="min-w-0 flex-1">
            <div className="font-bold text-sm flex flex-wrap items-center gap-2">{x.name ?? `${kindLabel(x.kind)} — ${x.requested_by_name ?? ""}`}
              <Badge variant="outline">{STATUS[x.status] ?? x.status}</Badge>
              {x.is_owner_device && <Badge>جهاز المالك الأول</Badge>}
            </div>
            <div className="text-xs text-muted-foreground">
              {kindLabel(x.kind)} — {deviceLabel(x.user_agent)} — آخر دخول {x.last_seen_at ? formatDateTime(x.last_seen_at) : "—"}{x.last_user_name ? ` (${x.last_user_name})` : ""}
              {x.removed_at ? ` — أُزيل ${formatDateTime(x.removed_at)}${x.removed_reason ? `: ${x.removed_reason}` : ""}` : ""}
            </div>
          </div>
          {(x.status === "active" || x.status === "pending") && (<>
            <Button size="sm" variant="ghost" onClick={() => onEdit(x)} aria-label={`تعديل ${x.name ?? "الجهاز"}`}><Pencil className="w-4 h-4" /></Button>
            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => onRemove(x)} aria-label={`إزالة ${x.name ?? "الجهاز"}`}><Trash2 className="w-4 h-4" /></Button>
          </>)}
        </div>
      ))}
    </div>
  );
}

/** «شركات لسه مش متحدد لها أجهزة» — on the platform owner's companies and plans pages */
export function DevicesUnsetBanner() {
  const [list, setList] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => {
    (supabase.rpc as any)("super_devices_unset").then(({ data }: any) => setList(data ?? []), () => setList([]));
  }, []);
  if (!list?.length) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm text-warning mb-4">
      <AlertTriangle className="w-4 h-4" aria-hidden="true" />
      <span className="font-bold">{list.length} شركة لم يُحدَّد لها عدد أجهزة بعد (مفتوحة على أي جهاز):</span>
      {list.map((t) => <Link key={t.id} to={`/super/tenants/${t.id}#devices`} className="underline font-bold">{t.name}</Link>)}
    </div>
  );
}

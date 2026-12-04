import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Monitor, Smartphone, Check, X, Repeat, Info } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { rpcErrorText } from "@/lib/rpcError";
import { deviceLabel, deviceToken, kindLabel, usedText } from "@/lib/devices";
import { formatDateTime } from "@/lib/format";

type Dev = { id: string; kind: "pc" | "mobile"; name: string | null; status: string; is_owner_device: boolean; requested_by_name: string | null;
  requested_branch: string | null; created_at: string; approved_at: string | null; last_seen_at: string | null; last_user_name: string | null;
  user_agent: string | null; this_device: boolean; replace_pending: boolean };
type Mine = { limits: { mode: string; pc?: number | null; mobile?: number | null }; used: { pc: number; mobile: number }; devices: Dev[];
  replace_requests: { id: string; device: string | null; status: string; reason: string | null; created_at: string; note: string | null }[] };

/**
 * «أجهزة الشركة» for the company owner (0325): how many computers / phones the platform owner gave the company, the
 * registered ones (locked — only the platform owner changes them), the waiting ones (name + «سجّله» / «ارفض») and
 * «طلب استبدال جهاز».
 */
export function CompanyDevices() {
  const [d, setD] = useState<Mine | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [replace, setReplace] = useState<Dev | null>(null);
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await (supabase.rpc as any)("my_devices", { p_token: deviceToken() });
    if (error) { setErr(rpcErrorText(error)); return; }
    setErr(null); setD(data);
  }, []);
  useEffect(() => { load(); }, [load]);

  const decide = async (dev: Dev, action: "approve" | "reject") => {
    const name = (names[dev.id] ?? "").trim();
    if (action === "approve" && !name) return toast.error("اكتب اسماً للجهاز (مثلاً: كاشير سكة)");
    setBusy(dev.id);
    const { error } = await (supabase.rpc as any)("device_decide", { p_device: dev.id, p_action: action, p_name: name || null });
    setBusy(null);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(action === "approve" ? `سُجِّل «${name}» — لا يغيّره بعد ذلك إلا صاحب المنصة` : "رُفض الجهاز");
    load();
  };
  const sendReplace = async () => {
    if (!replace) return;
    setBusy(replace.id);
    const { error } = await (supabase.rpc as any)("device_replace_request", { p_device: replace.id, p_reason: reason.trim() || null });
    setBusy(null);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("أُرسل الطلب إلى صاحب المنصة — بعد موافقته يُفرَّغ مكان الجهاز");
    setReplace(null); setReason(""); load();
  };

  if (err) return <div className="rounded-xl border p-6 text-sm text-destructive">{err}</div>;
  if (!d) return <div className="flex justify-center p-10"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;

  const lim = d.limits;
  const limited = lim.mode === "limited";
  const active = d.devices.filter((x) => x.status === "active");
  const waiting = d.devices.filter((x) => x.status === "pending");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(["pc", "mobile"] as const).map((k) => (
          <div key={k} className="rounded-xl border bg-card p-4 flex items-center gap-3">
            {k === "pc" ? <Monitor className="w-6 h-6 text-primary" aria-hidden="true" /> : <Smartphone className="w-6 h-6 text-primary" aria-hidden="true" />}
            <div>
              <div className="text-xs text-muted-foreground">{k === "pc" ? "كمبيوتر / لابتوب" : "موبايل / تابلت"}</div>
              <div className="text-xl font-extrabold tabular-nums">{limited ? usedText(d.used[k], lim[k] ?? 0) : usedText(d.used[k], null)}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground leading-relaxed">
        <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        {limited
          ? "لا يفتح النظام إلا على أجهزة الشركة هذه، لأي حساب (وأنت منهم). الجهاز المسجَّل لا يغيّره إلا صاحب المنصة — إذا تغيّر جهاز أو مُسحت بيانات المتصفح فاطلب استبداله."
          : lim.mode === "unlimited" ? "شركتك بلا حد للأجهزة." : "لم يحدد صاحب المنصة عدد أجهزة لشركتك بعد — النظام مفتوح على أي جهاز."}
      </div>

      {waiting.length > 0 && (
        <Card className="border-warning/50">
          <CardHeader className="pb-2"><CardTitle className="text-base">أجهزة بانتظار موافقتك ({waiting.length})</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {waiting.map((x) => (
              <div key={x.id} className="rounded-lg border p-3 space-y-2">
                <div className="text-sm font-bold">{kindLabel(x.kind)} جديد — {deviceLabel(x.user_agent)}</div>
                <div className="text-xs text-muted-foreground">{x.requested_by_name ?? "—"}{x.requested_branch ? ` — ${x.requested_branch}` : ""} — {formatDateTime(x.created_at)}</div>
                <div className="flex flex-wrap gap-2">
                  <Input className="max-w-xs" placeholder="اسم الجهاز (مثلاً: كاشير سكة)" value={names[x.id] ?? ""} aria-label="اسم الجهاز"
                    onChange={(e) => setNames((n) => ({ ...n, [x.id]: e.target.value }))} />
                  <Button size="sm" disabled={busy === x.id} onClick={() => decide(x, "approve")}><Check className="w-4 h-4 ml-1" /> سجِّله</Button>
                  <Button size="sm" variant="outline" disabled={busy === x.id} onClick={() => decide(x, "reject")}><X className="w-4 h-4 ml-1" /> ارفض</Button>
                </div>
                <div className="text-[11px] text-warning">بعد التسجيل يُثبَّت الجهاز باسمه، ولا يغيّره إلا صاحب المنصة.</div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">أجهزة الشركة ({active.length})</CardTitle></CardHeader>
        <CardContent>
          {!active.length ? <div className="text-sm text-muted-foreground">لا توجد أجهزة مسجلة بعد.</div> : (
            <div className="divide-y">
              {active.map((x) => (
                <div key={x.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  {x.kind === "pc" ? <Monitor className="w-5 h-5 text-muted-foreground" aria-hidden="true" /> : <Smartphone className="w-5 h-5 text-muted-foreground" aria-hidden="true" />}
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-sm flex flex-wrap items-center gap-2">{x.name ?? "جهاز"}
                      {x.is_owner_device && <span className="text-[11px] rounded-full px-2 py-0.5 bg-primary/10 text-primary">جهاز المالك الأول</span>}
                      {x.this_device && <span className="text-[11px] rounded-full px-2 py-0.5 bg-success/15 text-success">هذا الجهاز</span>}
                    </div>
                    <div className="text-xs text-muted-foreground">{kindLabel(x.kind)} — {deviceLabel(x.user_agent)} — آخر دخول {x.last_seen_at ? formatDateTime(x.last_seen_at) : "—"}{x.last_user_name ? ` (${x.last_user_name})` : ""}</div>
                  </div>
                  {x.replace_pending
                    ? <span className="text-xs text-warning">طلب الاستبدال بانتظار صاحب المنصة</span>
                    : <Button size="sm" variant="outline" onClick={() => { setReplace(x); setReason(""); }}><Repeat className="w-4 h-4 ml-1" /> طلب استبدال</Button>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {d.replace_requests.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">طلبات الاستبدال</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {d.replace_requests.map((r) => (
              <div key={r.id} className="flex flex-wrap gap-2">
                <span className="font-bold">{r.device ?? "جهاز"}</span>
                <span className={r.status === "approved" ? "text-success" : r.status === "rejected" ? "text-destructive" : "text-warning"}>
                  {r.status === "approved" ? "تمت الموافقة" : r.status === "rejected" ? "مرفوض" : "قيد الانتظار"}</span>
                <span className="text-muted-foreground">{formatDateTime(r.created_at)}{r.note ? ` — ${r.note}` : ""}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Dialog open={!!replace} onOpenChange={(o) => !o && setReplace(null)}>
        <DialogContent dir="rtl">
          <DialogHeader><DialogTitle>طلب استبدال «{replace?.name}»</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">يُرسل الطلب إلى صاحب المنصة. بعد موافقته يُزال هذا الجهاز ويُفرَّغ مكانه، وعندما يفتح الجهاز الجديد يصلك طلبه لتسجيله.</p>
          <Textarea rows={2} placeholder="السبب (مثلاً: تعطّل الموبايل)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="السبب" />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setReplace(null)}>إلغاء</Button>
            <Button onClick={sendReplace} disabled={busy === replace?.id}>أرسل الطلب</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

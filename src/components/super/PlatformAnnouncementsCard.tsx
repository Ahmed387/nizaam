/**
 * Platform owner → announcements to every company (owner 2026-12-17, migration 0403): a bar on top of every page
 * for 1–60 days, optionally also on each company's Telegram. «وقّف» ends it early.
 */
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Megaphone, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";
import { Field, CheckField } from "@/components/forms/Field";

interface Row { id: number; title: string; body: string | null; level: string; starts_at: string; ends_at: string; telegram: boolean; active: boolean }

export function PlatformAnnouncementsCard() {
  const [rows, setRows] = useState<Row[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [days, setDays] = useState(3);
  const [warning, setWarning] = useState(false);
  const [telegram, setTelegram] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await (supabase.rpc as any)("super_announcements_list");
    if (!error) setRows((data ?? []) as Row[]);
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (title.trim().length < 3) return toast.error("اكتب عنوان الإعلان");
    setBusy(true);
    const { data, error } = await (supabase.rpc as any)("super_announcement_save", {
      p: { title: title.trim(), body: body.trim(), days, level: warning ? "warning" : "info", telegram },
    });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(telegram ? `نُشر الإعلان وأُرسل على تليجرام إلى ${(data as any)?.telegram_to ?? 0} شركة` : "نُشر الإعلان لكل الشركات");
    setTitle(""); setBody(""); setTelegram(false); setWarning(false);
    load();
  };

  const end = async (id: number) => {
    const { error } = await (supabase.rpc as any)("super_announcement_end", { p_id: id });
    if (error) return toast.error(rpcErrorText(error));
    load();
  };

  return (
    <div className="card-elevated p-4 mb-6" data-testid="announcements-card">
      <h3 className="font-bold flex items-center gap-2 mb-3"><Megaphone className="w-4 h-4 text-primary" /> إعلان لكل الشركات</h3>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Field label="العنوان" required className="md:col-span-2">
          <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: صيانة النظام الساعة 2 صباحًا" />
        </Field>
        <Field label="مدة الظهور (أيام)" hint="من يوم لـ 60 يوم">
          <Input type="number" min={1} max={60} value={days} onChange={(e) => setDays(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} />
        </Field>
        <Field label="التفاصيل" className="md:col-span-3">
          <Textarea value={body} maxLength={1000} rows={2} onChange={(e) => setBody(e.target.value)} placeholder="اختياري" />
        </Field>
        <CheckField id="ann-warning" checked={warning} onChange={setWarning}>تنبيه مهم (لون أصفر)</CheckField>
        <CheckField id="ann-telegram" checked={telegram} onChange={setTelegram} hint="يُرسل أيضًا لكل شركة ربطت تليجرام">أرسله على تليجرام أيضًا</CheckField>
        <div className="flex items-end justify-end">
          <Button onClick={save} disabled={busy}>{busy && <Loader2 className="w-4 h-4 ml-1 animate-spin" />} نشر الإعلان</Button>
        </div>
      </div>
      {rows.length > 0 && (
        <ul className="mt-4 divide-y text-sm">
          {rows.slice(0, 8).map((r) => (
            <li key={r.id} className="py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold">{r.title}</span>
                <span className="text-xs text-muted-foreground mr-2">حتى {new Date(r.ends_at).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" })}</span>
                {r.telegram && <Badge variant="outline" className="mr-1 text-[10px]">تليجرام</Badge>}
              </div>
              {r.active ? <Button size="sm" variant="outline" onClick={() => end(r.id)}>إيقاف</Button> : <span className="text-xs text-muted-foreground">انتهى</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

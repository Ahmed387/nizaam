import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { saveCompanySetting } from "@/lib/companySettings";
import { useAuth } from "@/contexts/AuthContext";

/**
 * 0359 (owner 2026-12-09 «تعديل بعد الاستلام يكون له وقت ساعتين ولو اقدر اتحكم بمدة السماحية دي»): how many hours after a
 * transfer is received the sender may still ask to edit it (the receiving branch or the owner approves). After it, only the
 * company owner edits. Company setting `transfer_edit_grace_hours`, default 2; the server reads the same key.
 */
export function TransferGraceSetting() {
  const { user, isOwner } = useAuth();
  const [hours, setHours] = useState("2");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    supabase.from("settings").select("value").eq("key", "transfer_edit_grace_hours").maybeSingle().then(({ data }) => {
      const v: any = (data as any)?.value;
      const h = typeof v === "number" ? v : Number(v?.hours);
      if (Number.isFinite(h)) setHours(String(h));
    });
  }, []);
  const n = Number(hours);
  const problem = hours.trim() === "" || !Number.isFinite(n) || n < 0 || n > 168 ? "اكتب عدد ساعات من 0 إلى 168" : null;
  const save = async () => {
    if (problem) return toast.error(problem);
    setBusy(true);
    try { await saveCompanySetting("transfer_edit_grace_hours", { hours: n }, user?.id); toast.success("تم حفظ مدة السماح"); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <Card className="p-5 space-y-3" data-testid="transfer-grace">
      <div className="flex items-start gap-2">
        <Pencil className="w-5 h-5 text-primary mt-0.5" />
        <div>
          <div className="font-bold">مدة السماح بتعديل التحويل بعد الاستلام</div>
          <div className="text-xs text-muted-foreground leading-5">
            خلال هذه المدة من استلام التحويل يقدر الفرع المرسل يطلب تعديله، ويوافق الفرع المستلم أو المالك. بعدها التعديل لصاحب الشركة فقط. صفر = لا تعديل بعد الاستلام إلا من المالك.
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input type="number" min={0} max={168} step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} disabled={!isOwner} className="h-10 w-28 tabular-nums" data-testid="transfer-grace-hours" />
        <span className="text-sm">ساعة</span>
        {isOwner && <Button onClick={save} disabled={busy || !!problem} data-testid="transfer-grace-save">{busy ? "جاري…" : "حفظ"}</Button>}
        {!isOwner && <span className="text-xs text-muted-foreground">يغيّرها صاحب الشركة فقط</span>}
      </div>
    </Card>
  );
}

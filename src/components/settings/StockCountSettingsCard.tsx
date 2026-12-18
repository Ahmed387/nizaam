import { useEffect, useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Switch } from "@/components/ui/switch";
import { rpcErrorText } from "@/lib/rpcError";
import { saveFirstCounterConfirms } from "@/lib/countConfirm";

/**
 * Settings → المخزون: «تأكيد بعد الحركة» (0411). One switch for the whole company, owner only (س3 ج, 2026-12-18):
 * may the person who counted an item first also count its confirmation. Who requests / counts / sees / approves is
 * set per role in الإعدادات ← الموظفين (card «جرد المخزن»).
 */
export function StockCountSettingsCard() {
  const { isOwner, tenantId } = useAuth() as any;
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let q = supabase.from("settings").select("value").eq("key", "stock_count_settings");
    if (tenantId) q = q.eq("tenant_id", tenantId);
    q.limit(1).maybeSingle().then(({ data }) => setOn(!!(data as any)?.value?.first_counter_confirms));
  }, [tenantId]);
  if (!isOwner) return null;

  const toggle = async (v: boolean) => {
    setBusy(true);
    try {
      await saveFirstCounterConfirms(v);
      setOn(v);
      toast.success("تم الحفظ");
    } catch (e) {
      toast.error(rpcErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 pt-4 border-t" data-testid="stock-count-settings">
      <div className="flex items-center gap-2 font-bold"><ClipboardCheck className="h-5 w-5 text-primary" /> تأكيد العدّ بعد الحركة</div>
      <label className="flex items-start justify-between gap-4 rounded-lg border p-3">
        <span>
          <span className="block font-semibold">من عدّ الصنف أول مرة يقدر يعدّ تأكيده</span>
          <span className="block text-sm text-muted-foreground">
            لو مقفول، الصنف اللي رجع للتأكيد يعدّه شخص غير اللي عدّه أول مرة. المالك يقدر يعدّ في كل الأحوال.
          </span>
        </span>
        <Switch checked={on} disabled={busy} onCheckedChange={toggle} data-testid="first-counter-confirms" aria-label="من عدّ الصنف أول مرة يقدر يعدّ تأكيده" />
      </label>
      <p className="text-xs text-muted-foreground">
        مين يطلب التأكيد، ومين يعدّ، ومين يشوف النتيجة، ومين يعتمد الجرد: من الإعدادات ← الموظفين، كارت «جرد المخزن».
      </p>
    </div>
  );
}

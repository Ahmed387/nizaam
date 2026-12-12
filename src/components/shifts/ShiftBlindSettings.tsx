import { useEffect, useState } from "react";
import { EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { BLIND_MODE_LABEL, fetchBlindState, setBlindMode, type BlindMode, type BlindState } from "@/lib/shiftBlind";

/**
 * «إخفاء المتوقع عن أمين الصندوق» (0345, owner 2026-12-09): one switch for the company + a choice per branch
 * («مثل الشركة / مُخفي / ظاهر»). Only the owner changes it; an admin sees it. Owner / admin always see the expected amount.
 */
export function ShiftBlindSettings() {
  const [st, setSt] = useState<BlindState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { fetchBlindState().then(setSt).catch(() => setSt(null)); }, []);
  if (!st) return null;
  const save = async (branch: string | null, mode: BlindMode) => {
    setBusy(branch ?? "company");
    try {
      setSt(await setBlindMode(branch, mode));
      toast.success(branch ? "تم حفظ إعداد الفرع" : mode === "hidden" ? "المتوقع مُخفي عن أمين الصندوق في الشركة" : "المتوقع ظاهر لأمين الصندوق في الشركة");
    } catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  };
  return (
    // each switch is saved at once: nothing to lose when the settings window closes (no «بيانات لم تُحفظ»)
    <Card className="p-4 mb-4" data-testid="blind-settings" data-no-dirty="">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2">
          <EyeOff className="w-5 h-5 text-primary mt-0.5" />
          <div>
            <div className="font-bold text-sm">إخفاء المتوقع عن أمين الصندوق</div>
            <div className="text-xs text-muted-foreground">
              أمين الصندوق يعدّ الدرج ويكتب المبلغ بدون أن يرى المتوقع. إذا اختلف يُطلب منه العدّ مرة أخرى، وإذا كتب نفس الرقم تُفتح أو تُغلق الوردية ويصل إشعار للمسؤول.
            </div>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          للشركة كلها
          {busy === "company" ? <Loader2 className="w-4 h-4 animate-spin" /> : (
            <Switch checked={st.company} disabled={!st.can_edit} onCheckedChange={(v) => save(null, v ? "hidden" : "shown")} aria-label="إخفاء المتوقع للشركة كلها" data-testid="blind-company" />
          )}
        </label>
      </div>
      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {st.branches.map((b) => (
          <div key={b.branch_id} className="flex items-center justify-between gap-2 rounded-lg border p-2 text-sm">
            <div className="min-w-0">
              <div className="font-semibold truncate">{b.name}</div>
              <div className={`text-xs ${b.hidden ? "text-primary" : "text-muted-foreground"}`}>{b.hidden ? "المتوقع مُخفي" : "المتوقع ظاهر"}</div>
            </div>
            <select aria-label={`إخفاء المتوقع — ${b.name}`} disabled={!st.can_edit || busy === b.branch_id} value={b.mode}
              onChange={(e) => save(b.branch_id, e.target.value as BlindMode)} data-testid={`blind-branch-${b.branch_id}`}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs">
              {(["inherit", "hidden", "shown"] as BlindMode[]).map((m) => <option key={m} value={m}>{BLIND_MODE_LABEL[m]}</option>)}
            </select>
          </div>
        ))}
      </div>
      {!st.can_edit && <div className="mt-2 text-xs text-muted-foreground">يغيّره صاحب الشركة فقط.</div>}
    </Card>
  );
}

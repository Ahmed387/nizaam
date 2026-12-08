import { useEffect, useState } from "react";
import { CircleCheck, Circle, Send } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { saveCompanySetting } from "@/lib/companySettings";
import { rpcErrorText } from "@/lib/rpcError";
import { OptionHint } from "@/components/ui/OptionHint";
import { AVAILABLE_BASIS_KEY, BASIS_OPTIONS, DEFAULT_BASIS, fetchBasis, type AvailableBasis } from "@/lib/vesselAvailable";

/**
 * Settings → طرق الدفع: how «المتاح للإرسال» on the vessel numbers is computed — ONE choice for the whole company,
 * owner only (owner 2026-12-03). Display only: the limit is enforced by the server whatever is chosen.
 */
export function AvailableBasisCard() {
  const { isOwner, user, tenantId } = useAuth() as any;
  const [basis, setBasis] = useState<AvailableBasis>(DEFAULT_BASIS);
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetchBasis(tenantId).then(setBasis).catch(() => {}); }, [tenantId]);
  if (!isOwner) return null;

  const choose = async (v: AvailableBasis) => {
    if (v === basis || busy) return;
    setBusy(true);
    try {
      await saveCompanySetting(AVAILABLE_BASIS_KEY, v, user?.id);
      setBasis(v);
      toast.success("تم الحفظ — ينطبق على كل الفروع");
    } catch (e) {
      toast.error(rpcErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card-elevated p-5" data-testid="available-basis">
      <div className="mb-1 flex items-center gap-2 text-lg font-bold"><Send className="h-5 w-5 text-primary" /> «المتاح للإرسال» على الأرقام يُحسب على</div>
      <p className="mb-3 text-xs text-muted-foreground">اختيار واحد لكل الشركة، ويظهر في كارت الأوعية بالخزينة. الحد اليومي والشهري يُطبَّق على كل تحويل في كل الأحوال.</p>
      <div className="grid gap-2" role="radiogroup" aria-label="طريقة حساب المتاح للإرسال">
        {BASIS_OPTIONS.map((o) => {
          const on = o.value === basis;
          return (
            <button key={o.value} type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => choose(o.value)}
              data-testid={`basis-${o.value}`}
              className={`flex items-start gap-3 rounded-lg border p-3 text-start transition ${on ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}>
              {on ? <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" /> : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />}
              <span className="flex-1"><span className="flex items-center gap-1.5 font-semibold">{o.title} <OptionHint title={o.title} text={o.hint} example={o.example} testId={`hint-basis-${o.value}`} /></span><span className="block text-sm text-muted-foreground">{o.hint}</span></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

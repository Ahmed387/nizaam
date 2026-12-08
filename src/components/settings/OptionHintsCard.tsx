import { useEffect, useState } from "react";
import { Info } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/contexts/AuthContext";
import { saveCompanySetting } from "@/lib/companySettings";
import { rpcErrorText } from "@/lib/rpcError";
import { fetchOptionHints, OPTION_HINTS_KEY, setOptionHintsLocal } from "@/lib/optionHints";

/** «شرح الاختيارات (علامة i)» — one switch for the whole company, owner only (owner 2026-12-08). */
export function OptionHintsCard() {
  const { isOwner, user, tenantId } = useAuth() as any;
  const [on, setOn] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetchOptionHints(tenantId).then(setOn).catch(() => {}); }, [tenantId]);
  if (!isOwner) return null;
  const flip = async (v: boolean) => {
    setBusy(true);
    try {
      await saveCompanySetting(OPTION_HINTS_KEY, { enabled: v }, user?.id);
      setOn(v); setOptionHintsLocal(v);
      toast.success(v ? "تم تشغيل شرح الاختيارات لكل الشركة" : "تم إيقاف شرح الاختيارات لكل الشركة");
    } catch (e) {
      toast.error(rpcErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card-elevated mx-auto mb-4 flex max-w-2xl items-start gap-3 p-5" data-testid="option-hints-card">
      <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
      <div className="flex-1">
        <div className="font-bold">شرح الاختيارات (علامة i)</div>
        <p className="mt-1 text-sm text-muted-foreground">
          عند التشغيل تظهر علامة <Info className="inline h-3.5 w-3.5 text-primary" /> بجوار الاختيارات، وعند الضغط عليها يظهر ما يفعله الاختيار مع مثال.
          إعداد واحد لكل الشركة، والمالك فقط يغيّره.
        </p>
      </div>
      <Switch checked={on} disabled={busy} onCheckedChange={flip} aria-label="شرح الاختيارات" data-testid="option-hints-switch" />
    </div>
  );
}

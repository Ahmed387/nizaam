/**
 * «صندوق الوارد ← الرفع لمنظومة الضرائب» (0326): the documents waiting for the owner's «قبول / رفض» when the issuing mode
 * is «سؤال في صندوق الوارد». The same list as the «تنتظر موافقتك» group of /admin/eta-issue.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { OutboxTab, type Info } from "@/pages/admin/EtaIssue";

export function EtaAskSection({ onChange }: { onChange?: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    (supabase.rpc as any)("eta_issue_settings_get").then((r: any) => { if (!r.error) setInfo(r.data as Info); });
  }, []);
  return (
    <div>
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>«قبول» يرفع المستند لمنظومة الضرائب خلال دقيقة، و«رفض» يُبقيه في النظام دون رفع.</span>
        <Link to="/admin/eta-issue" className="text-primary hover:underline whitespace-nowrap">كل المستندات</Link>
      </div>
      <OutboxTab info={info} fixedGroup="ask" onChange={onChange} />
    </div>
  );
}

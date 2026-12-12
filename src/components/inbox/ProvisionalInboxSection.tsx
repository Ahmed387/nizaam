/** «صندوق الوارد ← تسويات الجرد المؤقتة» (0376): the same cards as the side tab. */
import { useCallback, useEffect, useState } from "react";
import { fetchProvisionalCounts, PROVISIONAL_EVENT, type ProvisionalCount } from "@/lib/countProvisional";
import { ProvisionalCountCards } from "@/components/sidetab/ProvisionalCountCards";

export function ProvisionalInboxSection({ onChange }: { onChange?: () => void }) {
  const [rows, setRows] = useState<ProvisionalCount[] | null>(null);
  const load = useCallback(() => { fetchProvisionalCounts().then(setRows).catch(() => setRows([])); }, []);
  useEffect(() => { load(); window.addEventListener(PROVISIONAL_EVENT, load); return () => window.removeEventListener(PROVISIONAL_EVENT, load); }, [load]);
  return (
    <div className="space-y-3">
      <div className="text-sm text-muted-foreground">تسويات جرد نُفِّذت فعلًا لكنها مؤقتة: «تأكيد نهائي» يثبّتها، و«تعديل الجرد» يرجّع الكميات والقيد ويفتح الجرد للتعديل.</div>
      {rows === null ? <div className="text-sm text-muted-foreground">جارٍ التحميل…</div> : <ProvisionalCountCards rows={rows} onChanged={() => { load(); onChange?.(); }} />}
    </div>
  );
}

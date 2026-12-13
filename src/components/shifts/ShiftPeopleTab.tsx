import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { PermTable } from "@/components/PermTable";
import { fetchShiftPeople, personRole, personRule, setShiftRequired, type ShiftPerson } from "@/lib/shiftPeople";

/** «مين بيفتح وردية» tab of «إعدادات الورديات» (0381): one switch per person of the branch, saved at once. */
export function ShiftPeopleTab({ branchId }: { branchId: string }) {
  const [rows, setRows] = useState<ShiftPerson[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (!branchId) return;
    setRows(null);
    fetchShiftPeople(branchId).then(setRows).catch((e) => { setRows([]); toast.error(e?.message ?? "تعذّر تحميل الموظفين"); });
  }, [branchId]);

  const toggle = async (p: ShiftPerson, opens: boolean) => {
    setBusy(p.user_id);
    try {
      await setShiftRequired(branchId, p.user_id, opens);
      setRows((r) => (r ?? []).map((x) => (x.user_id === p.user_id ? { ...x, opens } : x)));
      toast.success(opens ? `${p.name}: يفتح وردية في هذا الفرع` : `${p.name}: يعمل بدون وردية في هذا الفرع`);
    } catch (e: any) { toast.error(e?.message ?? "تعذّر الحفظ"); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-3" data-testid="shift-people">
      <div>
        <div className="text-sm font-extrabold">من يلزمه فتح وردية في هذا الفرع؟</div>
        <div className="text-xs text-muted-foreground">من عليه العلامة يفتح وردية ويعدّ الدرج قبل أي صفحة، ومن ليس عليه يدخل مباشرة. المالك والمدير العام لا يفتحان وردية أبدًا. يُحفظ التغيير فورًا.</div>
      </div>
      {!rows ? <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
        : rows.length === 0 ? <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">لا يوجد موظفون لهم دخول على هذا الفرع.</div>
        : (
          <PermTable permTable="shift_people" noFilter className="w-full text-sm">
            <thead><tr className="bg-muted/60 text-xs">
              <th className="px-3 py-2 text-start">الموظف</th><th className="px-3 py-2 text-start">الوظيفة</th>
              <th className="px-3 py-2 text-center">يفتح وردية</th><th className="px-3 py-2 text-start">المعنى</th></tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.user_id} className="border-t" data-testid={`sp-row-${p.user_id}`}>
                <td className="px-3 py-2 font-semibold">{p.name}</td>
                <td className="px-3 py-2 text-xs text-muted-foreground">{personRole(p)}</td>
                <td className="px-3 py-2 text-center">
                  <Switch checked={p.opens} disabled={busy === p.user_id} onCheckedChange={(v) => toggle(p, v)} data-testid={`sp-switch-${p.user_id}`} aria-label={`${p.name} يفتح وردية`} />
                </td>
                <td className={`px-3 py-2 text-xs ${p.opens ? "" : "text-muted-foreground"}`}>{personRule(p.opens)}</td>
              </tr>))}</tbody>
          </PermTable>)}
      <div className="rounded-lg border bg-muted/40 p-3 text-xs leading-6">
        <b>من يعمل «بدون وردية»</b> يبيع ويقبض ويصرف عاديًا:
        <div>• إذا كانت وردية غيره مفتوحة: يُسأل في كل حركة نقدية «من الدرج أم من خارجه؟».</div>
        <div>• إذا لم تكن هناك وردية مفتوحة: يدخل النقدي الخزينة ويُحسب في الوردية التالية.</div>
      </div>
    </div>
  );
}

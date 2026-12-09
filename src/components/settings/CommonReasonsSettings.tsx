import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ListChecks, Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { DEFAULT_REASONS, REASON_KIND_LABEL, cleanReasons, fetchAllCommonReasons, reasonsProblem, saveCommonReasons, type ReasonKind } from "@/lib/commonReasons";

/**
 * «الأسباب الشائعة» (migration 0346, owner 2026-12-09 «بعدّلها انا فقط»): the company's reasons for an edit, a cancel and a
 * reject, shown as one-click chips under every reason box. Only the owner adds / removes / orders them.
 */
export function CommonReasonsSettings() {
  const { isOwner } = useAuth();
  const [lists, setLists] = useState<Record<ReasonKind, string[]> | null>(null);
  const [draft, setDraft] = useState<Record<ReasonKind, string>>({ edit: "", cancel: "", reject: "" });
  const [busy, setBusy] = useState<ReasonKind | null>(null);
  useEffect(() => { fetchAllCommonReasons().then(setLists).catch((e) => toast.error(e.message)); }, []);
  if (!lists) return <div className="flex justify-center p-8"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>;

  const setList = (k: ReasonKind, l: string[]) => setLists({ ...lists, [k]: l });
  const add = (k: ReasonKind) => {
    const v = draft[k].trim();
    if (!v) return;
    if (lists[k].includes(v)) return toast.error("السبب موجود بالفعل");
    setList(k, [...lists[k], v]); setDraft({ ...draft, [k]: "" });
  };
  const move = (k: ReasonKind, i: number, d: -1 | 1) => {
    const l = [...lists[k]]; const j = i + d;
    if (j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]]; setList(k, l);
  };
  const save = async (k: ReasonKind) => {
    const p = reasonsProblem(lists[k]);
    if (p) return toast.error(p);
    setBusy(k);
    try { setList(k, await saveCommonReasons(k, cleanReasons(lists[k]))); toast.success(`تم حفظ ${REASON_KIND_LABEL[k]}`); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-4" data-testid="common-reasons">
      <Card className="p-4 flex items-start gap-2">
        <ListChecks className="w-5 h-5 text-primary mt-0.5" />
        <div className="text-sm text-muted-foreground">
          الأسباب التي تظهر كأزرار تحت كل خانة «سبب التعديل» و«سبب الإلغاء» و«سبب الرفض» في النظام. الضغط على السبب يكتبه في الخانة.
          {!isOwner && <span className="block mt-1 font-semibold">يعدّلها صاحب الشركة فقط.</span>}
        </div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        {(["edit", "cancel", "reject"] as ReasonKind[]).map((k) => (
          <Card key={k} className="p-4 space-y-3" data-testid={`reasons-${k}`}>
            <div className="font-bold">{REASON_KIND_LABEL[k]}</div>
            <ol className="space-y-1.5">
              {lists[k].map((r, i) => (
                <li key={r} className="flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-sm">
                  <span className="flex-1">{r}</span>
                  {isOwner && <>
                    <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`لأعلى ${r}`} disabled={i === 0} onClick={() => move(k, i, -1)}><ArrowUp className="w-3.5 h-3.5" /></Button>
                    <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`لأسفل ${r}`} disabled={i === lists[k].length - 1} onClick={() => move(k, i, 1)}><ArrowDown className="w-3.5 h-3.5" /></Button>
                    <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-destructive" aria-label={`حذف ${r}`} onClick={() => setList(k, lists[k].filter((x) => x !== r))}><X className="w-3.5 h-3.5" /></Button>
                  </>}
                </li>
              ))}
              {lists[k].length === 0 && <li className="text-xs text-muted-foreground">لا توجد أسباب — ستظهر القائمة الأساسية.</li>}
            </ol>
            {isOwner && (
              <>
                <div className="flex gap-1.5">
                  <Input aria-label={`سبب جديد — ${REASON_KIND_LABEL[k]}`} placeholder="سبب جديد" value={draft[k]} maxLength={60}
                    onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(k); } }} className="h-9" />
                  <Button type="button" variant="outline" size="sm" onClick={() => add(k)} aria-label={`إضافة — ${REASON_KIND_LABEL[k]}`}><Plus className="w-4 h-4" /></Button>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" onClick={() => save(k)} disabled={busy === k} data-testid={`reasons-save-${k}`}>{busy === k ? <Loader2 className="w-4 h-4 animate-spin" /> : "حفظ"}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setList(k, [...DEFAULT_REASONS[k]])}>القائمة الأساسية</Button>
                </div>
              </>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import { Hourglass, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EXPIRY_KINDS, expiryProblem, fetchRequestExpiry, fromHours, saveRequestExpiry, toHours, type ExpiryKind, type ExpiryUnit } from "@/lib/shiftBlind";

/**
 * «مدة الطلبات» (0345, owner 2026-12-09): how long each kind of request may wait. Past it, nobody answered → it is cancelled
 * by itself («انتهت المدة بدون رد»), its sender is told and it moves to «الطلبات الملغاة». An empty box = it waits until someone
 * answers. Only goods / money on their way to a branch move back (to the sender). Owner edits; an admin reads.
 */
export function RequestExpirySettings() {
  const [vals, setVals] = useState<Record<ExpiryKind, { value: string; unit: ExpiryUnit }> | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [last, setLast] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const fill = (d: any) => {
    const m = Object.fromEntries(EXPIRY_KINDS.map((k) => [k.kind, fromHours(d.rows.find((r: any) => r.kind === k.kind)?.hours)])) as any;
    setVals(m); setCanEdit(!!d.can_edit); setLast(d.last);
  };
  useEffect(() => { fetchRequestExpiry().then(fill).catch((e) => toast.error(e.message)); }, []);
  if (!vals) return <div className="flex justify-center p-8"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>;

  const problems = EXPIRY_KINDS.map((k) => expiryProblem(vals[k.kind].value, vals[k.kind].unit)).filter(Boolean);
  const set = (k: ExpiryKind, p: Partial<{ value: string; unit: ExpiryUnit }>) => setVals({ ...vals, [k]: { ...vals[k], ...p } });
  const save = async () => {
    if (problems.length) return toast.error(problems[0]!);
    setBusy(true);
    try {
      fill(await saveRequestExpiry(EXPIRY_KINDS.map((k) => ({ kind: k.kind, hours: toHours(vals[k.kind].value, vals[k.kind].unit) }))));
      toast.success("تم حفظ مدة الطلبات");
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };

  return (
    <Card className="p-5 space-y-4" data-testid="request-expiry">
      <div className="flex items-start gap-2">
        <Hourglass className="w-5 h-5 text-primary mt-0.5" />
        <div>
          <div className="font-bold">مدة الطلبات</div>
          <div className="text-sm text-muted-foreground">
            لكل نوع طلب اكتب المدة. إذا مرّت ولم يرد أحد يُلغى الطلب تلقائياً، ويصل إشعار لصاحبه، وينتقل إلى «الطلبات الملغاة».
            اترك الخانة فارغة ليبقى الطلب منتظراً حتى يُرد عليه.
          </div>
        </div>
      </div>
      <div className="divide-y rounded-lg border">
        {EXPIRY_KINDS.map((k) => {
          const v = vals[k.kind];
          const err = expiryProblem(v.value, v.unit);
          return (
            <div key={k.kind} className="flex flex-wrap items-center gap-3 p-3" data-testid={`expiry-${k.kind}`}>
              <div className="min-w-[220px] flex-1">
                <div className="font-semibold text-sm">{k.label}</div>
                <div className={`text-xs ${k.moves ? "text-orange-700 dark:text-orange-400 font-semibold" : "text-muted-foreground"}`}>
                  إذا انتهت المدة: {k.effect}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Input aria-label={`مدة ${k.label}`} type="number" min={0} step="1" placeholder="بدون حد" disabled={!canEdit}
                  value={v.value} onChange={(e) => set(k.kind, { value: e.target.value })} className={`h-9 w-28 ${err ? "border-destructive" : ""}`} />
                <select aria-label={`وحدة ${k.label}`} disabled={!canEdit} value={v.unit} onChange={(e) => set(k.kind, { unit: e.target.value as ExpiryUnit })}
                  className="h-9 rounded-md border border-input bg-background px-2 text-sm">
                  <option value="hours">ساعة</option>
                  <option value="days">يوم</option>
                </select>
              </div>
              {err && <div className="w-full text-xs text-destructive">{err}</div>}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {canEdit ? (
          <Button onClick={save} disabled={busy} className={problems.length ? "opacity-60" : ""} data-testid="expiry-save">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "حفظ"}
          </Button>
        ) : <span className="text-xs text-muted-foreground">يغيّرها صاحب الشركة فقط.</span>}
        <span className="text-xs text-muted-foreground">
          تتم المراجعة كل ربع ساعة.
          {last?.at ? ` آخر 7 أيام: أُلغي ${last.ok} طلب${last.failed ? ` وتعذّر ${last.failed}` : ""}.` : ""}
        </span>
      </div>
    </Card>
  );
}

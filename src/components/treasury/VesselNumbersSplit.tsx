import { FieldTitle } from "@/components/forms/Field";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatDate, formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import type { Treatment } from "@/lib/vesselCount";
import {
  fetchSplitBoard, linesOf, parseTarget, saveSplit, splitNote, splitOf, splitProblem, unassignedOf,
  type SplitBoard, type SplitVessel, negativesLeft } from "@/lib/vesselSplit";
import { TreatmentPicker } from "@/components/treasury/VesselCounts";
import { vesselIcon, vesselTint } from "@/components/treasury/AccountLimits";
import { Info, Save, Wallet } from "lucide-react";
import { toast } from "sonner";

const num = (n: number) => Math.round(n).toLocaleString("en-US");

/**
 * «أرصدة الأوعية بالأرقام» — a tab of «الأرصدة الافتتاحية» (migration 0311, owner «نفذ» 2026-12-03). Owner only.
 * Pick a branch and a vessel; write how much of THIS branch's money is on each number today (a number used by several
 * branches: each branch writes its own share). Equal to the vessel = a split only (no till / books / profit change);
 * a difference is booked as a «تسوية وعاء» with the owner's choice. Its own save button, not the page's «ترحيل».
 */
export function VesselNumbersSplit({ initialBranch, initialMethod }: { initialBranch?: string | null; initialMethod?: string | null }) {
  const [board, setBoard] = useState<SplitBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [branchId, setBranchId] = useState<string>(initialBranch ?? "");
  const [method, setMethod] = useState<string>(initialMethod ?? "");
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [treatment, setTreatment] = useState<Treatment | "">("");
  const [employeeId, setEmployeeId] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    fetchSplitBoard().then((b) => { setBoard(b); setError(null); }).catch((e) => setError(rpcErrorText(e)));
  }, []);
  useEffect(load, [load]);

  const branch = board?.branches.find((b) => b.id === branchId) ?? null;
  const vessels = (branch?.vessels ?? []).filter((v) => v.numbers.length > 0);
  const vessel: SplitVessel | null = vessels.find((v) => v.method === method) ?? null;
  useEffect(() => {
    if (!board) return;
    if (!branch) { const first = board.branches.find((b) => b.vessels.some((v) => v.numbers.length)); if (first) setBranchId(first.id); return; }
    if (!vessel && vessels.length) setMethod(vessels[0].method);
  }, [board, branch, vessel, vessels]);
  useEffect(() => { setTargets({}); setTreatment(""); setEmployeeId(""); setReason(""); setNote(""); }, [branchId, method]);

  const split = vessel ? splitOf(vessel, targets) : null;
  // 0347: a number below zero left empty is sent at its negative balance and the server refuses — it must be written
  const negLeft = vessel ? negativesLeft(vessel.numbers, targets) : [];
  const problem = vessel && negLeft.length
    ? `رصيد الرقم ${negLeft.map((n) => n.number ?? n.holder).join("، ")} سالب — اكتب رصيده الفعلي (صفر أو أكثر)`
    : vessel && split
    ? splitProblem({ state: split.state, pending: vessel.pending_count, diff: split.diff, treatment, employeeId, reason })
    : "اختر الفرع والوعاء";
  const history = useMemo(
    () => (board?.history ?? []).filter((h) => (!branch || h.branch === branch.name) && (!vessel || h.method === vessel.method)),
    [board, branch, vessel]);

  const save = async () => {
    if (!vessel || !split || problem) return;
    setBusy(true);
    try {
      const short = split.state === "short" || split.state === "over";
      const r = await saveSplit({
        branchId, method: vessel.method, lines: linesOf(vessel, targets),
        treatment: short ? (treatment || null) : null, employeeId: short && treatment === "employee" ? employeeId : null,
        reason: short ? reason : undefined, note,
      });
      toast.success(`تم حفظ التوزيع ${r.number}${r.count_number ? ` — وسُجِّل الفرق تسوية وعاء ${r.count_number}` : ""}`);
      setConfirm(false);
      setTargets({});
      load();
    } catch (e) {
      toast.error(rpcErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <Card><CardContent className="p-6 text-center text-destructive">{error}</CardContent></Card>;
  if (!board) return <Card><CardContent className="p-6 text-center text-muted-foreground">جارٍ التحميل…</CardContent></Card>;

  const Icon = vessel ? vesselIcon(vessel.method, vessel.label) : Wallet;
  const changes = vessel ? vessel.numbers.map((n) => ({ n, t: parseTarget(targets[n.id] ?? "") }))
    .filter(({ n, t }) => t !== null && Math.abs(Number(t) - Number(n.balance)) >= 0.01) : [];

  return (
    <div className="space-y-4" data-testid="vessel-split">
      <Card className="border-primary/30 bg-primary/5">
        <CardContent className="p-4 text-sm space-y-1">
          <div className="flex items-center gap-2 font-semibold"><Info className="h-4 w-4" /> كيف يعمل هذا التبويب</div>
          <div>• اختر الفرع والوعاء، واكتب أمام كل رقم <b>نصيب هذا الفرع</b> من رصيده اليوم. إذا كان الرقم مستخدمًا في أكثر من فرع، يكتب كل فرع نصيبه فقط.</div>
          <div>• إذا كان المجموع يساوي رصيد الوعاء في النظام فهو <b>توزيع فقط</b>: لا تدخل أموال ولا تخرج، ولا يُسجَّل قيد، ولا أثر على الأرباح.</div>
          <div>• إذا وُجد فرق، يُسجَّل «تسوية وعاء» عادية وتختار أنت نوعها (خسارة / على موظف / السنوات السابقة / ربح).</div>
          <div>• لهذا التبويب زر حفظ مستقل، ولا علاقة له بزر «ترحيل الأرصدة الافتتاحية» في أعلى الصفحة.</div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1">
              <FieldTitle>الفرع</FieldTitle>
              <Select value={branchId} onValueChange={setBranchId}>
                <SelectTrigger className="w-64" data-testid="split-branch"><SelectValue placeholder="اختر الفرع" /></SelectTrigger>
                <SelectContent>{board.branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <FieldTitle>الوعاء</FieldTitle>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger className="w-64" data-testid="split-method"><SelectValue placeholder="اختر الوعاء" /></SelectTrigger>
                <SelectContent>{vessels.map((v) => <SelectItem key={v.method} value={v.method}>{v.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>

          {!vessel ? (
            <p className="text-sm text-muted-foreground">لا يوجد وعاء له أرقام في هذا الفرع. تُضاف الأرقام من الإعدادات ← طرق الدفع.</p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  { l: "رصيد الوعاء في النظام", v: vessel.system, t: "split-system" },
                  { l: "على الأرقام الآن", v: vessel.system - unassignedOf(vessel), t: "split-on-numbers" },
                  { l: "حركات بدون رقم", v: unassignedOf(vessel), t: "split-unassigned" },
                ].map((c) => (
                  <div key={c.l} className="rounded-xl bg-muted/60 px-4 py-3 text-start">
                    <div className="text-xs text-muted-foreground">{c.l}</div>
                    <div className="mt-1 text-xl font-bold tabular-nums" data-testid={c.t}>{formatEGP(c.v)}</div>
                  </div>
                ))}
              </div>
              {vessel.pending_count && (
                <div className="rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-sm text-warning">
                  توجد «تسوية وعاء» على هذا الوعاء في انتظار موافقتك. يمكنك التوزيع إذا كان المجموع مطابقًا، أما إذا وُجد فرق فيجب إنهاؤها أولًا.
                </div>
              )}

              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>الرقم</TableHead>
                    <TableHead>رصيده في الفرع الآن</TableHead>
                    <TableHead>في كل الفروع</TableHead>
                    <TableHead className="w-56">نصيب الفرع منه اليوم</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {vessel.numbers.map((n) => (
                    <TableRow key={n.id} data-testid={`split-row-${n.id}`} className={n.balance < 0 ? "bg-destructive/5" : undefined}>
                      <TableCell>
                        <div className="flex items-center gap-2 text-start">
                          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${vesselTint(vessel.method, vessel.label)}`}><Icon className="h-4 w-4" /></span>
                          <span>
                            <span className="font-medium">{n.holder ?? "—"}</span>{!n.active && <span className="ms-1 text-xs text-muted-foreground">(موقوف)</span>}
                            <span className="block text-xs text-muted-foreground tabular-nums" dir="ltr">{n.number}</span>
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className={`tabular-nums ${n.balance < 0 ? "font-semibold text-destructive" : ""}`}>{formatEGP(n.balance)}{n.balance < 0 && <span className="block text-[11px]">سالب — يجب كتابته</span>}</TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{formatEGP(n.company_balance)}</TableCell>
                      <TableCell>
                        <Input inputMode="decimal" placeholder={n.balance < 0 ? "اكتب رصيده" : num(n.balance)} value={targets[n.id] ?? ""} data-testid={`split-input-${n.id}`}
                          className={negLeft.some((x) => x.id === n.id) ? "border-destructive" : undefined}
                          onChange={(e) => setTargets((s) => ({ ...s, [n.id]: e.target.value }))} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                {split && (
                  <TableFooter>
                    <TableRow>
                      <TableCell className="font-bold">مجموع الأرقام بعد التوزيع</TableCell>
                      <TableCell colSpan={2} />
                      <TableCell className="font-bold tabular-nums" data-testid="split-total">{formatEGP(split.total)}</TableCell>
                    </TableRow>
                  </TableFooter>
                )}
              </Table>

              {split && (
                <div className={`rounded-lg p-2.5 text-sm ${split.state === "match" ? "bg-success/10 text-success" : split.state === "same" ? "bg-muted text-muted-foreground" : "bg-warning/10 text-warning"}`}
                  data-testid="split-note">
                  {splitNote(split.state, split.diff, num)}
                </div>
              )}
              {split && (split.state === "short" || split.state === "over") && (
                <TreatmentPicker diff={split.diff} branchId={branchId} treatment={treatment} setTreatment={setTreatment}
                  employeeId={employeeId} setEmployeeId={setEmployeeId} reason={reason} setReason={setReason} />
              )}
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-60 space-y-1">
                  <FieldTitle>ملاحظة (اختياري)</FieldTitle>
                  <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="تم عدّ الأرقام من الهواتف" />
                </div>
                <Button onClick={() => setConfirm(true)} disabled={!!problem || busy} data-testid="split-save">
                  <Save className="h-4 w-4 me-2" /> احفظ التوزيع
                </Button>
              </div>
              {problem && split?.state !== "same" && <p className="text-xs text-muted-foreground" data-testid="split-problem">{problem}</p>}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4">
          <div className="mb-2 font-semibold">آخر التوزيعات{vessel ? ` — ${vessel.label} في ${branch?.name}` : ""}</div>
          {history.length === 0 ? <p className="text-sm text-muted-foreground">لم يُحفظ أي توزيع بعد.</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>رقم التوزيع</TableHead><TableHead>التاريخ</TableHead><TableHead>الأرقام (من ← إلى)</TableHead>
                  <TableHead>الفرق</TableHead><TableHead>بواسطة</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((h) => (
                  <TableRow key={h.id}>
                    <TableCell className="font-mono text-primary">{h.number}</TableCell>
                    <TableCell>{formatDate(h.date)}</TableCell>
                    <TableCell className="text-start text-xs whitespace-normal">
                      {h.lines.filter((l) => Math.abs(l.target - l.before) >= 0.01).map((l, i) => (
                        <div key={i} className="whitespace-normal">{l.holder} <span dir="ltr" className="text-muted-foreground">{l.number}</span> — من {num(l.before)} إلى <b>{num(l.target)}</b></div>
                      ))}
                    </TableCell>
                    <TableCell>{Math.abs(h.difference) < 0.01 ? <span className="text-success">مطابق</span>
                      : <span className={h.difference < 0 ? "text-destructive" : "text-primary"}>{h.difference < 0 ? "عجز " : "زيادة "}{formatEGP(Math.abs(h.difference))}{h.count_number ? ` (${h.count_number})` : ""}</span>}</TableCell>
                    <TableCell>{h.by ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>تأكيد توزيع {vessel?.label} — {branch?.name}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-foreground">
                {changes.map(({ n, t }) => (
                  <div key={n.id} className="flex items-center justify-between gap-3 border-b border-border/60 pb-1">
                    <span>{n.holder} <span dir="ltr" className="text-xs text-muted-foreground">{n.number}</span></span>
                    <span className="tabular-nums">من {num(n.balance)} إلى <b>{num(Number(t))}</b></span>
                  </div>
                ))}
                {split && <div className="pt-1 font-semibold">{splitNote(split.state, split.diff, num)}</div>}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>رجوع</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); save(); }} disabled={busy} data-testid="split-confirm">
              {busy ? "جارٍ الحفظ…" : "احفظ"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

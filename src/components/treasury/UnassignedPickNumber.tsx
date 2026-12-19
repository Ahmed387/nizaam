import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { FormShell, ShellField, EffectBox, EffectLine } from "@/components/forms/FormShell";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PermTable } from "@/components/PermTable";
import { formatDateTime, formatEGP, treasuryCategoryLabel } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import {
  assignUnassigned, fetchUnassigned, inOutWord, pickEffect, pickProblem, rowAccounts, rowWhat, rowsTotal,
  type PickNumber, type UnassignedDetail,
} from "@/lib/vesselUnassigned";

const when = (iso: string | null | undefined) => (iso ? formatDateTime(iso) : "—");
const signed = (n: number) => <span dir="ltr" className="tabular-nums">{formatEGP(Math.abs(n))}</span>;
/** a balance keeps its sign, shown first (dir="ltr") */
const bal = (n: number) => <span dir="ltr" className="tabular-nums">{formatEGP(n)}</span>;

/**
 * «اختار الوعاء والرقم» (migration 0418, owner 2026-12-19): money on a vessel with no number. Shows every movement that made it
 * (when, what, from / to, the text, who wrote it and when), then the owner puts the whole amount on one number — one «توزيع»,
 * no till row, no voucher; the vessel and the branch totals do not move. A manager sees the movements only.
 */
export function UnassignedPickNumber({ open, onOpenChange, branchId, branchWord, method, vesselName, numbers, canAssign, onDone }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  branchId: string;
  branchWord: string;
  method: string;
  vesselName: string;
  numbers: PickNumber[];
  canAssign: boolean;
  onDone: () => void;
}) {
  const [detail, setDetail] = useState<UnassignedDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accountId, setAccountId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDetail(null); setError(null); setAccountId(""); setReason("");
    fetchUnassigned(branchId, method).then(setDetail).catch((e) => setError(rpcErrorText(e)));
  }, [open, branchId, method]);

  const amount = detail?.amount ?? 0;
  const chosen = numbers.find((n) => n.id === accountId) ?? null;
  const effect = pickEffect(amount, chosen);
  const problem = !canAssign ? "اختيار الرقم للمالك فقط" : detail ? pickProblem(amount, accountId, reason) : "جارٍ التحميل…";
  const rows = detail?.rows ?? [];
  const label = (n: PickNumber) => `${n.holder}${n.number ? ` — ${n.number}` : ""}`;

  const save = async () => {
    if (problem || !chosen) return;
    setBusy(true);
    try {
      const r = await assignUnassigned({ branchId, method, accountId: chosen.id, reason });
      toast.success(`تم نقل ${formatEGP(Math.abs(r.amount))} إلى ${label(chosen)} (${r.number})`);
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(rpcErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormShell open={open} onOpenChange={onOpenChange} xwide icon={<AlertTriangle className="w-5 h-5" />} tone="warning"
      title="مبلغ في الوعاء بدون رقم" subtitle={`${vesselName} — ${branchWord}`}
      description="كل مبلغ في الوعاء يجب أن يكون على رقم أو حساب. هذه هي الحركات التي كوّنت المبلغ (منذ آخر مرة كان صفرًا): اختر الرقم الذي عليه هذا المبلغ فعلًا."
      chips={[
        { label: "المبلغ", value: detail ? `${inOutWord(amount)} ${formatEGP(Math.abs(amount))}` : "…", testId: "unassigned-amount" },
        { label: "عدد الحركات", value: detail ? rows.length : "…" },
      ]}
      primaryLabel="انقل إلى الرقم" onPrimary={save} busy={busy} problem={problem} primaryTestId="unassigned-save" testId="unassigned-dialog"
      blocked={!canAssign} reviewBranchId={branchId}
      review={() => chosen && effect ? {
        title: "نقل مبلغ بدون رقم إلى رقم",
        rows: [
          { label: "الوعاء", value: `${vesselName} — ${branchWord}` },
          { label: "الرقم", value: label(chosen) },
          { label: "السبب", value: reason.trim() },
          { label: "الحركات", value: `${rows.length} حركة` },
        ],
        amount: formatEGP(Math.abs(amount)),
        effects: [
          { label: `رصيد ${label(chosen)} في ${branchWord}`, before: effect.before, after: effect.after, warn: effect.after < 0 },
          { label: "مبلغ بدون رقم", before: `${inOutWord(amount)} ${formatEGP(Math.abs(amount))}`, after: 0 },
        ],
        note: "لا توجد حركة خزينة ولا سند ولا قيد: رصيد الوعاء والفرع كما هو، والذي يتغير هو الرقم الذي عليه المبلغ.",
        confirmLabel: "انقل إلى الرقم",
      } : null}>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <section>
        <div className="mb-2 text-sm font-semibold">الحركات التي كوّنت المبلغ</div>
        <div className="overflow-x-auto rounded-lg border" data-wide="">
          <PermTable noFilter permTable="unassigned_rows" className="w-full min-w-[960px] text-sm" data-testid="unassigned-rows">
            <thead>
              <tr className="border-b bg-muted/40 text-xs text-muted-foreground">
                <th className="px-2 py-2 text-start font-semibold">التاريخ والساعة</th>
                <th className="px-2 py-2 text-start font-semibold">الحركة</th>
                <th className="px-2 py-2 font-semibold">دخل</th>
                <th className="px-2 py-2 font-semibold">خرج</th>
                <th className="px-2 py-2 text-start font-semibold">اسم الحساب</th>
                <th className="px-2 py-2 text-start font-semibold">من / إلى</th>
                <th className="px-2 py-2 text-start font-semibold">البيان</th>
                <th className="px-2 py-2 text-start font-semibold">المستخدم</th>
                <th className="px-2 py-2 text-start font-semibold">وقت التسجيل</th>
              </tr>
            </thead>
            <tbody>
              {!detail && !error && <tr><td colSpan={9} className="p-4 text-center text-muted-foreground">جارٍ التحميل…</td></tr>}
              {detail && rows.length === 0 && <tr><td colSpan={9} className="p-4 text-center text-muted-foreground">لا توجد حركات</td></tr>}
              {rows.map((r) => (
                <tr key={`${r.kind}-${r.id}`} className="border-b align-top">
                  <td className="px-2 py-2 whitespace-nowrap tabular-nums">{when(r.at)}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{rowWhat(r.kind === "till" ? { ...r, category: treasuryCategoryLabel(r.category, r.type) } : r)}</td>
                  <td className="px-2 py-2 text-center text-success">{r.effect > 0 ? signed(r.effect) : ""}</td>
                  <td className="px-2 py-2 text-center text-destructive">{r.effect < 0 ? signed(r.effect) : ""}</td>
                  <td className="px-2 py-2">{r.party ?? "—"}</td>
                  <td className="px-2 py-2 whitespace-nowrap" dir="auto">{rowAccounts(r) || "—"}</td>
                  <td className="px-2 py-2 min-w-[220px]">{r.description ?? "—"}</td>
                  <td className="px-2 py-2 whitespace-nowrap">{r.by ?? "—"}</td>
                  <td className="px-2 py-2 whitespace-nowrap tabular-nums">{when(r.entered_at)}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr className="bg-muted/40 font-bold">
                  <td className="px-2 py-2" colSpan={2}>المجموع</td>
                  <td className="px-2 py-2 text-center" colSpan={2}>{inOutWord(rowsTotal(rows))} {formatEGP(Math.abs(rowsTotal(rows)))}</td>
                  <td colSpan={5} />
                </tr>
              </tfoot>
            )}
          </PermTable>
        </div>
      </section>
      {canAssign && (
        <div className="grid gap-4 sm:grid-cols-2">
          <ShellField label="الرقم الذي عليه المبلغ" required hint="ينتقل المبلغ كله إلى هذا الرقم في دفاتر الفرع">
            <Select value={accountId} onValueChange={setAccountId}>
              <SelectTrigger className="h-10" data-testid="unassigned-number"><SelectValue placeholder="اختر الرقم" /></SelectTrigger>
              <SelectContent>
                {numbers.map((n) => <SelectItem key={n.id} value={n.id}>{label(n)}</SelectItem>)}
              </SelectContent>
            </Select>
          </ShellField>
          <ShellField label="السبب" required htmlFor="unassigned-reason" hint="يُحفظ مع النقل في السجل">
            <Input id="unassigned-reason" className="h-10" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلًا: المبلغ وصل على رقم د/نور" />
          </ShellField>
        </div>
      )}
      {canAssign && chosen && effect && (
        <EffectBox testId="unassigned-effect" note="لا توجد حركة خزينة ولا سند ولا قيد — رصيد الوعاء والفرع كما هو.">
          <EffectLine label={`رصيد ${label(chosen)} في ${branchWord}`} before={bal(effect.before)} after={bal(effect.after)} warn={effect.after < 0} />
          <EffectLine label="مبلغ بدون رقم" before={`${inOutWord(amount)} ${formatEGP(Math.abs(amount))}`} after={bal(0)} />
        </EffectBox>
      )}
    </FormShell>
  );
}

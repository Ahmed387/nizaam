import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, ClipboardList } from "lucide-react";
import { formatEGP } from "@/lib/format";
import { fetchShiftDaySummary, summaryLines, type ShiftDaySummary } from "@/lib/shiftDaySummary";
import { shortDateTime } from "@/lib/shiftRows";
import { cn } from "@/lib/utils";

/** «ملخص الوردية» (0352): what the cashier did since the shift opened — every line opens its list. */
export function ShiftDaySummaryCard({ shiftId, blind }: { shiftId: string; blind?: boolean }) {
  const [s, setS] = useState<ShiftDaySummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetchShiftDaySummary(shiftId).then((d) => { if (live) setS(d); }).catch((e) => { if (live) setErr(e?.message ?? "تعذّر تحميل الملخص"); });
    return () => { live = false; };
  }, [shiftId]);
  if (err) return <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{err}</div>;
  if (!s) return <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>;
  const lines = summaryLines(s, formatEGP);
  const money = (s.money ?? []).filter((m) => Number(m.in) || Number(m.out));
  return (
    <div className="space-y-3" data-testid="shift-day-summary">
      <div className="flex items-center gap-2 font-bold">
        <ClipboardList className="h-5 w-5 text-primary" />
        ملخص الوردية — من {shortDateTime(s.opened_at)} حتى الآن
      </div>
      {lines.length === 0 ? (
        <div className="rounded-lg border p-3 text-sm text-muted-foreground">لا توجد عمليات مسجّلة في هذه الوردية.</div>
      ) : (
        <div className="rounded-lg border divide-y">
          {lines.map((l) => (
            <Link key={l.key} to={l.link ?? "#"} target="_blank" className="flex items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-muted/40" data-testid={`sum-${l.key}`}>
              <span><span className="font-semibold">{l.label}</span> <span className="text-muted-foreground">({l.detail})</span></span>
              {l.amount !== undefined && (
                <span className={cn("font-bold tabular-nums", l.tone === "in" ? "text-success" : l.tone === "out" ? "text-destructive" : "")}>{formatEGP(l.amount)}</span>
              )}
            </Link>
          ))}
        </div>
      )}
      {money.length > 0 && (
        <div className="rounded-lg border p-3 text-sm space-y-1.5" data-testid="sum-money">
          <div className="text-xs font-semibold text-muted-foreground">حركة الأموال حسب الوعاء</div>
          {money.map((m) => (
            <div key={m.method} className="flex items-center justify-between gap-3">
              <span>{m.label}</span>
              <span className="tabular-nums"><span className="text-success">دخل {formatEGP(Number(m.in))}</span> — <span className="text-destructive">خرج {formatEGP(Number(m.out))}</span></span>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-lg bg-muted/50 p-3"><div className="text-xs text-muted-foreground">الدرج بدأ بـ</div><div className="font-bold tabular-nums">{formatEGP(Number(s.opening_cash ?? 0))}</div></div>
        {!blind && s.expected_cash !== null && (
          <div className="rounded-lg bg-muted/50 p-3"><div className="text-xs text-muted-foreground">المتوقع في الدرج الآن</div><div className="font-bold tabular-nums text-primary">{formatEGP(Number(s.expected_cash))}</div></div>
        )}
      </div>
    </div>
  );
}

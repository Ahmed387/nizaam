import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { cairoTodayDay } from "@/lib/cairoDate";
import { cairoNowTime } from "@/lib/movementTime";

/**
 * Date + hour side by side like «تاريخ السند» (owner 2026-12-11 «دايما الوقت والتاريخ الحالين غير لو احنا غيرنا فيهم»).
 * The form keeps its own `date` and (optional) `time`: an empty time = «now» — the box shows the clock and follows it,
 * and the form sends nothing, so the server stamps the moment of saving. Typing an hour keeps it; «الآن» clears both.
 * Without `onTime` the hour is shown (following the clock) but not editable: that form's record takes the saving time.
 */
export function DateTimeBoxes({ date, onDate, time = "", onTime, dateDisabled, timeDisabled, min, max, testId = "dt", className = "", dateClassName = "", dateId }: {
  date: string; onDate: (d: string) => void; time?: string; onTime?: (t: string) => void;
  dateDisabled?: boolean; timeDisabled?: boolean; min?: string; max?: string; testId?: string; className?: string; dateClassName?: string;
  /** the date box's own id (a <Label htmlFor> points at it; old screens / tests use it) */ dateId?: string;
}) {
  const [clock, setClock] = useState(cairoNowTime());
  useEffect(() => { const t = setInterval(() => setClock(cairoNowTime()), 15_000); return () => clearInterval(t); }, []);
  const today = cairoTodayDay();
  const changed = !!time || (!!date && date !== today);
  const canTime = !!onTime && !timeDisabled;
  return (
    <div className={className} data-testid={testId}>
      <div className="flex gap-2">
        <Input type="date" dir="ltr" value={date} min={min} max={max ?? today} disabled={dateDisabled}
          onChange={(e) => e.target.value && onDate(e.target.value)} className={`h-11 flex-1 min-w-0 ${dateClassName}`} aria-label="التاريخ" id={dateId} data-testid={`${testId}-day`} />
        <Input type="time" dir="ltr" value={time || (date && date !== today ? "" : clock)} disabled={!canTime} onChange={(e) => onTime?.(e.target.value)}
          className="h-11 w-32" aria-label="الساعة" data-testid={`${testId}-time`}
          title={!canTime ? "تُسجَّل بساعة الحفظ" : time ? "الساعة التي كتبتها" : date && date !== today ? "فارغة = آخر اليوم" : "الساعة الآن — تتغير مع الوقت حتى تكتب غيرها"} />
      </div>
      <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
        <span>{changed ? "التاريخ والوقت كما كتبتهما" : "التاريخ والوقت الآن — يتغيّران مع الساعة حتى تغيّرهما"}</span>
        {changed && !dateDisabled && (
          <button type="button" className="text-primary hover:underline" data-testid={`${testId}-now`}
            onClick={() => { onDate(today); onTime?.(""); }}>الآن</button>
        )}
      </div>
    </div>
  );
}

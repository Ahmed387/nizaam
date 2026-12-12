import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { FieldHint, FieldTitle } from "@/components/forms/Field";
import type { ReactNode } from "react";
import { cairoTodayDay } from "@/lib/cairoDate";
import { cairoNowTime } from "@/lib/movementTime";

/**
 * Date + hour side by side like «تاريخ السند» (owner 2026-12-11 «دايما الوقت والتاريخ الحالين غير لو احنا غيرنا فيهم»).
 * The form keeps its own `date` and (optional) `time`: an empty time = «now» — the box shows the clock and follows it,
 * and the form sends nothing, so the server stamps the moment of saving. Typing an hour keeps it; «الآن» clears both.
 * Without `onTime` the hour is shown (following the clock) but not editable: that form's record takes the saving time.
 * Owner 2026-12-12 «التاريخ على خانة التاريخ وكلمة الوقت على الخانة بتاعتها»: the boxes carry their OWN titles — `dateLabel`
 * over the day and «الوقت» over the hour; a caller never puts one title over the pair.
 */
export function DateTimeBoxes({ date, onDate, time = "", onTime, dateDisabled, timeDisabled, min, max, testId = "dt", className = "", dateClassName = "", dateId, dateLabel = "التاريخ", timeLabel = "الوقت", required, note }: {
  date: string; onDate: (d: string) => void; time?: string; onTime?: (t: string) => void;
  dateDisabled?: boolean; timeDisabled?: boolean; min?: string; max?: string; testId?: string; className?: string; dateClassName?: string;
  /** the date box's own id (a <Label htmlFor> points at it; old screens / tests use it) */ dateId?: string;
  /** the word over the day box («تاريخ التحويل») and over the hour box */ dateLabel?: ReactNode; timeLabel?: ReactNode; required?: boolean;
  /** one more hint line of the form itself */ note?: ReactNode;
}) {
  const [clock, setClock] = useState(cairoNowTime());
  useEffect(() => { const t = setInterval(() => setClock(cairoNowTime()), 15_000); return () => clearInterval(t); }, []);
  const today = cairoTodayDay();
  const changed = !!time || (!!date && date !== today);
  const canTime = !!onTime && !timeDisabled;
  return (
    <div className={className} data-testid={testId}>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
        <FieldTitle htmlFor={dateId} required={required}>{dateLabel}</FieldTitle>
        <Input type="date" dir="ltr" value={date} min={min} max={max ?? today} disabled={dateDisabled}
          onChange={(e) => e.target.value && onDate(e.target.value)} className={`h-10 w-full min-w-0 ${dateClassName}`} aria-label="التاريخ" id={dateId} data-testid={`${testId}-day`} />
        </div>
        <div className="w-32 shrink-0">
        <FieldTitle>{timeLabel}</FieldTitle>
        <Input type="time" dir="ltr" value={time || (date && date !== today ? "" : clock)} disabled={!canTime} onChange={(e) => onTime?.(e.target.value)}
          className="h-10 w-full" aria-label="الساعة" data-testid={`${testId}-time`}
          title={!canTime ? "تُسجَّل بساعة الحفظ" : time ? "الساعة التي كتبتها" : date && date !== today ? "فارغة = آخر اليوم" : "الساعة الآن — تتغير مع الوقت حتى تكتب غيرها"} />
        </div>
      </div>
      <FieldHint>
        <span>{changed ? "التاريخ والوقت كما كتبتهما" : "التاريخ والوقت الآن — يتغيّران مع الساعة حتى تغيّرهما"}</span>
        {changed && !dateDisabled && (
          <button type="button" className="text-primary hover:underline" data-testid={`${testId}-now`}
            onClick={() => { onDate(today); onTime?.(""); }}>الآن</button>
        )}
      </FieldHint>
      {note && <FieldHint>{note}</FieldHint>}
    </div>
  );
}

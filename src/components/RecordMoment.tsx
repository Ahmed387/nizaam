// owner 2026-12-05 «عاوزين كل حاجة بالتاريخ والوقت … في حاجات بلقاها من غيرها»: a form whose server path records the moment
// of saving shows that moment too — the date and the hour, ticking, read-only. Forms that can back-date use their own inputs.
import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { cairoDayOf, cairoTodayDay } from "@/lib/cairoDate";
import { cairoNowTime, moveTimeValue } from "@/lib/movementTime";

/** `at` = an edit: the saved moment, fixed (owner 2026-12-12 «أي تعديل يفتح الشاشة الأصلية … وأي بيانات فيها تظهر») */
export function RecordMoment({ label = "التاريخ والوقت", className = "", at }: { label?: string; className?: string; at?: string | null }) {
  const [now, setNow] = useState({ day: cairoTodayDay(), time: cairoNowTime() });
  useEffect(() => {
    if (at) return;
    const t = setInterval(() => setNow({ day: cairoTodayDay(), time: cairoNowTime() }), 20_000);
    return () => clearInterval(t);
  }, [at]);
  const shown = at ? { day: cairoDayOf(at), time: moveTimeValue(at) } : now;
  return (
    <div className={className} data-testid="record-moment">
      <Label>{label}</Label>
      <div className="mt-1 flex gap-2">
        <Input type="date" value={shown.day} disabled className="h-9 flex-1" aria-label="التاريخ" />
        <Input type="time" value={shown.time} disabled className="h-9 w-28" aria-label="الساعة" />
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground">{at ? "التاريخ والوقت المحفوظان — لا يتغيران بالتعديل" : "يُسجَّل بتاريخ ووقت الحفظ"}</p>
    </div>
  );
}

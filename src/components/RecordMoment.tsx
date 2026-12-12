// owner 2026-12-05 «عاوزين كل حاجة بالتاريخ والوقت … في حاجات بلقاها من غيرها»: a form whose server path records the moment
// of saving shows that moment too — the date and the hour, ticking, read-only. Forms that can back-date use their own inputs.
import { useEffect, useState } from "react";
import { FieldHint, FieldTitle } from "@/components/forms/Field";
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
      {/* each box under its own word (owner 2026-12-12): «تاريخ ووقت الدفع» → «تاريخ الدفع» + «الوقت» */}
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <FieldTitle>{label.replace("تاريخ ووقت", "تاريخ").replace("التاريخ والوقت", "التاريخ")}</FieldTitle>
          <Input type="date" value={shown.day} disabled className="h-10 w-full" aria-label="التاريخ" />
        </div>
        <div className="w-32 shrink-0">
          <FieldTitle>الوقت</FieldTitle>
          <Input type="time" value={shown.time} disabled className="h-10 w-full" aria-label="الساعة" />
        </div>
      </div>
      <FieldHint>{at ? "التاريخ والوقت المحفوظان — لا يتغيران بالتعديل" : "يُسجَّل بتاريخ ووقت الحفظ"}</FieldHint>
    </div>
  );
}

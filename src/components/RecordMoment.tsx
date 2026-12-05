// owner 2026-12-05 «عاوزين كل حاجة بالتاريخ والوقت … في حاجات بلقاها من غيرها»: a form whose server path records the moment
// of saving shows that moment too — the date and the hour, ticking, read-only. Forms that can back-date use their own inputs.
import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { cairoTodayDay } from "@/lib/cairoDate";
import { cairoNowTime } from "@/lib/movementTime";

export function RecordMoment({ label = "التاريخ والوقت", className = "" }: { label?: string; className?: string }) {
  const [now, setNow] = useState({ day: cairoTodayDay(), time: cairoNowTime() });
  useEffect(() => {
    const t = setInterval(() => setNow({ day: cairoTodayDay(), time: cairoNowTime() }), 20_000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className={className} data-testid="record-moment">
      <Label className="text-xs">{label}</Label>
      <div className="mt-1 flex gap-2">
        <Input type="date" value={now.day} disabled className="h-9 flex-1" aria-label="التاريخ" />
        <Input type="time" value={now.time} disabled className="h-9 w-28" aria-label="الساعة" />
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground">يُسجَّل بتاريخ ووقت الحفظ</p>
    </div>
  );
}

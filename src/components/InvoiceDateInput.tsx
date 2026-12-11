import { useEffect, useState } from "react";
import { Calendar as CalendarIcon, Lock } from "lucide-react";
import { cairoTodayDay } from "@/lib/cairoDate";
import { cairoNowTime } from "@/lib/movementTime";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useParams } from "react-router-dom";

interface Props {
  /** ISO string or `YYYY-MM-DDTHH:mm` — accepts both. */
  value: string;
  onChange: (v: string) => void;
  label?: string;
}

/** Format a Date to the value shape a `datetime-local` input expects (local, no seconds). */
const toLocalInput = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const normalize = (v: string): string => {
  if (!v) return toLocalInput(new Date());
  // Already `YYYY-MM-DDTHH:mm`
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return v;
  // Legacy date-only string: keep the day, add current time
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const now = new Date();
    return `${v}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? toLocalInput(new Date()) : toLocalInput(d);
};

/**
 * Date + time input for new invoices. Only admin / super_admin can pick a non-now value.
 * For other roles the field is locked to the current moment (matches the DB trigger that
 * blocks backdating after creation).
 */
export function InvoiceDateInput({ value, onChange, label = "تاريخ ووقت الفاتورة" }: Props) {
  const { isAdmin, canInBranch } = useAuth();
  const { id: branchId } = useParams<{ id: string }>();
  // 0330: the owner / manager, or an employee the owner opened «تسجيل مستند بتاريخ قديم» for in this branch
  const canBackdate = isAdmin || canInBranch("doc_backdate.create", branchId);
  // owner 2026-12-11 «دايما الوقت والتاريخ الحالين غير لو احنا غيرنا فيهم»: a value with no hour (= «now») shows the
  // clock and follows it; the parent still holds the plain day, so the server stamps the moment of saving.
  const live = !value || /^\d{4}-\d{2}-\d{2}$/.test(value);
  const [clock, setClock] = useState(() => ({ day: cairoTodayDay(), time: cairoNowTime() }));
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setClock({ day: cairoTodayDay(), time: cairoNowTime() }), 15_000);
    return () => clearInterval(t);
  }, [live]);
  const current = normalize(value);
  const day = live ? (value || clock.day) : current.slice(0, 10);
  const time = live ? clock.time : current.slice(11, 16);
  const setDay = (d: string) => d && onChange(`${d}T${time}`);
  const setTime = (t: string) => t && onChange(`${day}T${t}`);

  return (
    <div className="space-y-1.5" data-testid="invoice-moment">
      <Label className="text-sm font-bold text-foreground flex items-center gap-1.5">
        <span className="w-1.5 h-1.5 rounded-full bg-primary" />
        <CalendarIcon className="w-3.5 h-3.5 text-primary" />
        {label}
        {!canBackdate && <Lock className="w-3 h-3 text-muted-foreground" />}
      </Label>
      <div className="flex gap-2">
        <Input type="date" value={day} max={cairoTodayDay()} onChange={(e) => setDay(e.target.value)} disabled={!canBackdate}
          className="h-10 flex-1 min-w-0" aria-label="التاريخ" data-testid="invoice-day"
          title={canBackdate ? "اختر التاريخ" : "التاريخ بتاريخ قديم يحتاج صلاحية «التاريخ والوقت» من صاحب الشركة"} />
        <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} disabled={!canBackdate}
          className="h-10 w-28" aria-label="الساعة" data-testid="invoice-time"
          title={live ? "الساعة الآن — تتغير مع الوقت حتى تكتب غيرها" : "الساعة التي كتبتها"} />
      </div>
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <span>{live ? "التاريخ والوقت الآن — يتغيّران مع الساعة حتى تغيّرهما" : "التاريخ والوقت كما كتبتهما"}</span>
        {!live && canBackdate && (
          <button type="button" className="text-primary hover:underline" onClick={() => onChange(cairoTodayDay())} data-testid="invoice-now">الآن</button>
        )}
      </div>
    </div>
  );
}

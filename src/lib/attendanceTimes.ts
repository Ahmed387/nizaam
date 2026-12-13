/**
 * «من … إلى …» on «حضور اليوم» (owner 2026-12-13, answers (أ) (أ) (أ)): the owner / whoever may edit attendance types when the
 * employee came and left. «حضر» fills them from his schedule (work_start → work_end), «نصف يوم» half of it, «بالساعة» 4 hours;
 * a check-in after start + grace makes the day «حضر متأخر» by itself. Times are Cairo wall-clock on the attendance day; a
 * leave time before the arrival time is the next day.
 */
import { lateMinutesOf } from "@/lib/attendanceSheet";

export type TimeEmp = { work_start?: string | null; work_end?: string | null; late_grace_minutes?: number | null };
export type TimedKind = "present" | "half_day" | "hourly";

const DEF_START = "09:00", DEF_END = "17:00";
export const hhmm = (t: string | null | undefined) => (t && /^\d{1,2}:\d{2}/.test(t) ? `${t.split(":")[0].padStart(2, "0")}:${t.split(":")[1].slice(0, 2)}` : null);
export const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
export const fromMin = (m: number) => { const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };
/** minutes from arrival to leaving (a leaving time before the arrival = the next day) */
export const spanMinutes = (from: string, to: string) => { const d = toMin(to) - toMin(from); return d > 0 ? d : d + 1440; };
export const shiftMinutes = (e: TimeEmp) => spanMinutes(hhmm(e.work_start) ?? DEF_START, hhmm(e.work_end) ?? DEF_END);

/** the times a status starts with: his schedule (or what is already recorded for the arrival) */
export function defaultTimes(e: TimeEmp, kind: TimedKind, keepFrom?: string | null, keepTo?: string | null, hourlyHours = 4): { from: string; to: string } {
  const from = hhmm(keepFrom) ?? hhmm(e.work_start) ?? DEF_START;
  if (kind === "present") return { from, to: hhmm(keepTo) ?? hhmm(e.work_end) ?? fromMin(toMin(from) + shiftMinutes(e)) };
  if (kind === "half_day") return { from, to: fromMin(toMin(from) + Math.round(shiftMinutes(e) / 2)) };
  return { from, to: fromMin(toMin(from) + Math.round(hourlyHours * 60)) };
}

/** Cairo's UTC offset in minutes on a day (Egypt has summer time) */
export function cairoOffsetMinutes(day: string): number {
  const d = new Date(`${day}T12:00:00Z`);
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
  const h = Number(p.find((x) => x.type === "hour")?.value ?? 12) % 24, m = Number(p.find((x) => x.type === "minute")?.value ?? 0);
  return h * 60 + m - 12 * 60;
}
/** the stored moments of a day's «من / إلى» */
export function timesToIso(day: string, from: string, to: string): { check_in: string; check_out: string } {
  const off = cairoOffsetMinutes(day);
  const base = Date.parse(`${day}T00:00:00Z`) - off * 60000;
  const inMs = base + toMin(from) * 60000;
  return { check_in: new Date(inMs).toISOString(), check_out: new Date(inMs + spanMinutes(from, to) * 60000).toISOString() };
}
/** a stored moment shown as Cairo «HH:MM» */
export function isoToHhmm(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(iso));
  const h = Number(p.find((x) => x.type === "hour")?.value ?? 0) % 24, m = Number(p.find((x) => x.type === "minute")?.value ?? 0);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** what is saved for a status with these times: present after start + grace = «late» (owner (أ)); hourly hours = the span */
export function timedPatch(e: TimeEmp, day: string, kind: TimedKind, from: string, to: string) {
  const iso = timesToIso(day, from, to);
  const late = kind === "present" && lateMinutesOf(iso.check_in, e as any) > 0;
  return { status: late ? "late" : kind, hours: kind === "hourly" ? Math.round((spanMinutes(from, to) / 60) * 100) / 100 : null, ...iso };
}

export const spanText = (from: string, to: string) => { const m = spanMinutes(from, to); return m % 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} ساعة` : `${m / 60} ساعات`; };
export const amPm = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "ص" : "م"}`; };

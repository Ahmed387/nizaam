/**
 * 0328 (owner 2026-12-05 «كل حاجة بالتوقيت تتحسب»): every till row has a moment (`treasury.moved_at` = date + time).
 * Back-dated rows with no typed hour sit at the END of their day; «سهل» and old back-dated rows keep 12:00.
 */

/** «4:00 م» — the hour of a moment in Cairo (same digits as shortDateTime) */
export function moveTimeText(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("ar-EG", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" });
}

/** "HH:MM" (24h) of a moment in Cairo — the value of an <input type="time"> */
export function moveTimeValue(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
}

/** the current Cairo time "HH:MM" */
export function cairoNowTime(now: Date = new Date()): string {
  return now.toLocaleTimeString("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
}

/** what blocks a typed hour (null = fine): not in the future of today */
export function moveTimeProblem(day: string, time: string, today: string, now: string): string | null {
  if (!time) return null;
  if (!/^\d{2}:\d{2}$/.test(time)) return "اكتب الساعة بشكل صحيح";
  if (day === today && time > now) return "هذه الساعة لم تأتِ بعد";
  if (day > today) return "هذا التاريخ لم يأتِ بعد";
  return null;
}

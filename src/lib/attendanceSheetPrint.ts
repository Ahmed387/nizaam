/** Printed «كشف الحضور والساعات» (owner 2026-12-13): one block per chosen employee, the same rows as the screen. */
import { hoursText, lateText, unitsText, type SheetDay, type SheetTotals } from "@/lib/attendanceSheet";

export interface SheetPrintHelpers { day: (d: SheetDay) => string; status: (d: SheetDay) => string; time: (t: string | null | undefined) => string }

export function attendanceSheetHtml(label: string, items: { name: string; days: SheetDay[]; totals: SheetTotals }[], h: SheetPrintHelpers): string {
  return items.map(({ name, days, totals }) => `
    <h2 style="margin:16px 0 6px">${name} — ${label}</h2>
    <div style="font-size:12px;margin-bottom:6px">حضور ${unitsText(totals.attended)} من ${totals.workDays} · غياب ${totals.absent} · ساعات ${hoursText(totals.minutes)}${totals.extraMinutes ? ` (إضافي ${hoursText(totals.extraMinutes)})` : ""} · سعر الساعة ${totals.hourRate} · تأخير ${lateText(totals.lateMinutes)} · بونص ${totals.bonus} · جزاء ${totals.penalty} · نسبة الحضور ${totals.attendPct ?? "—"}% · نسبة الغياب ${totals.absentPct ?? "—"}%</div>
    <table><thead><tr><th>اليوم</th><th>الحالة</th><th>دخول</th><th>خروج</th><th>الساعات</th><th>إضافي</th><th>تأخير</th><th>قيمة اليوم</th><th>بونص / جزاء</th></tr></thead><tbody>
    ${days.map((d) => `<tr><td>${h.day(d)}</td><td>${h.status(d)}</td><td>${h.time(d.checkIn)}</td><td>${h.time(d.checkOut)}</td><td>${d.suspect ? `${hoursText(d.rawMinutes)} ⚠️ الانصراف غير مضبوط` : d.noTimes ? "يوم كامل" : hoursText(d.minutes)}</td><td>${d.extraMinutes ? hoursText(d.extraMinutes) : "—"}</td><td>${lateText(d.lateMinutes)}</td><td>${d.value ?? "—"}</td><td>${d.notes.join(" · ") || "—"}</td></tr>`).join("")}
    </tbody></table>`).join("");
}

/**
 * «اتسجل بتاريخ قديم» (owner 2026-12-19, shifts / till audit point 2: «يتعلم التعديل بلون مختلف عشان اعرف والمالك يتبلغ»):
 * a voucher / till row whose day is BEFORE the day it was actually written. The real writing moment is the voucher's
 * `created_at` (the till row's own created_at is moved to its day). Shown in another colour next to the date, with where its
 * cash went: «برا الدرج» (in_drawer = false, migration 0429) or «من الدرج» (stamped for a shift, 0381).
 */
const cairoDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" });

/** the Cairo day it was written on, when that is after its own day; otherwise null */
export function lateEntryDay(day: string | null | undefined, writtenAt: string | null | undefined): string | null {
  if (!day || !writtenAt) return null;
  const d = new Date(writtenAt);
  if (Number.isNaN(d.getTime())) return null;
  const w = cairoDay.format(d);
  return w > day.slice(0, 10) ? w : null;
}

export type LateDrawer = "outside" | "drawer" | null;

/** where the cash of a late row went; null for non-cash or when not known */
export function lateDrawerOf(row: { payment_method?: string | null; in_drawer?: boolean | null; drawer_shift_id?: string | null }): LateDrawer {
  if ((row.payment_method || "cash") !== "cash") return null;
  if (row.drawer_shift_id) return "drawer";
  if (row.in_drawer === false) return "outside";
  return null;
}

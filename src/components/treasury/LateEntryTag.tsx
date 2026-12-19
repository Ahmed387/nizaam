import { formatDate } from "@/lib/format";
import { lateDrawerOf, lateEntryDay } from "@/lib/lateEntry";

/** «اتسجل يوم … · برا الدرج» next to the date of a row written on a later day (owner 2026-12-19) */
export function LateEntryTag({ day, writtenAt, row }: {
  day: string | null | undefined;
  writtenAt: string | null | undefined;
  row?: { payment_method?: string | null; in_drawer?: boolean | null; drawer_shift_id?: string | null };
}) {
  const w = lateEntryDay(day, writtenAt);
  if (!w) return null;
  const where = row ? lateDrawerOf(row) : null;
  return (
    <div data-testid="late-entry" className="mt-0.5 inline-block rounded bg-warning/15 px-1 text-[11px] font-semibold text-warning"
         title="السند ده اتسجل بعد يومه">
      اتسجل {formatDate(w)}{where === "outside" ? " · برا الدرج" : where === "drawer" ? " · من الدرج" : ""}
    </div>
  );
}

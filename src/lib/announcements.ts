/** Platform announcements (0403): which ones a user still sees after closing some on this device. */
export interface Announcement { id: number; title: string; body: string | null; level: "info" | "warning" }

export const DISMISS_KEY = "ann:v1:dismissed";

export function readDismissed(store: Pick<Storage, "getItem"> | null): number[] {
  try {
    const v = JSON.parse(store?.getItem(DISMISS_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "number") : [];
  } catch { return []; }
}

/** Only ids still showing are kept, so the list never grows forever. */
export function dismissIds(current: Announcement[], dismissed: number[], id: number): number[] {
  const live = new Set(current.map((a) => a.id));
  return Array.from(new Set([...dismissed.filter((d) => live.has(d)), id]));
}

export function visibleAnnouncements(all: Announcement[], dismissed: number[]): Announcement[] {
  const d = new Set(dismissed);
  return all.filter((a) => !d.has(a.id));
}

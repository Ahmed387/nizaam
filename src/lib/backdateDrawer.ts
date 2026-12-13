/**
 * «الفلوس دي دخلت / طلعت من الدرج دلوقتي؟» (0381, owner 2026-12-13 (ب)): a CASH movement entered with an OLD date while the
 * person's own shift is open. «آه» = it counts in the open shift's drawer (server: `set_backdate_drawer` → the till row gets
 * `drawer_shift_id`); «لا» = only on its own day, as before. The answer is required before saving.
 */
import { supabase } from "@/integrations/supabase/client";
import { formatEGP } from "@/lib/format";

export const isOldDay = (day: string | null | undefined, today: string) => !!day && /^\d{4}-\d{2}-\d{2}/.test(day) && day.slice(0, 10) < today;

const WD = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
export const dayLabel = (day: string) => `${WD[new Date(`${day.slice(0, 10)}T00:00:00`).getDay()]} ${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}`;

export function backdateTexts(direction: "in" | "out", amount: number, day: string) {
  const money = amount > 0 ? `الـ ${formatEGP(amount)}` : "الفلوس";
  return direction === "out"
    ? { q: `التاريخ قديم (${dayLabel(day)}) — هل خرجت ${money} من الدرج الآن؟`,
        yes: "نعم، خرجت من الدرج الآن", yesHint: "تُخصم من ورديتك المفتوحة، ويبقى المستند بتاريخه في الدفاتر.",
        no: `لا، خرجت يوم ${dayLabel(day)} وحُسبت وقتها`, noHint: "لا تمسّ ورديتك المفتوحة — تُحسب على يومها فقط." }
    : { q: `التاريخ قديم (${dayLabel(day)}) — هل دخلت ${money} الدرج الآن؟`,
        yes: "نعم، دخلت الدرج الآن", yesHint: "تُضاف إلى ورديتك المفتوحة، ويبقى المستند بتاريخه في الدفاتر.",
        no: `لا، دخلت يوم ${dayLabel(day)} وحُسبت وقتها`, noHint: "لا تمسّ ورديتك المفتوحة — تُحسب على يومها فقط." };
}

export const BACKDATE_MISSING = "اختر أولًا: هل دخلت الفلوس الدرج الآن أم يوم المستند؟";

// the form currently showing the question (one at a time)
let need = false;
let answer: boolean | null = null;
const subs = new Set<() => void>();
export function setBackdateState(n: boolean, a: boolean | null) { need = n; answer = a; subs.forEach((f) => f()); }
export const backdateMissing = () => need && answer === null;
export const backdateAnswer = () => (need ? answer : null);
export function subscribeBackdate(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }

export async function setBackdateDrawer(branchId: string, inDrawer: boolean | null) {
  const { error } = await (supabase.rpc as any)("set_backdate_drawer", { p_branch: branchId, p_in_drawer: inDrawer });
  if (error) throw error;
}

// «راجع قبل التنفيذ» (owner 2026-12-11: «شاشة تاكيد قبل عمل نقل او تسوية … بعد كل نافذة بناخد فيها قرار … يظهر فيها اللي
// هيتنفذ»; «تظهر زي ما انت عاملها في الصورة»، «في كل الشاشات»، «مع اقتراحك تمام بالإعداد»). ONE page for every recording
// window: what was typed (rows), the amount, «ما سيحدث» (before ← after) and two buttons — «تأكيد وتنفيذ» saves, «رجوع للتعديل»
// goes back to the window with everything still typed. Nothing is saved before «تأكيد وتنفيذ».
//   const review = useReview(branchId);
//   if (!(await review({ title: "سند صرف", rows: [...], amount: 1500, effects: [...] }))) return;
// The company owner may let ONE employee skip it (permission «الحفظ بدون صفحة المراجعة» = review_skip.create, migration
// 0371); the owner himself always sees it.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, ClipboardCheck } from "lucide-react";
import { useAuthMaybe } from "@/contexts/AuthContext";
import { formatEGP } from "@/lib/format";
import { cleanRows, momentText, type ReviewRow, type ReviewSpec } from "@/lib/review";
import { useCurrentUserName } from "@/components/LockedRecipient";
import { cairoTodayDay } from "@/lib/cairoDate";
import { cairoNowTime } from "@/lib/movementTime";

type Pending = ReviewSpec & { resolve: (ok: boolean) => void };
let emit: ((p: Pending | null) => void) | null = null;

/** shows the page and waits for the answer (true = «تأكيد وتنفيذ») */
export function reviewBeforeSave(spec: ReviewSpec): Promise<boolean> {
  if (!emit) return Promise.resolve(true);
  // browser tests (navigator.webdriver) run the screens without the page unless a test asks for it (window.__E2E_REVIEW__)
  if (typeof navigator !== "undefined" && navigator.webdriver && !(window as any).__E2E_REVIEW__) {
    (window as any).__lastReview = spec;
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => emit!({ ...spec, resolve }));
}

/** the screens' door: skips the page only for an employee the owner opened «الحفظ بدون صفحة المراجعة» for */
export function useReview(branchId?: string | null) {
  // a stand-alone render (a browser-test harness) has no auth provider: nobody skips the page, nothing reloads
  const auth = useAuthMaybe();
  const skip = !!auth && !auth.isOwner && !!auth.canInBranch?.("review_skip.create", branchId ?? null);
  return useCallback((spec: ReviewSpec) => (skip ? Promise.resolve(true) : reviewBeforeSave(spec)), [skip]);
}

/** the three rows every page starts with: «التاريخ والوقت», «الفرع», «الموظف» */
export function useReviewBase(branchId?: string | null) {
  const branches = useAuthMaybe()?.branches ?? [];
  const me = useCurrentUserName();
  const branchName = branches.find((b) => b.id === branchId)?.name ?? "";
  return useCallback((day?: string | null, time?: string | null, who?: string): ReviewRow[] => {
    const today = cairoTodayDay();
    const d = day || today;
    const t = time || (d === today ? cairoNowTime() : "");
    return [
      { label: "التاريخ والوقت", value: momentText(d, t, today), testId: "review-moment" },
      { label: "الفرع", value: branchName },
      { label: "الموظف", value: who ?? me },
    ];
  }, [branchName, me]);
}

const valueText = (v: ReactNode) => (typeof v === "number" ? formatEGP(v) : typeof v === "string" ? v.replace(/\p{Extended_Pictographic}\uFE0F?\s*/gu, "") : v);

export function ReviewHost() {
  const [p, setP] = useState<Pending | null>(null);
  useEffect(() => {
    emit = setP;
    return () => { emit = null; };
  }, []);
  useEffect(() => {
    if (!p) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
      // Enter = «تأكيد وتنفيذ», Esc = «رجوع للتعديل» (owner 2026-12-12)
      if (e.key === "Enter") { p.resolve(true); setP(null); return; }
      p.resolve(false);
      setP(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [p]);
  if (!p) return null;
  const done = (ok: boolean) => { p.resolve(ok); setP(null); };
  const rows = cleanRows(p.rows);
  const effects = (p.effects ?? []).filter((e) => e && e.label);
  // a document on an earlier day: say what that means (owner 2026-12-12 «لو السند قبل التسوية … لو قبل الجرد»)
  const today = cairoTodayDay();
  const old = p.day && p.day < today ? p.day : null;

  return createPortal(
    <div dir="rtl" className="fixed inset-0 z-[210] flex items-start justify-center bg-background/70 backdrop-blur-sm px-3 pt-6 sm:pt-10 overflow-y-auto pointer-events-auto"
      style={{ pointerEvents: "auto" }} data-review-host="">
      <div role="dialog" aria-modal="true" aria-label={`راجع قبل التنفيذ — ${p.title}`} data-testid="review-page"
        className={`${p.wide ? "w-[min(96vw,76rem)]" : "w-[min(96vw,34rem)]"} mb-6 rounded-2xl border bg-card shadow-2xl overflow-hidden text-right animate-in fade-in-0 slide-in-from-top-6 duration-200`}
        style={{ pointerEvents: "auto" }}>
        <div className="flex items-center gap-3 px-5 py-4 border-b bg-warning/10">
          <div className="shrink-0 w-11 h-11 rounded-full bg-card text-warning flex items-center justify-center"><ClipboardCheck className="w-5 h-5" /></div>
          <div className="min-w-0">
            <div className="text-lg font-bold leading-tight" data-testid="review-title">راجع قبل التنفيذ — {p.title}</div>
            <div className="text-xs text-muted-foreground mt-0.5">لن يُحفظ شيء قبل الضغط على «{p.confirmLabel ?? "تأكيد وتنفيذ"}»</div>
          </div>
        </div>
        <div className={`px-5 py-4 space-y-4 ${p.wide ? "max-h-[78vh]" : "max-h-[70vh]"} overflow-y-auto`}>
          {rows.length > 0 && (
            <div>
              <div className="text-xs text-muted-foreground mb-1.5">البيانات</div>
              <dl className="divide-y divide-border/60 text-sm" data-testid="review-rows">
                {rows.map((r, i) => (
                  <div key={i} className="flex items-start gap-3 py-1.5" data-testid={r.testId}>
                    <dt className={`${p.wide ? "w-1/4" : "w-2/5"} shrink-0 text-muted-foreground`}>{r.label}</dt>
                    <dd className="flex-1 min-w-0 break-words font-medium">{valueText(r.value)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {p.amount !== undefined && p.amount !== null && (
            <div className="flex items-baseline justify-between rounded-lg bg-muted/50 px-4 py-3" data-testid="review-amount">
              <span className="text-sm text-muted-foreground">{p.amountLabel ?? "المبلغ"}</span>
              <span className="text-2xl font-bold tabular-nums">{valueText(p.amount)}</span>
            </div>
          )}
          {(effects.length > 0 || p.effectsNode) && (
            <div>
              <div className="text-xs text-muted-foreground mb-1.5">ما سيتم تنفيذه</div>
              <div className="rounded-lg border px-3 py-2 text-sm leading-7" data-testid="review-effects">
                {effects.map((e, i) => (
                  <div key={i} className={e.warn ? "text-destructive" : undefined}>
                    {valueText(e.label)}: {e.before !== undefined && <span className="tabular-nums">{valueText(e.before)}</span>}
                    {e.before !== undefined && e.after !== undefined && " ← "}
                    {e.after !== undefined && <span className="font-bold tabular-nums">{valueText(e.after)}</span>}
                  </div>
                ))}
                {p.effectsNode}
              </div>
            </div>
          )}
          {old && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs leading-6" data-testid="review-old-day">
              <b>بتاريخ قديم ({old.slice(8, 10)}/{old.slice(5, 7)}):</b> يُسجَّل في يومه، فأرصدة الأيام التي بعده تتغير بقيمته.
              لو بعد هذا اليوم اتعملت <b>تسوية للوعاء</b> أو <b>جرد</b> أو اتقفلت <b>وردية</b>، أرقامهم المسجلة لا تتغير — والفرق يظهر في التسوية أو الجرد أو الوردية التالية.
            </div>
          )}
          {p.note && <div className="text-xs text-muted-foreground leading-5" data-testid="review-note">{p.note}</div>}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
          <button type="button" onClick={() => done(true)} data-testid="review-confirm"
            className="inline-flex items-center gap-2 h-10 px-6 rounded-md bg-primary text-primary-foreground font-bold hover:opacity-90">
            <Check className="w-4 h-4" />{p.confirmLabel ?? "تأكيد وتنفيذ"}
          </button>
          <button type="button" onClick={() => done(false)} data-testid="review-back"
            className="inline-flex items-center gap-2 h-10 px-4 rounded-md border hover:bg-muted">
            <ArrowRight className="w-4 h-4" />رجوع للتعديل
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

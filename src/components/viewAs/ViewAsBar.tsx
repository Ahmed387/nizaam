import { Eye, LogOut, SlidersHorizontal } from "lucide-react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";

/**
 * «اكشف حساب» (owner 2026-12-19): the bar on top of every page while the owner looks through an employee's eyes.
 * What the page shows is what he sees; a button that would write says «يقدر يعمل الخطوة دي» and writes nothing.
 * «ظبط الصفحة دي» leaves the mode and opens the same page in «افتح الصفحة وظبطها» for him.
 */
export function ViewAsBar() {
  const { viewAs, stopViewAs } = useAuth();
  const loc = useLocation();
  if (!viewAs) return null;
  const tune = `${loc.pathname}?perm_for=${viewAs.id}${loc.pathname.startsWith("/branch/") ? "&perm_scope=branch" : ""}`;
  return (
    <div dir="rtl" role="region" aria-label="وضع اكشف حساب" data-testid="view-as-bar" className="sticky top-0 z-[61] bg-amber-500 text-slate-950">
      <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
        <span className="flex items-center gap-2 font-extrabold"><Eye className="w-4 h-4" aria-hidden="true" /> انت شايف النظام بعين «{viewAs.name}»</span>
        <span className="font-medium">للمشاهدة بس: اللي ظاهر هنا هو اللي ظاهر عنده، وأي زرار تدوس عليه يقولك يقدر ولا لأ ومش بيتنفذ.</span>
        <span className="flex-1" />
        <button type="button" onClick={() => stopViewAs(tune)} className="inline-flex items-center gap-1 min-h-[34px] rounded-lg border border-slate-900/40 px-3 font-bold hover:bg-amber-400">
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" /> ظبط الصفحة دي
        </button>
        <button type="button" onClick={() => stopViewAs()} className="inline-flex items-center gap-1 min-h-[34px] rounded-lg bg-slate-900 text-white px-3 font-extrabold">
          <LogOut className="w-4 h-4" aria-hidden="true" /> خروج
        </button>
      </div>
    </div>
  );
}

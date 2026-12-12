/**
 * «اللسان الجانبي» (owner 2026-12-12, after the side tab of the bank's site in his video): a small handle on the left
 * edge of every page; a click slides a panel out, another click hides it. It holds
 *  1) what waits for the owner on every page — the provisional count settlements (0376, owner only, red count), and
 *  2) «صفحاتي المفضلة» (0377, every user; not «اختصارات» — that word is the keyboard guide on the invoice screen): his own pages, added with «+» from the page he stands on.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Check, ChevronLeft, ChevronRight, ClipboardCheck, ExternalLink, Plus, Star, X } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useDisplaySettings } from "@/lib/displaySettings";
import { confirmLeave } from "@/lib/leaveGuard";
import { fetchProvisionalCounts, PROVISIONAL_EVENT, type ProvisionalCount } from "@/lib/countProvisional";
import { addProblem, addShortcut, loadShortcuts, MAX_SHORTCUTS, pageLabel, removeShortcut, shortcutPath, type ShortcutStore } from "@/lib/shortcuts";
import { ProvisionalCountCards } from "./ProvisionalCountCards";

export function SideTab({ shellTitle }: { shellTitle?: string }) {
  const { isOwner, user } = useAuth();
  const loc = useLocation();
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<ProvisionalCount[]>([]);
  const [store, setStore] = useState<ShortcutStore>({ list: [], server: false });
  const [open, setOpen] = useState(false);
  const [here, setHere] = useState("");
  const [busy, setBusy] = useState(false);
  const uid = user?.id;
  const shown = useDisplaySettings().sideTab;   // settings ← «البحث والعرض» (owner 2026-12-12 «زرار في الاعدادات اخفاء او عدم اظهاره»)

  const loadWaiting = useCallback(() => { if (isOwner && uid) fetchProvisionalCounts().then(setRows).catch(() => setRows([])); }, [isOwner, uid]);
  useEffect(() => {
    loadWaiting();
    const t = setInterval(() => { if (!document.hidden) loadWaiting(); }, 120_000);
    window.addEventListener(PROVISIONAL_EVENT, loadWaiting);
    return () => { clearInterval(t); window.removeEventListener(PROVISIONAL_EVENT, loadWaiting); };
  }, [loadWaiting]);
  useEffect(() => { if (uid) loadShortcuts(uid).then(setStore).catch(() => undefined); }, [uid]);

  // the page's own name is read when the panel opens (the heading is on screen by then)
  useEffect(() => { if (open) setHere(pageLabel(document, loc.search)); }, [open, loc.pathname, loc.search]);
  useEffect(() => {
    if (!open) return;
    // a question raised from the panel (confirm page, toast) is not «outside» it
    const out = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!box.current || box.current.contains(t)) return;
      if (t?.closest?.('[role="dialog"], [role="alertdialog"], [data-confirm-host], [data-review-host], [data-sonner-toaster]')) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", out); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", esc); };
  }, [open]);

  if (!uid || !shown) return null;
  const path = shortcutPath(loc.pathname, loc.search);
  const problem = addProblem(store.list, path);
  const waiting = rows.length;

  const add = async () => {
    setBusy(true);
    try { setStore({ ...store, list: await addShortcut(uid, store, { label: here || "صفحة", hint: shellTitle || null, path }) }); toast.success("أُضيفت الصفحة إلى صفحاتك المفضلة"); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    try { setStore({ ...store, list: await removeShortcut(uid, store, id) }); } catch (e: any) { toast.error(e.message); }
  };
  const go = async (to: string) => { if (await confirmLeave()) { setOpen(false); navigate(to); } };

  // the handle rides on the panel's right side (like the bank's side tab): closed = only the handle on the edge
  return (
    <div ref={box} dir="ltr" className="fixed left-0 top-1/2 z-40 flex -translate-y-1/2 items-center no-print" data-testid="side-tab">
      {open && (
        <div dir="rtl" className="max-h-[80vh] w-[min(88vw,22rem)] overflow-y-auto rounded-r-2xl border border-l-0 bg-background p-3 shadow-2xl animate-in slide-in-from-left-6 duration-200" data-testid="side-tab-panel">
          {waiting > 0 && (
            <section className="mb-4" data-testid="side-tab-waiting">
              <div className="mb-3 flex items-center gap-2 border-b pb-2">
                <ClipboardCheck className="h-5 w-5 shrink-0 text-warning" />
                <div className="font-bold leading-6">تسويات مؤقتة تنتظر قرارك</div>
                <span className="mr-auto rounded-full bg-destructive px-2 text-xs font-bold leading-5 text-destructive-foreground">{waiting}</span>
              </div>
              <ProvisionalCountCards rows={rows} onChanged={loadWaiting} compact />
            </section>
          )}
          <section data-testid="side-tab-shortcuts">
            <div className="mb-2 flex items-center gap-2 border-b pb-2">
              <Star className="h-5 w-5 shrink-0 text-primary" />
              <div className="font-bold leading-6">صفحاتي المفضلة</div>
              <span className="mr-auto text-xs tabular-nums text-muted-foreground">{store.list.length} من {MAX_SHORTCUTS}</span>
            </div>
            {store.list.length === 0 && (
              <div className="rounded-lg border border-dashed p-3 text-center text-xs leading-6 text-muted-foreground" data-testid="shortcuts-empty">
                لا توجد صفحات مفضلة بعد. افتح أي صفحة أو تبويب واضغط «+» لإضافته هنا.
              </div>
            )}
            <div className="space-y-1.5">
              {store.list.map((s) => (
                <div key={s.id} className={`flex items-center gap-1 rounded-lg border ${s.path === path ? "border-primary/40 bg-primary/5" : "bg-card"}`} data-testid={`shortcut-row-${s.id}`}>
                  <button type="button" onClick={() => go(s.path)} className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-right hover:bg-muted/50" data-testid={`shortcut-open-${s.id}`}>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><ExternalLink className="h-4 w-4" /></span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold leading-6">{s.label}</span>
                      {s.hint && <span className="block truncate text-[11px] leading-4 text-muted-foreground">{s.hint}</span>}
                    </span>
                  </button>
                  <button type="button" onClick={() => remove(s.id)} title="حذف من المفضلة" aria-label={`حذف ${s.label} من المفضلة`}
                    className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive" data-testid={`shortcut-remove-${s.id}`}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
            <button type="button" onClick={add} disabled={busy || !!problem} data-testid="shortcut-add"
              className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed px-3 py-2.5 text-sm font-bold leading-6 ${problem ? "cursor-default text-muted-foreground" : "border-primary/60 text-primary hover:bg-primary/5"}`}>
              {problem === "exists" ? <><Check className="h-4 w-4 shrink-0" /> هذه الصفحة في المفضلة</>
                : problem === "max" ? <>الحد الأقصى {MAX_SHORTCUTS} صفحات — احذف صفحة أولاً</>
                : problem === "bad" ? <>لا يمكن إضافة هذه الصفحة</>
                : <><Plus className="h-4 w-4 shrink-0" /> <span className="truncate">أضف الصفحة الحالية{here ? ` «${here}»` : ""}</span></>}
            </button>
          </section>
        </div>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} data-testid="side-tab-handle" aria-expanded={open}
        title={open ? "إخفاء" : waiting ? `${waiting} تسوية مؤقتة تنتظر قرارك` : "صفحاتي المفضلة"}
        className={`box-border flex w-5 min-w-0 lg:w-6 flex-col items-center justify-center gap-1.5 rounded-r-xl p-0 shadow-lg transition-colors hover:brightness-95 ${waiting ? "h-24 bg-warning text-warning-foreground" : "h-16 border border-l-0 bg-card text-muted-foreground hover:text-primary"}`}>
        {waiting > 0 && <span className="min-w-[18px] rounded-full bg-destructive px-1 text-center text-[11px] font-bold leading-[18px] text-destructive-foreground" data-testid="side-tab-count">{waiting}</span>}
        {waiting > 0 ? <ClipboardCheck className="h-4 w-4" /> : <Star className="h-4 w-4" />}
        {open ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
      </button>
    </div>
  );
}

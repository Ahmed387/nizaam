import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

/** how far from the end / the start of the page the arrow shows up (px) */
export const SCROLL_ARROW_FAR = 400;
export type ArrowDir = "down" | "up" | null;
/** pure rule: a down arrow while a long page has much left below, an up arrow once the end is near after a long scroll */
export function arrowFor(top: number, height: number, viewport: number): ArrowDir {
  const left = height - top - viewport;
  if (height < viewport + SCROLL_ARROW_FAR) return null;
  if (left > SCROLL_ARROW_FAR) return "down";
  return top > SCROLL_ARROW_FAR * 1.5 ? "up" : null;
}

/** the per-device choice «إظهار سهم النزول» (Profile → تفضيلات العرض); "off" = hidden, anything else = shown */
export const SCROLL_ARROW_KEY = "ui:scrollArrow:v1";
const SCROLL_ARROW_EVENT = "ui:scrollArrow";
export function readScrollArrowEnabled(): boolean {
  try { return localStorage.getItem(SCROLL_ARROW_KEY) !== "off"; } catch { return true; }
}
export function useScrollArrowEnabled(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(readScrollArrowEnabled);
  useEffect(() => {
    const sync = () => setOn(readScrollArrowEnabled());
    window.addEventListener(SCROLL_ARROW_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(SCROLL_ARROW_EVENT, sync); window.removeEventListener("storage", sync); };
  }, []);
  const set = useCallback((v: boolean) => {
    try { if (v) localStorage.removeItem(SCROLL_ARROW_KEY); else localStorage.setItem(SCROLL_ARROW_KEY, "off"); } catch { /* private mode */ }
    setOn(v);
    window.dispatchEvent(new Event(SCROLL_ARROW_EVENT));
  }, []);
  return [on, set];
}

/**
 * One round arrow at the middle bottom of every page (owner 2026-12-02, like Claude's «انزل لآخر المحادثة»): down to the end of a
 * long page, and back up to its start once the end is near. Never printed; sits under dialogs (z-40).
 */
export function ScrollArrow() {
  const [dir, setDir] = useState<ArrowDir>(null);
  const [enabled] = useScrollArrowEnabled();
  useEffect(() => {
    if (!enabled) return;
    const read = () => {
      const el = document.scrollingElement || document.documentElement;
      setDir(arrowFor(el.scrollTop, el.scrollHeight, el.clientHeight || window.innerHeight));
    };
    read();
    window.addEventListener("scroll", read, { passive: true });
    window.addEventListener("resize", read);
    const timer = window.setInterval(read, 1000);   // the page grows while its data arrives
    return () => { window.removeEventListener("scroll", read); window.removeEventListener("resize", read); window.clearInterval(timer); };
  }, [enabled]);
  if (!enabled || !dir) return null;
  const go = () => {
    const el = document.scrollingElement || document.documentElement;
    window.scrollTo({ top: dir === "down" ? el.scrollHeight : 0, behavior: "smooth" });
  };
  const Icon = dir === "down" ? ArrowDown : ArrowUp;
  return (
    <button type="button" data-testid="scroll-arrow" data-no-print="" onClick={go}
      aria-label={dir === "down" ? "انزل إلى آخر الصفحة" : "اصعد إلى أول الصفحة"} title={dir === "down" ? "إلى آخر الصفحة" : "إلى أول الصفحة"}
      className="print:hidden fixed bottom-6 left-1/2 z-40 flex h-10 w-10 -translate-x-1/2 items-center justify-center rounded-full border bg-popover text-foreground shadow-md hover:bg-muted">
      <Icon className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

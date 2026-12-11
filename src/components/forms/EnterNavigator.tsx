// Enter moves on (owner «تمام» 2026-12-12): inside a window, Enter in a field goes to the next field; in the LAST field it
// presses the window's main button (`data-primary`: save / approve / edit …), which opens «راجع قبل التنفيذ» where Enter =
// «تأكيد وتنفيذ». A text area keeps Enter for a new line; lists, pickers and buttons keep their own Enter.
import { useEffect } from "react";

const FIELD = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([disabled]):not([readonly]), select:not([disabled])';

export function nextFieldOrPrimary(from: HTMLElement): HTMLElement | null {
  const box = from.closest('[role="dialog"], [data-review-host]') as HTMLElement | null;
  if (!box) return null;
  const fields = Array.from(box.querySelectorAll<HTMLElement>(FIELD)).filter((el) => el.offsetParent !== null);
  const i = fields.indexOf(from);
  if (i >= 0 && i < fields.length - 1) return fields[i + 1];
  // a plain window: its footer's last button is the main one (the footer shows it first)
  return box.querySelector<HTMLElement>("[data-primary]:not([disabled])") ?? box.querySelector<HTMLElement>("[data-dlg-footer] > button:last-child:not([disabled])");
}

export function EnterNavigator() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (!t || !t.matches?.(FIELD)) return;
      if (t.getAttribute("role") === "combobox" || t.closest('[role="listbox"], [cmdk-root], [data-enter-own]')) return;
      const next = nextFieldOrPrimary(t);
      if (!next) return;
      e.preventDefault();
      if (next.matches("[data-primary]")) next.click(); else next.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

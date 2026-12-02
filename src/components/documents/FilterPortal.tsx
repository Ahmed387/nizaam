import { createPortal } from "react-dom";
import type { ReactNode } from "react";

/**
 * The treasury page has ONE filter box at the top (owner 2026-12-02): each tab's own filter is drawn there, not above its
 * table. A tab hands its filter to this component with the page's slot; without a slot (the tab used on its own) it stays
 * where it is.
 */
export function FilterPortal({ slot, children }: { slot?: HTMLElement | null; children: ReactNode }) {
  return slot ? createPortal(children, slot) : <>{children}</>;
}

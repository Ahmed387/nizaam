/**
 * Shortcut chips under a long tab (owner 2026-12-13 «زراير صغيرة»): each one scrolls to its part of the page; they stay at
 * the top while scrolling, and the part on screen is the blue one.
 */
import { useEffect, useRef, useState } from "react";

export function JumpChips({ items }: { items: { id: string; label: string }[] }) {
  const [active, setActive] = useState(items[0]?.id);
  const lock = useRef(0); // after a click the chip stays blue while the page scrolls to it (the last part may never reach the top)
  useEffect(() => {
    const onScroll = () => {
      if (Date.now() < lock.current) return;
      let cur = items[0]?.id;
      for (const it of items) { const el = document.getElementById(it.id); if (el && el.getBoundingClientRect().top <= 140) cur = it.id; }
      setActive(cur);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true } as any);
  }, [items.map((i) => i.id).join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="sticky top-0 z-30 -mx-1 mb-3 flex flex-wrap gap-2 bg-background/95 px-1 py-2 backdrop-blur" data-testid="jump-chips" data-no-print="">
      {items.map((it) => (
        <button key={it.id} type="button" data-testid={`jump-${it.id}`} aria-current={active === it.id ? "true" : undefined}
          onClick={() => { lock.current = Date.now() + 1500; setActive(it.id); document.getElementById(it.id)?.scrollIntoView({ behavior: "smooth", block: "start" }); }}
          className={`rounded-full border px-3 py-1 text-sm font-bold transition-colors ${active === it.id ? "border-primary bg-primary/10 text-primary" : "border-border bg-card text-foreground hover:border-primary/50"}`}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

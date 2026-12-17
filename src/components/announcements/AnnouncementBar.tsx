import { useEffect, useState } from "react";
import { X, Megaphone, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { DISMISS_KEY, dismissIds, readDismissed, visibleAnnouncements, type Announcement } from "@/lib/announcements";

/** Platform announcements (0403) above every page; each one can be closed on this device. */
export function AnnouncementBar() {
  const [all, setAll] = useState<Announcement[]>([]);
  const [dismissed, setDismissed] = useState<number[]>(() => readDismissed(typeof localStorage === "undefined" ? null : localStorage));

  useEffect(() => {
    let alive = true;
    const load = () => {
      try {
        const q = (supabase as any).rpc?.("active_announcements");
        q?.then?.((r: any) => { if (alive && r && !r.error && Array.isArray(r.data)) setAll(r.data as Announcement[]); }, () => {});
      } catch { /* an announcement never breaks a page */ }
    };
    load();
    const t = setInterval(load, 15 * 60_000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const close = (id: number) => {
    const next = dismissIds(all, dismissed, id);
    setDismissed(next);
    try { localStorage.setItem(DISMISS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  };

  const show = visibleAnnouncements(all, dismissed);
  if (!show.length) return null;
  return (
    <div className="space-y-2 mb-3" data-testid="announcement-bar">
      {show.map((a) => (
        <div key={a.id} role="status"
          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${a.level === "warning" ? "border-warning/50 bg-warning/10" : "border-primary/40 bg-primary/5"}`}>
          {a.level === "warning" ? <AlertTriangle className="w-4 h-4 mt-0.5 text-warning shrink-0" /> : <Megaphone className="w-4 h-4 mt-0.5 text-primary shrink-0" />}
          <div className="flex-1 min-w-0">
            <div className="font-semibold">{a.title}</div>
            {a.body && <div className="text-muted-foreground whitespace-pre-line">{a.body}</div>}
          </div>
          <button type="button" aria-label="إخفاء الإعلان" className="text-muted-foreground hover:text-foreground" onClick={() => close(a.id)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

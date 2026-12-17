/** Company owner: every time the platform support opened his data (0403 `my_support_sessions`). Shown only when there is one. */
import { useEffect, useState } from "react";
import { LifeBuoy } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

interface S { reason: string; started_at: string; ends_at: string; open: boolean }
const T = (iso: string) => new Date(iso).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" });

export function SupportSessionsList() {
  const [rows, setRows] = useState<S[]>([]);
  useEffect(() => {
    try {
      const q = (supabase as any).rpc?.("my_support_sessions");
      q?.then?.((r: any) => { if (r && !r.error && Array.isArray(r.data)) setRows(r.data); }, () => {});
    } catch { /* optional */ }
  }, []);
  if (!rows.length) return null;
  return (
    <div className="rounded-lg border p-3 space-y-2" data-testid="support-sessions">
      <div className="font-bold flex items-center gap-2"><LifeBuoy className="w-4 h-4 text-primary" /> مرات دخول الدعم الفني على بياناتك</div>
      <ul className="divide-y text-sm">
        {rows.map((r, i) => (
          <li key={i} className="py-1.5 flex justify-between gap-2">
            <span>{r.reason}{r.open && <span className="text-warning mr-2">(مفتوح الآن)</span>}</span>
            <span className="text-xs text-muted-foreground whitespace-nowrap">{T(r.started_at)} ← {T(r.ends_at)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

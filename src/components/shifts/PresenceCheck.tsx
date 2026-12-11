import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, HelpCircle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { minutesToPresenceClose, pickQuestion, presence, presenceStage, type PresenceQuestion, type ShiftSettings } from "@/lib/shiftWatch";

/**
 * «هل أنت موجود؟» (migration 0369, owner 2026-12-11): while the signed-in cashier has an open shift and the branch has it
 * switched on, a short question every N minutes. No answer → a second message with a bell; still none → the server closes
 * the shift «بدون عدّ» and this screen signs him out. A closed device answers nothing, so the server closes it the same way.
 * It waits while he is typing (a sale in progress) — at most until the bell.
 */
let audio: AudioContext | null = null;
function unlockAudio() {
  try { audio = audio ?? new (window.AudioContext || (window as any).webkitAudioContext)(); if (audio.state === "suspended") audio.resume(); } catch { /* no sound */ }
}
function ring() {
  try {
    unlockAudio();
    if (!audio) return;
    const t0 = audio.currentTime;
    for (let k = 0; k < 3; k++) {
      const o = audio.createOscillator(); const g = audio.createGain();
      o.type = "sine"; o.frequency.value = k % 2 ? 660 : 880;
      g.gain.setValueAtTime(0.0001, t0 + k * 0.45); g.gain.exponentialRampToValueAtTime(0.35, t0 + k * 0.45 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + k * 0.45 + 0.4);
      o.connect(g).connect(audio.destination); o.start(t0 + k * 0.45); o.stop(t0 + k * 0.45 + 0.42);
    }
  } catch { /* no sound */ }
}

export function PresenceCheck() {
  const { user, signOut } = useAuth();
  const [shift, setShift] = useState<{ id: string } | null>(null);
  const [settings, setSettings] = useState<ShiftSettings | null>(null);
  const [lastSeen, setLastSeen] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [q, setQ] = useState<PresenceQuestion | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const lastKey = useRef(0);
  const rung = useRef(0);

  // the sound needs one click on the page first (browser rule): the first click / key unlocks it
  useEffect(() => {
    const on = () => unlockAudio();
    window.addEventListener("pointerdown", on, { once: true });
    const key = () => { lastKey.current = Date.now(); };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", on); window.removeEventListener("keydown", key); };
  }, []);

  const sync = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase.from("cashier_shifts").select("id").eq("cashier_id", user.id).eq("status", "open").limit(1);
    const row = (data ?? [])[0] as any;
    if (!row) {
      if (shift) {
        // my shift was open and now it is not: closed for no answer / a closed device → sign out
        const st = await presence(shift.id, false).catch(() => null);
        setShift(null); setQ(null);
        if (st?.reason === "presence") {
          toast.error("أُغلقت ورديتك لأنك لم ترد على سؤال «هل أنت موجود؟» — سيتم تسجيل خروجك.", { duration: 10000 });
          await signOut();
        }
      }
      return;
    }
    const st = await presence(row.id, false).catch(() => null);
    if (!st) return;
    setShift({ id: row.id });
    setSettings(st.settings);
    setLastSeen(new Date(st.last_seen_at).getTime());
  }, [user?.id, shift?.id]);

  useEffect(() => {
    if (!user) return;
    sync();
    const a = setInterval(sync, 60_000);
    const b = setInterval(() => setNow(Date.now()), 15_000);
    return () => { clearInterval(a); clearInterval(b); };
  }, [user?.id, sync]);

  const stage = shift && settings ? presenceStage(lastSeen, now, settings) : "off";
  const typing = Date.now() - lastKey.current < 20_000;
  const show = (stage === "ask" && !typing) || stage === "warn" || stage === "closing";

  useEffect(() => { if (show && !q) { setQ(pickQuestion()); setPicked(null); } if (!show) setQ(null); }, [show]);
  useEffect(() => {
    if ((stage === "warn" || stage === "closing") && Date.now() - rung.current > 25_000) { rung.current = Date.now(); ring(); }
  }, [stage, now]);

  if (!show || !q || !shift || !settings) return null;
  const warn = stage !== "ask";
  const left = minutesToPresenceClose(lastSeen, now, settings);

  const answer = async (i: number) => {
    setPicked(i);
    try {
      const st = await presence(shift.id, true);
      if (st.status !== "open") { toast.error("أُغلقت الوردية بالفعل"); return sync(); }
      setLastSeen(new Date(st.last_seen_at).getTime());
      if (i === q.answer) toast.success("إجابة صحيحة — شكرًا، تابع عملك");
      else toast.info(`الإجابة الصحيحة: ${q.options[q.answer]}${q.why ? ` — ${q.why}` : ""}`, { duration: 8000 });
      setQ(null);
    } catch (e: any) { toast.error(e?.message ?? "تعذّر تسجيل الرد"); setPicked(null); }
  };

  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent dir="rtl" className={cn("max-w-md p-0 gap-0 overflow-hidden text-right [&>button]:hidden", warn && "border-destructive shadow-[0_0_40px_-8px_hsl(var(--destructive)/0.7)]")}
        onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()} data-testid={warn ? "presence-warn" : "presence-ask"}>
        <DialogHeader className={cn("px-6 pt-6 pb-4 border-b", warn ? "bg-destructive/5" : "bg-primary/5")}>
          <div className="flex items-start gap-3">
            <div className={cn("shrink-0 rounded-full p-2.5", warn ? "bg-destructive/15 text-destructive" : "bg-primary/15 text-primary")}>
              {warn ? <BellRing className="h-5 w-5 animate-[shift-shake_.9s_ease-in-out_infinite]" /> : <HelpCircle className="h-5 w-5" />}
            </div>
            <div className="min-w-0 text-right">
              <DialogTitle className={cn("text-lg", warn && "text-destructive")}>{warn ? "هل أنت موجود؟ — تنبيه أخير" : "هل أنت موجود؟"}</DialogTitle>
              <div className="text-xs text-muted-foreground mt-0.5">اختر إجابة لتُثبت أنك أمام الجهاز — الوردية مستمرة.</div>
            </div>
          </div>
        </DialogHeader>
        <div className="px-6 py-5 space-y-4">
        {warn && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-2.5 text-sm text-destructive" data-testid="presence-left">
            لم ترد على السؤال. إذا لم ترد خلال {left} دقيقة تُقفل الوردية تلقائيًا بدون عدّ ويتم تسجيل خروجك.
          </div>
        )}
        <div className="text-base font-semibold leading-relaxed" data-testid="presence-q">{q.q}</div>
        <div className="grid gap-2">
          {q.options.map((o, i) => (
            <Button key={i} type="button" variant="outline" className="h-11 justify-start text-right" disabled={picked !== null}
              onClick={() => answer(i)} data-testid={`presence-opt-${i}`}>{o}</Button>
          ))}
        </div>
        <div className="text-[11px] text-muted-foreground">أي إجابة تُثبت أنك موجود — والإجابة الصحيحة تظهر لك بعدها.</div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

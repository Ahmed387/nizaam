/**
 * A thin bar for the company owner / admin when the subscription is ending, in its grace days or over (0239).
 * The text comes from `planBanner` (src/lib/planFeatures.ts). Hidden for everybody else and for the platform owner.
 * 0334 (owner 2026-12-05 «رسالة تظهرله اول ما يفتح السيستم»): from 5 days before the end, a message also opens once per
 * session when the owner / admin opens the app (`renewalMessage`, src/lib/subscriptionPay.ts).
 */
import { useEffect, useState } from "react";
import { X, AlertTriangle } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { planBanner } from "@/lib/planFeatures";
import { renewalMessage } from "@/lib/subscriptionPay";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

const SEEN = "nizam.subscription.notice";

export default function SubscriptionBanner() {
  const { planState, isAdmin, isSuperAdmin } = useAuth();
  const [closed, setClosed] = useState(false);
  const [open, setOpen] = useState(false);
  const b = planBanner(planState);
  const msg = renewalMessage(planState as any);
  const key = msg ? `${SEEN}:${(planState as any)?.ends_on ?? ""}:${(planState as any)?.status ?? ""}` : "";

  useEffect(() => {
    if (!msg || !isAdmin || isSuperAdmin) return;
    let seen = false;
    try { seen = sessionStorage.getItem(key) === "1"; } catch { /* storage unavailable */ }
    if (!seen) setOpen(true);
  }, [key, isAdmin, isSuperAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  const dismiss = () => {
    try { sessionStorage.setItem(key, "1"); } catch { /* storage unavailable */ }
    setOpen(false);
  };

  if (!isAdmin || isSuperAdmin) return null;
  return (
    <>
      {msg && (
        <Dialog open={open} onOpenChange={(v) => { if (!v) dismiss(); }}>
          <DialogContent dir="rtl" data-testid="subscription-notice">
            <DialogHeader><DialogTitle className={msg.tone === "bad" ? "text-destructive" : "text-warning"}>{msg.title}</DialogTitle></DialogHeader>
            <p className="text-sm leading-7">{msg.text}</p>
            <DialogFooter><Button onClick={dismiss}>حسنًا</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {b && !(closed && b.tone === "warn") && (
        <div dir="rtl" role="status"
          className={`fixed bottom-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold shadow-lg ${b.tone === "bad" ? "bg-destructive text-destructive-foreground" : "bg-warning text-warning-foreground"}`}>
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{b.text}</span>
          {b.tone === "warn" && (
            <button type="button" aria-label="إخفاء" onClick={() => setClosed(true)} className="opacity-80 hover:opacity-100"><X className="w-4 h-4" /></button>
          )}
        </div>
      )}
    </>
  );
}

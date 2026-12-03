import { ReactNode, useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { getOpenShift } from "@/lib/shifts";
import { mustOpenShift, shiftGateFree, shiftOpenPath, rememberedOpen, rememberOpen } from "@/lib/shiftGate";

/**
 * «الوردية قبل أي حاجة»: an employee without an open shift in this branch goes to «فتح وردية» first.
 * `branchId` null (company pages) = his first branch, and any open shift of his counts.
 */
export function ShiftGate({ branchId, children }: { branchId: string | null; children: ReactNode }) {
  const { user, isOwner, isAdmin, isSuperAdmin, isViewer, branches } = useAuth();
  const loc = useLocation();
  const must = !!user && mustOpenShift({ isOwner, isAdmin, isSuperAdmin, isViewer }) && !shiftGateFree(loc.pathname);
  const mine = branchId ? [branchId] : branches.map((b) => b.id);
  const cached = !!user && mine.some((b) => rememberedOpen(user.id, b));
  const [state, setState] = useState<"checking" | "ok" | "closed">(must && !cached ? "checking" : "ok");

  useEffect(() => {
    if (!must || !user || !mine.length) { setState("ok"); return; }
    if (mine.some((b) => rememberedOpen(user.id, b))) { setState("ok"); return; }
    let live = true;
    setState("checking");
    Promise.all(mine.map((b) => getOpenShift(b).then((s) => !!s).catch(() => true)))   // a failed read never locks him out
      .then((open) => {
        if (!live) return;
        open.forEach((o, i) => o && rememberOpen(user.id, mine[i], true));
        setState(open.some(Boolean) ? "ok" : "closed");
      });
    return () => { live = false; };
  }, [must, user?.id, mine.join(","), loc.pathname]);

  if (!must || state === "ok") return <>{children}</>;
  if (state === "checking") return <div className="flex justify-center p-10"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;
  const target = branchId ?? mine[0];
  if (!target) return <>{children}</>;
  return <Navigate to={shiftOpenPath(target)} replace state={{ returnTo: loc.pathname + loc.search }} />;
}

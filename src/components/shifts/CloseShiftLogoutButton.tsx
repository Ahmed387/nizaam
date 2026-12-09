import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

/**
 * «قفل الوردية وخروج» (owner «طبق» 2026-12-09): in the top bar while THIS user has an open shift. It opens the close page
 * with `?logout=1`: the day summary first, then the drawer count, then close + sign out.
 */
export function CloseShiftLogoutButton() {
  const { user } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [branchId, setBranchId] = useState<string | null>(null);
  useEffect(() => {
    if (!user) { setBranchId(null); return; }
    let live = true;
    supabase.from("cashier_shifts").select("branch_id").eq("cashier_id", user.id).eq("status", "open").order("opened_at", { ascending: false }).limit(1)
      .then(({ data }) => { if (live) setBranchId(((data ?? []) as any[])[0]?.branch_id ?? null); });
    return () => { live = false; };
  }, [user?.id, loc.pathname]);
  if (!branchId || loc.pathname.endsWith("/shifts/close")) return null;
  return (
    <Button size="sm" variant="outline" className="gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10" data-testid="close-shift-logout"
      onClick={() => nav(`/branch/${branchId}/shifts/close?logout=1`)} title="ملخص الوردية، ثم عدّ الدرج، ثم قفل الوردية وتسجيل الخروج">
      <LogOut className="h-4 w-4" /><span className="hidden sm:inline">قفل الوردية وخروج</span>
    </Button>
  );
}

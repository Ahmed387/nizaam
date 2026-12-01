// «إخفاء الحساب» (migration 0226, owner 2026-11-15): the owner hides a customer / supplier with all his documents from everybody
// else (employees, managers, partners). The totals keep him. Shown to the company owner only — the server refuses anybody else.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { rpcErrorText } from "@/lib/rpcError";

/**
 * The owner's hidden accounts, read ONCE for a whole list (`hidden_contacts_list`) so a list's rows don't ask the server
 * one by one (owner PDF 2026-11-28). `null` until read / for anybody but the owner.
 */
export function useHiddenContactIds(reloadKey: unknown = 0): Set<string> | null {
  const { isOwner } = useAuth();
  const [ids, setIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!isOwner) { setIds(null); return; }
    let off = false;
    supabase.rpc("hidden_contacts_list" as any).then(({ data, error }) => {
      if (!off) setIds(error ? null : new Set(((data as any[]) ?? []).map((r) => String(r.contact_id))));
    });
    return () => { off = true; };
  }, [isOwner, reloadKey]);
  return ids;
}

export function HideContactButton({ contactId, contactName, internalBranch, onChanged, hidden: known }: {
  contactId: string; contactName: string; internalBranch?: boolean; onChanged?: () => void;
  /** already known (a list read `useHiddenContactIds` once): no request of its own */
  hidden?: boolean | null;
}) {
  const { isOwner } = useAuth();
  const [hidden, setHidden] = useState<boolean | null>(known ?? null);
  useEffect(() => { if (known !== undefined && known !== null) setHidden(known); }, [known]);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isOwner || known !== undefined) return;
    supabase.rpc("contact_is_hidden" as any, { p_contact: contactId }).then(({ data, error }) => setHidden(error ? null : !!data));
  }, [isOwner, contactId, known]);

  if (!isOwner || hidden === null || internalBranch) return null;

  const save = async () => {
    setBusy(true);
    const { data, error } = await supabase.rpc("set_contact_hidden" as any, { p_contact: contactId, p_hidden: !hidden, p_reason: reason || null });
    setBusy(false);
    if (error) { toast.error(rpcErrorText(error)); return; }
    setHidden(!hidden);
    setOpen(false);
    setReason("");
    toast.success(!hidden ? `«${contactName}» تم إخفاؤه — ولن يظهر لأي شخص غيرك` : `«${contactName}» عاد يظهر للكل`);
    onChanged?.();
    void data;
  };

  return (
    <>
      {hidden && <Badge variant="secondary" className="self-center gap-1"><EyeOff className="w-3 h-3" />مخفي عن الكل غيرك</Badge>}
      <Button variant="outline" onClick={() => setOpen(true)}>
        {hidden ? <><Eye className="w-4 h-4 ml-1" />إظهار</> : <><EyeOff className="w-4 h-4 ml-1" />إخفاء</>}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir="rtl">
          <DialogHeader><DialogTitle>{hidden ? `إظهار «${contactName}»` : `إخفاء «${contactName}»`}</DialogTitle></DialogHeader>
          {hidden ? (
            <div className="text-sm leading-7">
              الحساب وكل فواتيره وسنداته سيعودون يظهروا لكل ما له صلاحية كما في السابق.
            </div>
          ) : (
            <div className="text-sm leading-7 space-y-2">
              <p>هذا الحساب وكل فواتيره ومردوداته وسنداته وحركاته في الخزينة <b>سيختفون عن أي حد غيرك</b> — الموظفين والمديرين والشركاء — من القوائم والبحث والتقارير والملفات.</p>
              <p className="text-muted-foreground">أمواله ستبقى محسوبة في رصيد الخزينة والأرباح والمخزن وإجمالي الأرصدة كما هي، فممكن حد يلاحظ إن الإجمالي أكبر من الحركات التي قدامه.</p>
              <p className="text-muted-foreground">أنت فقط من يمكنك أن تعمل له فاتورة أو سند بعد ذلك. وتقدر ترجّعه في أي وقت من «الحسابات المخفية».</p>
              <Textarea value={reason} onChange={e => setReason(e.target.value)} placeholder="السبب (اختياري — يظهر لك فقط)" />
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="ghost" asChild><Link to="/admin/hidden-contacts">الحسابات المخفية</Link></Button>
            <Button onClick={save} disabled={busy}>{busy && <Loader2 className="w-4 h-4 ml-2 animate-spin" />}{hidden ? "إظهار" : "إخفاء"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

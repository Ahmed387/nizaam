/**
 * «وضع الدعم» (owner 2026-12-17, migration 0403): the platform owner does NOT read a company's documents, money, stock
 * or employees (RESTRICTIVE `super_support_gate`). To help a company he opens ONE hour with a reason the company sees
 * (notification + Telegram), and can close it early. Every session is listed here and on the company owner's settings.
 */
import { useCallback, useEffect, useState } from "react";
import { LifeBuoy, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/forms/Field";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";

interface Session { id: number; reason: string; started_at: string; ends_at: string; open: boolean }
const T = (iso: string) => new Date(iso).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" });

export function TenantSupportCard({ tenantId, onChange }: { tenantId: string; onChange?: () => void }) {
  const [rows, setRows] = useState<Session[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await (supabase.rpc as any)("super_support_sessions", { p_tenant: tenantId });
    if (!error) setRows((data ?? []) as Session[]);
  }, [tenantId]);
  useEffect(() => { load(); }, [load]);

  const open = rows.find((r) => r.open);

  const start = async () => {
    if (reason.trim().length < 3) return toast.error("اكتب سبب الدخول — ستراه الشركة");
    setBusy(true);
    const { error } = await (supabase.rpc as any)("super_support_start", { p_tenant: tenantId, p_reason: reason.trim() });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("فُتح وضع الدعم لمدة ساعة وتم إبلاغ صاحب الشركة");
    setReason(""); await load(); onChange?.();
  };
  const end = async () => {
    setBusy(true);
    const { error } = await (supabase.rpc as any)("super_support_end", { p_tenant: tenantId });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("أُغلق وضع الدعم");
    await load(); onChange?.();
  };

  return (
    <section className="card-elevated p-5 mb-5" data-testid="support-card">
      <h2 className="text-lg font-extrabold flex items-center gap-2 mb-1"><LifeBuoy className="w-5 h-5 text-primary" /> وضع الدعم</h2>
      <p className="text-sm text-muted-foreground mb-3">
        لا تظهر لك فواتير الشركة ولا أموالها ولا مخزونها. لمساعدتهم في مشكلة افتح وضع الدعم لمدة ساعة، وسيصل لصاحب الشركة إشعار بالسبب.
      </p>
      {open ? (
        <div className="flex flex-wrap items-center gap-3">
          <Badge className="bg-warning/20 text-warning border-warning/40">مفتوح حتى {T(open.ends_at)}</Badge>
          <span className="text-sm">السبب: {open.reason}</span>
          <Button variant="outline" onClick={end} disabled={busy} className="mr-auto">{busy && <Loader2 className="w-4 h-4 ml-1 animate-spin" />} إغلاق وضع الدعم</Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="سبب الدخول (ستراه الشركة)" className="flex-1 min-w-[240px]">
            <Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="مثال: مراجعة فاتورة طلبها صاحب الشركة" />
          </Field>
          <Button onClick={start} disabled={busy}>{busy && <Loader2 className="w-4 h-4 ml-1 animate-spin" />} فتح وضع الدعم لمدة ساعة</Button>
        </div>
      )}
      {rows.length > 0 && (
        <ul className="mt-4 divide-y text-sm">
          {rows.slice(0, 5).map((r) => (
            <li key={r.id} className="py-1.5 flex justify-between gap-2">
              <span className="truncate">{r.reason}</span>
              <span className="text-xs text-muted-foreground whitespace-nowrap">{T(r.started_at)} ← {T(r.ends_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

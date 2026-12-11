import { RecordMoment } from "@/components/RecordMoment";
import { useEffect, useState } from "react";
import { PermGate } from "@/components/ProtectedRoute";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AmountField, FormShell, ShellField } from "@/components/forms/FormShell";
import { rpcErrorText } from "@/lib/rpcError";
import { askKeyOf, requestProblem, type BranchRequestKind } from "@/lib/branchRequests";
import { ArrowDownToLine, PackagePlus, Search, Trash2, Wallet } from "lucide-react";

type Line = { product_id: string; name: string; sku: string | null; have: number; quantity: string };

/**
 * «طلب من فرع» (0321): the asking branch picks the other branch, then items (with what that branch has) or an amount, and
 * a reason. Nothing moves — the other branch answers from its «صندوق الوارد».
 */
export function BranchRequestDialog({ open, onOpenChange, kind, toBranchId, onDone }: {
  open: boolean; onOpenChange: (v: boolean) => void; kind: BranchRequestKind; toBranchId: string; onDone?: () => void;
}) {
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [from, setFrom] = useState("");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: string; name: string; sku: string | null; quantity: number }[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFrom(""); setQ(""); setHits([]); setLines([]); setAmount(""); setReason("");
    supabase.from("branches").select("id, name").eq("is_active", true).eq("is_system", false).neq("id", toBranchId).order("name")
      .then(({ data }) => setBranches((data ?? []) as any));
  }, [open, toBranchId]);

  // what the other branch has (answer 2: he sees its quantities), searched on the server
  useEffect(() => {
    if (!open || kind !== "goods" || !from) { setHits([]); return; }
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc("branch_request_source_products" as any, { p_to: toBranchId, p_from: from, p_search: q || null } as any);
      if (error) { toast.error(rpcErrorText(error)); return; }
      setHits(((data ?? []) as any[]).map((r) => ({ ...r, quantity: Number(r.quantity) })));
    }, 300);
    return () => clearTimeout(t);
  }, [open, kind, from, q, toBranchId]);

  const add = (h: (typeof hits)[number]) => {
    if (lines.some((l) => l.product_id === h.id)) return toast.info("الصنف موجود في الطلب — عدّل الكمية");
    setLines([...lines, { product_id: h.id, name: h.name, sku: h.sku, have: h.quantity, quantity: "1" }]);
  };

  const submit = async () => {
    const problem = requestProblem({ kind, from, to: toBranchId, items: lines, amount });
    if (problem) return toast.error(problem);
    setBusy(true);
    const { data, error } = await supabase.rpc("create_branch_request" as any, {
      p_kind: kind, p_from: from, p_to: toBranchId,
      p_items: kind === "goods" ? lines.filter((l) => Number(l.quantity) > 0).map((l) => ({ product_id: l.product_id, quantity: Number(l.quantity) })) : null,
      p_amount: kind === "money" ? Number(amount) : null, p_reason: reason.trim() || null,
    } as any);
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(`تم إرسال الطلب ${(data as any)?.number ?? ""} إلى ${branches.find((b) => b.id === from)?.name ?? "الفرع"}`, {
      description: "لا يتحرك شيء حتى يرسل الفرع الآخر — ستجده في «صندوق الوارد ← الصادر».",
    });
    onOpenChange(false);
    onDone?.();
  };

  const problem = requestProblem({ kind, from, to: toBranchId, items: lines, amount });
  const fromName = branches.find((b) => b.id === from)?.name;
  const isGoods = kind === "goods";
  return (
    <FormShell open={open} onOpenChange={onOpenChange} busy={busy} testId="branch-request-dialog" wide={isGoods}
      icon={isGoods ? <PackagePlus className="h-5 w-5" /> : <Wallet className="h-5 w-5" />}
      title={isGoods ? "طلب بضاعة من فرع آخر" : "طلب أموال من فرع آخر"}
      description="الطلب لا يحرّك بضاعة ولا أموالًا — الفرع الآخر يرسل ما يريده أو يرفض مع السبب."
      chips={[
        ...(fromName ? [{ label: "من فرع", value: fromName }] : []),
        ...(isGoods && lines.length ? [{ label: "الأصناف", value: lines.length }] : []),
      ]}
      primaryLabel="إرسال الطلب" onPrimary={submit} primaryTestId="br-submit" backLabel="إلغاء"
      problem={problem} showProblem={!!from || amount !== "" || lines.length > 0}
      review={{ rows: [{ label: "من فرع", value: branches.find((b) => b.id === from)?.name ?? "" },
        ...(kind === "goods" ? lines.map((l) => ({ label: `${l.name}${l.sku ? ` (${l.sku})` : ""}`, value: `${l.quantity} قطعة — عندهم ${l.have}` })) : []),
        { label: "السبب", value: reason.trim() }], amount: kind === "money" ? Number(amount) || 0 : undefined }}>
      <ShellField label="تطلب من فرع" htmlFor="br-from" required hint="الفرع الذي سيرسل لك">
        <select id="br-from" value={from} onChange={(e) => { setFrom(e.target.value); setLines([]); }} data-testid="br-from"
          className="h-11 w-full rounded-md border border-border bg-background px-3 text-sm">
          <option value="">— اختر —</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </ShellField>

      {isGoods ? (
        <>
          <ShellField label="الأصناف" required hint="يظهر بجانب كل صنف المتاح لدى الفرع الآخر">
            <div className="relative">
              <Search className="absolute right-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} disabled={!from} className="h-11 pr-9" data-testid="br-search"
                placeholder={from ? "ابحث باسم الصنف أو الكود" : "اختر الفرع أولًا"} />
            </div>
            {from && hits.length > 0 && (
              <div className="mt-1 max-h-48 overflow-y-auto rounded-md border" data-testid="br-hits">
                {hits.map((h) => (
                  <button key={h.id} type="button" onClick={() => add(h)} data-testid={`br-hit-${h.id}`}
                    className="flex w-full items-center justify-between gap-2 border-b px-3 py-2 text-right text-sm last:border-b-0 hover:bg-muted">
                    <span className="truncate">{h.name}{h.sku ? <span className="mr-2 text-xs text-muted-foreground">{h.sku}</span> : null}</span>
                    <span className={`shrink-0 text-xs ${h.quantity > 0 ? "text-success" : "text-muted-foreground"}`}>المتاح {h.quantity}</span>
                  </button>
                ))}
              </div>
            )}
          </ShellField>
          {lines.length > 0 && (
            <div className="space-y-2" data-testid="br-lines">
              {lines.map((l, i) => (
                <div key={l.product_id} className="flex items-center gap-2 rounded-lg border p-2 text-sm">
                  <div className="min-w-0 flex-1"><div className="truncate font-medium">{l.name}</div>
                    <div className="text-xs text-muted-foreground">المتاح لديهم {l.have}</div></div>
                  <Input type="number" min={1} value={l.quantity} className="w-24" data-testid="br-qty"
                    onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
                  <Button type="button" size="icon" variant="ghost" className="text-destructive" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <AmountField id="br-amount" label="المبلغ المطلوب" required value={amount} onChange={setAmount} testId="br-amount" hint="المبلغ الذي تحتاجه من الفرع الآخر" />
      )}

      <ShellField label="السبب" htmlFor="br-reason" hint="يظهر للفرع الآخر مع الطلب">
        <Textarea id="br-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full" placeholder="مثال: زبون حاجز / مصاريف" data-testid="br-reason" />
      </ShellField>
      <RecordMoment label="تاريخ ووقت الطلب" />
    </FormShell>
  );
}

/** the «طلب … من فرع» button of a branch page, shown to whoever has the ask switch there */
export function BranchRequestButton({ kind, branchId, variant = "outline" }: { kind: BranchRequestKind; branchId?: string | null; variant?: "outline" | "default" }) {
  const [open, setOpen] = useState(false);
  if (!branchId) return null;
  return (
    <>
      <PermGate perm={askKeyOf(kind)} branch={branchId}><Button variant={variant} className="gap-2" onClick={() => setOpen(true)} data-testid={`br-open-${kind}`}>
        <ArrowDownToLine className="h-4 w-4" /> {kind === "goods" ? "طلب بضاعة من فرع" : "طلب أموال من فرع"}
      </Button></PermGate>
      <BranchRequestDialog open={open} onOpenChange={setOpen} kind={kind} toBranchId={branchId} />
    </>
  );
}

import { usePdfParam } from "@/hooks/usePdfParam";
import { packOf, packText } from "@/components/PackUnits";
import { PermGate } from "@/components/ProtectedRoute";
import { canEditDoc } from "@/lib/docEditAccess";
import { fetchContactBalance } from "@/lib/contactBalances";
import { PermTable } from "@/components/PermTable";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { contactFixPath, waReady } from "@/lib/whatsappFix";
import { toast } from "sonner";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { formatEGP, formatDateTime } from "@/lib/format";
import { fetchDocumentStatus, type DocumentStatus } from "@/lib/ledger";
import { useAccountNet } from "@/components/contact/CurrentBalance";
import { netBefore } from "@/lib/netBalance";
import { Printer, X, FileDown, Pencil, Wallet, CheckCircle2, Clock, CircleDashed, Receipt } from "lucide-react";
import { EditInvoiceDialog } from "@/components/EditInvoiceDialog";
import { RestoreCancelledButton } from "@/components/docEdit/RestoreCancelledButton";
import { MultiMethodPaymentDialog } from "@/components/MultiMethodPaymentDialog";
import { CancelInvoiceDialog } from "@/components/CancelInvoiceDialog";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { ThermalReceiptPrint, printThermalInvoice, useInvoiceLayout } from "@/components/ThermalReceiptPrint";
import { InvoicePaperA4, printA4 } from "@/components/invoice/InvoicePrintA4";
import { exportElementToPdf } from "@/lib/inventoryPdf";
import { BUILTIN_LABELS, loadTransferFees, type TransferFee } from "@/lib/paymentMethods";
import { useEtaQr } from "@/hooks/useEtaQr";
import { RecordAttachments } from "@/components/RecordAttachments";
import { computePayState } from "@/components/PaymentStatusBadge";
import { variantParts } from "@/lib/productVariant";
import { DocumentMoneyMovements } from "@/components/payments/DocumentMoneyMovements";
import { saleMessage } from "@/lib/whatsappShare";
import { WhatsAppSendButton } from "@/components/WhatsAppSendButton";
import { MessageCircle } from "lucide-react";

export default function InvoiceView() {
  const { id, invoiceId } = useParams<{ id: string; invoiceId: string }>();
  const etaQr = useEtaQr("invoices", invoiceId);
  const { layout, company: layoutCompany } = useInvoiceLayout();
  const [fees, setFees] = useState<TransferFee[]>([]);
  useEffect(() => { loadTransferFees().then(setFees, () => setFees([])); }, []);
  // printed names of the vessels — the company's own label first, never the emoji labels of the pickers
  const methodName = (m: string) => (({ cash: "نقدي", instapay: "انستاباي", bank: "تحويل بنكي", bank_transfer: "تحويل بنكي", visa: "فيزا", vodafone_cash: "فودافون كاش" } as Record<string, string>)[m])
    ?? fees.find((f) => f.payment_method === m)?.label
    ?? String((BUILTIN_LABELS as Record<string, string>)[m] ?? m ?? "").replace(/^[^\p{L}]+/u, "");
  const nav = useNavigate();
  const { hasRole, isAdmin, tenant, tenantId, canInBranch } = useAuth();
  const [inv, setInv] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [ledger, setLedger] = useState<DocumentStatus | null>(null);
  const [installments, setInstallments] = useState<any[]>([]);
  const [plan, setPlan] = useState<any>(null);
  const [branch, setBranch] = useState<any>(null);
  const [cashierName, setCashierName] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [error, setError] = useState<string | null>(null);

  // owner PDF 2.3: the account's ONE current balance (both sides netted, this branch / every branch for an admin);
  // «الرصيد السابق» = now − what this document and the money paid on it did to the account (a reprint shows today's balance)
  const accountNet = useAccountNet(inv?.contact_id, inv?.branch_id, `${reloadKey}:${inv?.total}`);

  useEffect(() => {
    (async () => {
      try {
        const { data: i, error: e1 } = await supabase
          .from("invoices")
          .select("*, contacts:contact_id(name, phone, address)")
          .eq("id", invoiceId)
          .maybeSingle();
        if (e1) throw e1;
        if (!i) {
          setError("الفاتورة غير موجودة");
          return;
        }
        // customer side of the unified ledger (no netting with a supplier side)
        if ((i as any).contact_id) {
          
          const bal = await fetchContactBalance((i as any).contact_id);
          if ((i as any).contacts) (i as any).contacts.balance = bal;
        }
        setInv(i);
        if (i.cashier_id) {
          const { data: cashier } = await supabase
            .from("profiles")
            .select("name")
            .eq("id", i.cashier_id)
            .maybeSingle();
          setCashierName(cashier?.name ?? null);
        }
        const { data: its } = await supabase.from("invoice_items").select("*").eq("invoice_id", invoiceId);
        // reference code + pack of each product (0192): shown under the name on screen and on the printed invoice
        const pids = Array.from(new Set((its ?? []).map((x: any) => x.product_id).filter(Boolean)));
        const { data: prods } = pids.length ? await (supabase.from("products") as any).select("id, sku, pack_size, pack_name").in("id", pids) : { data: [] };
        const pm = Object.fromEntries(((prods ?? []) as any[]).map((p) => [p.id, p]));
        setItems((its ?? []).map((x: any) => ({ ...x, _sku: pm[x.product_id]?.sku ?? null, _pack: packText(Number(x.quantity), packOf(pm[x.product_id]).size, packOf(pm[x.product_id]).name) })));
        const { data: pays } = await supabase.from("invoice_payments").select("*").eq("invoice_id", invoiceId).order("created_at");
        // voided payments, their reversal rows and old netting rows are not payments of this invoice
        setPayments((pays ?? []).filter((p: any) => !p.voided_at && !p.reverses_payment_id && p.payment_method !== "settlement"));
        setLedger((await fetchDocumentStatus("invoice", [invoiceId!]).catch(() => new Map())).get(invoiceId!) ?? null);
        const { data: pp } = await supabase.from("payment_plans").select("*").eq("reference_type", "invoice").eq("reference_id", invoiceId).maybeSingle();
        setPlan(pp ?? null);
        if (pp?.id) {
          const { data: ins } = await supabase.from("payment_installments").select("*").eq("payment_plan_id", pp.id).order("installment_number");
          setInstallments(ins ?? []);
        }
        const { data: b } = await supabase.from("branches").select("*").eq("id", id).maybeSingle();
        setBranch(b);
      } catch (err: any) {
        console.error("Invoice load error:", err);
        setError(err.message ?? "تعذر تحميل الفاتورة");
      }
    })();
  }, [invoiceId, id]);

  // Realtime: refresh invoice/installments/contacts if anything changes
  useRealtimeRefresh(["invoices", "invoice_payments", "payment_plans", "payment_installments", "payment_transactions", "contacts"], () => setReloadKey((k) => k + 1));
  useEffect(() => {
    if (!invoiceId) return;
    if (reloadKey === 0) return;
    (async () => {
      const { data: i } = await supabase.from("invoices").select("*, contacts:contact_id(name, phone, address)").eq("id", invoiceId).maybeSingle();
      if (i) {
        // TODO Phase 2.2B: Remove after contacts.balance column is dropped
        if ((i as any).contact_id) {
          
          const bal = await fetchContactBalance((i as any).contact_id);
          if ((i as any).contacts) (i as any).contacts.balance = bal;
        }
        setInv(i);
      }
      const { data: pays } = await supabase.from("invoice_payments").select("*").eq("invoice_id", invoiceId).order("created_at");
      setPayments((pays ?? []).filter((p: any) => !p.voided_at && !p.reverses_payment_id && p.payment_method !== "settlement"));
      setLedger((await fetchDocumentStatus("invoice", [invoiceId!]).catch(() => new Map())).get(invoiceId!) ?? null);
      const { data: pp } = await supabase.from("payment_plans").select("*").eq("reference_type", "invoice").eq("reference_id", invoiceId).maybeSingle();
      setPlan(pp ?? null);
      if (pp?.id) {
        const { data: ins } = await supabase.from("payment_installments").select("*").eq("payment_plan_id", pp.id).order("installment_number");
        setInstallments(ins ?? []);
      }
    })();
  }, [reloadKey, invoiceId]);

  // «حفظ وطباعة» from the sale screen (Ctrl+P / F10, owner 2026-11-16): /sales/:id?print=1 prints the 80mm receipt
  // once the invoice and its lines are on screen, then drops the flag so a reload does not print again.
  const [params, setParams] = useSearchParams();
  const printedRef = useRef(false);
  useEffect(() => {
    if (params.get("print") !== "1" || printedRef.current || !inv || !items.length) return;
    printedRef.current = true;
    const t = setTimeout(() => {
      printThermalInvoice();
      const next = new URLSearchParams(params); next.delete("print"); setParams(next, { replace: true });
    }, 700);
    return () => clearTimeout(t);
  }, [params, inv, items.length, setParams]);
  // «PDF» from the sale screen (owner design 2026-12-04): /sales/:id?pdf=1 downloads the A4 invoice
  usePdfParam(!!inv && items.length > 0, `فاتورة ${inv?.invoice_number ?? ""}.pdf`, "invoice-a4");
  // came back from the customer's page with a mobile saved (owner 2026-11-19): point at the WhatsApp button
  const loc = useLocation();
  const [waHi, setWaHi] = useState(false);
  useEffect(() => {
    if (!waReady(params.toString())) return;
    setWaHi(true);
    toast.success("رقم العميل تم تسجيله — اضغط «أرسل للعميل واتساب»");
    const next = new URLSearchParams(params); next.delete("wa"); setParams(next, { replace: true });
    const t = window.setTimeout(() => setWaHi(false), 8000);
    return () => window.clearTimeout(t);
  }, [params, setParams]);

  if (error) return <BranchLayout><div className="p-8 text-center text-destructive">⚠️ {error}</div></BranchLayout>;
  if (!inv) return <BranchLayout><div className="p-8 text-center">جاري التحميل...</div></BranchLayout>;
  const invPaidOn = ledger && ledger.state !== "before_ledger" && ledger.state !== "cancelled" ? ledger.paid : payments.reduce((t, p) => t + Number(p.amount ?? 0), 0);
  const invEffect = inv.status === "active" ? Number(inv.total ?? 0) - invPaidOn : 0;
  const liveBal = accountNet ? { curr: accountNet.net, prev: netBefore(accountNet.net, "sale", invEffect) } : null;

  // 0257: «تعديل فواتير البيع» — owner-granted; every edit waits for the owner's approval
  const canEdit = canEditDoc(canInBranch, "invoice", inv.branch_id) && inv.status === "active";

  // «ابعت للعميل واتساب»: the text is built here, WhatsApp opens on this device on the customer's chat
  const whatsappText = () => {
    const ownPaid = payments.reduce((s, p) => s + Number(p.amount ?? 0), 0);
    const useLedger = !!ledger && ledger.state !== "before_ledger" && ledger.state !== "cancelled";
    const total = Number(inv.total ?? 0);
    const paid = useLedger ? ledger!.paid : Math.max(ownPaid, plan ? Number(plan.paid_amount ?? 0) : 0);
    const remaining = useLedger ? Math.max(ledger!.remaining, 0) : Math.max(total - paid, 0);
    const d = new Date(inv.invoice_date ?? inv.created_at);
    return saleMessage({
      customer: inv.contacts?.name ?? null, number: inv.invoice_number, branch: branch?.name ?? null,
      date: d.toLocaleDateString("en-GB", { timeZone: "Africa/Cairo" }),
      items: items.map((it: any) => ({ name: String(it.product_name ?? ""), quantity: Number(it.quantity ?? 0), total: Number(it.total ?? 0) })),
      total, paid, remaining,
    });
  };

  const downloadPdf = async () => {
    const el = document.getElementById("invoice-a4");
    if (!el) return;
    try { await exportElementToPdf(el, { filename: `فاتورة ${inv.invoice_number}.pdf`, sessionId: "" }); }
    catch (e: any) { toast.error(e?.message ?? "تعذر إنشاء ملف PDF"); }
  };

  return (
    <BranchLayout>
      <PageHeader title={`فاتورة ${inv.invoice_number}`}
        actions={
          <div className="flex gap-2 no-print flex-wrap items-center">
            {canEdit && <Button variant="outline" onClick={() => nav(`/branch/${id}/sales/${invoiceId}/edit`)} className="border-primary text-primary hover:bg-primary/10"><Pencil className="w-4 h-4 ml-1" /> التعديل على الفاتورة</Button>}
            <Button className="btn-gradient" onClick={() => printA4()} data-testid="print-a4"><Printer className="w-4 h-4 ml-1" /> طباعة A4</Button>
            <Button variant="outline" onClick={printThermalInvoice} data-testid="print-receipt"><Receipt className="w-4 h-4 ml-1" /> طباعة إيصال 80 مم</Button>
            {inv.status === "active" && (
              <WhatsAppSendButton phone={inv.contacts?.phone} contactId={inv.contact_id} canSavePhone={canInBranch("customers.update", inv.branch_id)} buildText={whatsappText}
                highlight={waHi} pdf={{ tenantId, kind: "sale", docId: inv.id, element: () => document.getElementById("invoice-print-area") }}
                fixPath={inv.contact_id && canInBranch("customers.update", inv.branch_id) ? contactFixPath({ branchId: id, contactId: inv.contact_id, back: loc.pathname }) : null} />
            )}
            {inv.status === "active" && (
              <PermGate perm="sales.delete" branch={inv.branch_id}><Button
                variant="outline"
                onClick={() => setCancelOpen(true)}
                className="border-warning text-warning hover:bg-warning/10"
              >
                <X className="w-4 h-4 ml-1" /> إلغاء الفاتورة
              </Button></PermGate>
            )}
            <Button variant="ghost" size="icon" onClick={downloadPdf} title="تحميل PDF" aria-label="تحميل PDF"><FileDown className="w-4 h-4" /></Button>
          </div>
        }
      />

      {(() => {
        // «شكل الفاتورة والطباعة» (owner 2026-12-05): the invoice on the screen IS the A4 paper (printed / PDF the same);
        // what only the screen needs — the paid / remaining strip, paying the rest, the cancelled banner — sits around it
        const total = Number(inv.total ?? 0);
        const ownPaid = payments.reduce((s, p) => s + Number(p.amount ?? 0), 0);
        const useLedger = !!ledger && ledger.state !== "before_ledger" && ledger.state !== "cancelled";
        const paidNow = useLedger ? ledger!.paid : Math.max(ownPaid, plan ? Number(plan.paid_amount ?? 0) : 0);
        const remaining = useLedger ? Math.max(ledger!.remaining, 0) : Math.max(total - paidNow, 0);
        const state = computePayState(total, paidNow);
        const cancelled = inv.status === "cancelled";
        const status = cancelled ? { text: "ملغاة", tone: "bad" as const }
          : state === "paid" ? { text: "مدفوعة بالكامل", tone: "ok" as const }
          : state === "partial" ? { text: "دفع جزئي", tone: "warn" as const } : { text: "آجل", tone: "muted" as const };
        const StateIcon = state === "paid" ? CheckCircle2 : state === "partial" ? Clock : CircleDashed;
        const stripTone = state === "paid" ? "bg-success/10 border-success/40 text-success"
          : state === "partial" ? "bg-warning/10 border-warning/40 text-warning" : "bg-muted border-border text-muted-foreground";
        return (
          <>
            {!cancelled && total > 0 && (
              <div className={`no-print max-w-[210mm] mx-auto mb-3 rounded-xl border ${stripTone} px-4 py-2.5 flex flex-wrap items-center justify-center gap-x-6 gap-y-2`} data-testid="invoice-pay-strip">
                <div className="flex items-center gap-2"><StateIcon className="w-5 h-5" /><span className="font-extrabold">{status.text}</span></div>
                <span className="text-sm text-muted-foreground">المدفوع: <b className="text-success tabular-nums" dir="ltr">{formatEGP(paidNow)}</b></span>
                {remaining > 0.01 && <span className="text-sm text-muted-foreground">المتبقي: <b className="text-warning tabular-nums" dir="ltr">{formatEGP(remaining)}</b></span>}
                {inv.contact_id && <a href={`/branch/${id}/customers/${inv.contact_id}`} className="text-sm text-primary hover:underline">ملف العميل</a>}
                <span className="text-xs text-muted-foreground">تاريخ الإدخال: {formatDateTime(inv.created_at)}</span>
                {remaining > 0.01 && (inv.contact_id || plan?.id) && (
                  <Button size="sm" onClick={() => setPayOpen(true)} className="btn-gradient"><Wallet className="w-4 h-4 ml-1" /> سداد المتبقي</Button>
                )}
              </div>
            )}
            {cancelled && (
              <div className="no-print max-w-[210mm] mx-auto mb-3 p-3 bg-destructive/15 border border-destructive/30 rounded-lg text-destructive">
                <div className="font-bold text-center">❌ فاتورة ملغاة — السبب: {inv.cancel_reason}</div>
                <div className="mt-2 flex justify-center print:hidden">
                  <RestoreCancelledButton kind="invoice" onDone={() => window.location.reload()}
                    doc={{ id: inv.id, number: inv.invoice_number, refund_method: inv.refund_method, refund_amount: Number(inv.refund_amount ?? 0),
                           total_paid_before_cancel: Number(inv.total_paid_before_cancel ?? 0), contact_id: inv.contact_id }} />
                </div>
                {(inv.refund_amount > 0) && (
                  <div className="text-xs text-center mt-1">
                    تم رد {formatEGP(inv.refund_amount)} عن طريق {inv.refund_method === "cash" ? "النقد" : "رصيد العميل"}
                    {inv.cancelled_at ? ` — ${formatDateTime(inv.cancelled_at)}` : ""}
                  </div>
                )}
              </div>
            )}
            <div className="max-w-[210mm] mx-auto border border-border rounded-md shadow-sm mb-4 overflow-x-auto">
              <InvoicePaperA4 id="invoice-a4" layout={layout} company={{ ...layoutCompany, name: layoutCompany.name || tenant?.name }}
                title="فاتورة بيع" number={inv.invoice_number} day={inv.invoice_date} at={inv.created_at}
                branchName={branch?.name} branchPhone={branch?.phone} branchAddress={branch?.address}
                cashier={cashierName} partyName={inv.contacts?.name ?? null} partyPhone={inv.contacts?.phone ?? null}
                status={status} notes={inv.notes}
                items={items.map((it: any) => ({ name: it.product_name, variant: variantParts(it).map((x) => x.value).join(" • ") || null, code: it._sku ?? null, pack: it._pack || null, qty: Number(it.quantity),
                  unit_price: Number(it.selling_price ?? 0), discount: Number(it.line_discount ?? 0), total: Number(it.total ?? 0) }))}
                subtotal={Number(inv.subtotal ?? 0)} discount={Number(inv.discount_amount ?? 0)}
                vatAmount={Number((inv as any).vat_amount ?? 0)} vatRate={Number((inv as any).vat_rate ?? 0)}
                total={total} paid={cancelled ? null : paidNow} remaining={cancelled ? null : remaining}
                payments={payments.map((p) => ({ label: methodName(p.payment_method), amount: Number(p.amount ?? 0) }))}
                previousBalance={liveBal ? liveBal.prev : null} currentBalance={liveBal ? liveBal.curr : null}
                qr={etaQr} />
            </div>
            {installments.length > 0 && (
              <div className="no-print max-w-[210mm] mx-auto card-elevated p-4 mb-4">
                <div className="text-sm font-bold mb-2">📅 جدول الأقساط — {installments.length} قسط</div>
                <PermTable className="w-full text-xs border border-border">
                  <thead>
                    <tr className="bg-surface-2">
                      <th className="p-2">#</th><th className="p-2">تاريخ الاستحقاق</th><th className="p-2">المبلغ</th><th className="p-2">المسدد</th><th className="p-2">الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {installments.map((ins) => (
                      <tr key={ins.id} className="border-t border-border">
                        <td className="p-2 font-mono">{ins.installment_number}</td>
                        <td className="p-2">{formatDateTime(ins.due_date).split(" ")[0]}</td>
                        <td className="p-2 font-bold">{formatEGP(ins.amount)}</td>
                        <td className="p-2">{formatEGP(ins.paid_amount ?? 0)}</td>
                        <td className="p-2">{ins.status === "paid" ? "مدفوع" : ins.status === "partial" ? "جزئي" : ins.status === "cancelled" ? "ملغي" : "مستحق"}</td>
                      </tr>
                    ))}
                  </tbody>
                </PermTable>
              </div>
            )}
          </>
        );
      })()}

      <div className="card-elevated p-4 print:hidden">
        <DocumentMoneyMovements docId={inv.id} docRecordType="invoice" canEdit={inv.status !== "cancelled"} onChanged={() => window.location.reload()} />
      </div>

      <div className="card-elevated p-4 print:hidden">
        <RecordAttachments recordType="invoice" recordId={inv.id} canEdit={inv.status !== "cancelled"} />
      </div>

      {/* Thermal 80mm print layout — hidden on screen, only shown when printing */}
      <ThermalReceiptPrint
        kind="sale"
        etaQr={etaQr}
        branchName={branch?.name}
        invoiceNumber={inv.invoice_number}
        createdAt={inv.created_at}
        paymentType={inv.payment_method}
        dueDate={inv.due_date}
        cashier={cashierName}
        partyName={inv.contacts?.name ?? (inv.contact_id ? null : "عميل نقدي")}
        partyPhone={inv.contacts?.phone ?? null}
        notes={inv.notes}
        items={items.map((it: any) => ({
          name: it.product_name,
          code: it._sku ?? null,
          pack: it._pack || null,
          qty: Number(it.quantity),
          unit_price: Number(it.selling_price ?? it.price ?? 0),
          total: Number(it.total ?? 0),
        }))}
        subtotal={Number(inv.subtotal ?? 0)}
        discount={Number(inv.discount_amount ?? 0)}
        vatAmount={Number((inv as any).vat_amount ?? 0)}
        vatRate={Number((inv as any).vat_rate ?? 0)}
        total={Number(inv.total ?? 0)}
        paid={ledger && ledger.state !== "before_ledger" && ledger.state !== "cancelled" ? ledger.paid : Math.max(payments.reduce((s: number, p: any) => s + Number(p.amount ?? 0), 0), Number(plan?.paid_amount ?? 0))}
        previousBalance={liveBal ? liveBal.prev : null}
        currentBalance={liveBal ? liveBal.curr : null}
        paymentMethodLabel={payments.length ? payments.map((p) => methodName(p.payment_method)).filter((v, i, a) => a.indexOf(v) === i).join(" + ") : methodName(inv.payment_method)}
      />

      <CancelInvoiceDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        invoice={inv}
        onDone={() => setReloadKey((k) => k + 1)}
      />



      {/* Edit moved to full page: /branch/:id/sales/:invoiceId/edit */}

      {(() => {
        const paidFromInvoicePayments = payments.reduce((s, p) => s + Number(p.amount ?? 0), 0);
        const paidFromPlan = plan ? Number(plan.paid_amount ?? 0) : 0;
        const paidNow = Math.max(paidFromInvoicePayments, paidFromPlan);
        const remaining = Math.max(Number(inv.total ?? 0) - paidNow, 0);
        if (remaining <= 0.01) return null;
        if (plan?.id) {
          return (
            <MultiMethodPaymentDialog
              open={payOpen}
              onOpenChange={setPayOpen}
              mode={{ kind: "plan", planId: plan.id }}
              defaultAmount={remaining}
              direction="in"
              title="سداد المتبقي على هذه الفاتورة"
              onSuccess={() => setReloadKey((k) => k + 1)}
            />
          );
        }
        if (inv.contact_id) {
          return (
            <MultiMethodPaymentDialog
              open={payOpen}
              onOpenChange={setPayOpen}
              mode={{ kind: "contact", contactId: inv.contact_id, branchId: id! }}
              defaultAmount={remaining}
              direction="in"
              title="سداد المتبقي على هذه الفاتورة"
              onSuccess={() => setReloadKey((k) => k + 1)}
            />
          );
        }
        return null;
      })()}
    </BranchLayout>
  );
}

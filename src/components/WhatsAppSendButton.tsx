import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, MessageCircle, PhoneOff, UserPen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { waLink, waPhone } from "@/lib/whatsappShare";
import { phoneProblem } from "@/lib/whatsappFix";
import { pdfLinkFor, warmReceiptPdf, withPdfLink } from "@/lib/docPdfLink";

/**
 * «ابعت للعميل / للمورد واتساب».
 * - A saved mobile: WhatsApp opens at once on his chat with the message written (in the click itself — a window opened
 *   after an await is blocked by the browser).
 * - No usable mobile (owner 2026-11-19 «يظهر Alert بالمشكلة و ينقله بخفة ولذاذه لصفحة المورد او العميل»): an alert says
 *   what is missing; «سجّل رقمه في ملفه» moves to the account's page with the phone field open (`fixPath`, see
 *   src/lib/whatsappFix.ts) and, once a mobile is saved, back here with the button pointed out (`highlight`). Who may not
 *   edit the account is told to ask the manager and may type the number for this one message (the old way, 2026-11-18).
 * - A walk-in sale (no account): the number is typed directly.
 * - `pdf` (0278, owner «عاوز PDF من الفاتورة يتبعت في رسالة الواتساب»): the document on screen becomes an A4 PDF, the
 *   message carries its link (7 days). The WhatsApp tab is opened IN the click (a later window.open is blocked) and
 *   pointed at the chat once the link is ready; if the PDF fails the message goes without it and the cashier is told.
 */
export function WhatsAppSendButton({ phone, contactId, canSavePhone, buildText, who = "customer", fixPath, highlight, pdf }: {
  phone: string | null | undefined;
  contactId: string | null | undefined;
  /** the person may change the account's details (save_contact refuses others) */
  canSavePhone: boolean;
  buildText: () => string;
  who?: "customer" | "supplier";
  /** the account's page with the phone to fix and the way back here; null = no trip (walk-in / no right) */
  fixPath?: string | null;
  /** came back from the account's page with a mobile saved */
  highlight?: boolean;
  /** send the document as a PDF link: what to render and where to keep it */
  pdf?: { tenantId: string | null | undefined; kind: string; docId: string; element: () => HTMLElement | null; label?: string };
}) {
  const nav = useNavigate();
  const [mode, setMode] = useState<null | "problem" | "type">(null);
  const [typed, setTyped] = useState("");
  const [save, setSave] = useState(true);
  const saved = waPhone(phone);
  const typedOk = waPhone(typed);
  const party = who === "supplier" ? "المورد" : "العميل";
  const toParty = who === "supplier" ? "للمورد" : "للعميل";
  const problem = phoneProblem(phone);
  const canGoFix = !!(contactId && canSavePhone && fixPath);

  const [busy, setBusy] = useState(false);
  const wantsPdf = !!pdf;
  useEffect(() => { if (wantsPdf) warmReceiptPdf(); }, [wantsPdf]);
  const send = (to: string) => {
    const text = buildText();
    if (!pdf) { window.open(waLink(to, text), "_blank", "noopener"); return; }
    const w = window.open("", "_blank");
    try { if (w) w.document.body.innerHTML = '<p dir="rtl" style="font-family:sans-serif;padding:24px">جارٍ تجهيز ملف PDF للفاتورة… لحظات ويُفتح واتساب</p>'; } catch { /* another origin */ }
    setBusy(true);
    const el = pdf.element();
    const ready = el && pdf.tenantId
      ? pdfLinkFor(el, pdf.tenantId, pdf.kind, pdf.docId).then((url) => withPdfLink(text, url, pdf.label))
      : Promise.reject(new Error("الفاتورة غير ظاهرة على الشاشة"));
    ready.catch((e: any) => { toast.error(`${e?.message ?? "تعذّر إنشاء ملف PDF"} — سيتم إرسال الرسالة بدونه`); return text; })
      .then((final) => {
        const link = waLink(to, final);
        if (w && !w.closed) { w.opener = null; w.location.href = link; } else window.open(link, "_blank", "noopener");
      })
      .finally(() => setBusy(false));
  };

  const click = () => {
    if (saved) return send(saved);
    setMode(contactId ? "problem" : "type");
  };

  const goFix = () => {
    setMode(null);
    toast.info(`سجّل رقم موبايل ${party} واحفظ — ستعود للفاتورة تلقائياً`);
    nav(fixPath!);
  };

  const sendTyped = async () => {
    if (!typedOk) return toast.error("اكتب رقم موبايل صحيح — مثل 01001234567");
    send(typedOk);
    setMode(null);
    if (save && canSavePhone && contactId) {
      const { error } = await supabase.rpc("save_contact" as any, { p_id: contactId, p_data: { phone: typed.trim() } } as any);
      if (error) toast.error(`تم إرساله، فقط الرقم ما لم يتم حفظه في ملف ${party}: ${error.message}`);
      else toast.success(`الرقم تم حفظه في ملف ${party}`);
    }
  };

  return (
    <>
      <Button variant="outline" onClick={click} disabled={busy} data-ready={highlight ? "1" : undefined}
        title={saved ? `يفتح واتساب على محادثة ${party} والرسالة مكتوبة — اضغط «إرسال»` : `لا يوجد رقم موبايل صالح ${toParty}`}
        className={`border-success text-success hover:bg-success/10 transition-shadow ${highlight ? "ring-4 ring-success/40 animate-pulse" : ""}`}>
        {busy ? <Loader2 className="w-4 h-4 ml-1 animate-spin" /> : <MessageCircle className="w-4 h-4 ml-1" />}
        {busy ? "جارٍ تجهيز ملف PDF…" : who === "supplier" ? "أرسل للمورد واتساب" : "أرسل للعميل واتساب"}
      </Button>

      <Dialog open={mode === "problem"} onOpenChange={(o) => !o && setMode(null)}>
        <DialogContent className="max-w-sm animate-in fade-in-0 zoom-in-95 duration-200" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><PhoneOff className="w-5 h-5 text-warning" /> لا يمكن الإرسال {toParty} عبر واتساب الآن</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm" data-testid="wa-problem">
                <p>{problem?.text ?? "لا يوجد رقم موبايل مسجَّل في ملفه."}</p>
                <p>يُفتح واتساب على محادثة {party} برقم موبايله، لذلك يجب تسجيل الرقم في ملف {party} أولًا.</p>
                {canGoFix
                  ? <p className="text-foreground">اضغط «سجّل رقمه في ملفه»: ستنتقل إلى صفحة {party} وخانة الهاتف مفتوحة، وبعد الحفظ ستعود إلى هنا وترسل.</p>
                  : <p className="text-foreground">ليس من صلاحيتك تعديل ملف {party} — اطلب من المدير تسجيل رقمه، أو اكتب الرقم وأرسل هذه المرة.</p>}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" onClick={() => setMode("type")}>اكتب الرقم وأرسل هذه المرة</Button>
            {canGoFix && <Button type="button" onClick={goFix} className="gap-1.5"><UserPen className="w-4 h-4" /> سجّل رقمه في ملفه</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={mode === "type"} onOpenChange={(o) => !o && setMode(null)}>
        <DialogContent className="max-w-sm" dir="rtl">
          <DialogHeader>
            <DialogTitle>رقم موبايل {party}</DialogTitle>
            <DialogDescription>اكتب الرقم، وسيُفتح واتساب على محادثته والرسالة مكتوبة.</DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); sendTyped(); }}>
            <div>
              <FieldTitle htmlFor="wa-phone">الموبايل</FieldTitle>
              <Input id="wa-phone" inputMode="tel" dir="ltr" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)}
                placeholder="01001234567" className="mt-1.5 text-left" aria-invalid={!!typed && !typedOk} />
              {typed && !typedOk && <p className="text-xs text-destructive mt-1">هذا الرقم ليس رقم موبايل — اكتبه 11 رقمًا يبدأ بـ 010 / 011 / 012 / 015</p>}
            </div>
            {canSavePhone && contactId && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={save} onCheckedChange={(v) => setSave(!!v)} /> احفظ الرقم في ملف {party}
              </label>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMode(null)}>رجوع</Button>
              <Button type="submit" disabled={!typedOk} className="gap-1.5"><MessageCircle className="w-4 h-4" /> افتح واتساب</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

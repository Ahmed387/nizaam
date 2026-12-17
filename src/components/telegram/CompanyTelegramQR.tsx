/**
 * «QR الشركة» (migration 0402, owner 2026-12-17): one QR links the whole company — the company owner scans it, presses
 * Start; the bot links his chat, turns the daily report on and sends him «➕ ضيف البوت لمجموعة الشركة»; choosing the group
 * links it and turns «every document on the group» on. The link is one-use, 24 hours; a new one cancels the old one.
 * Used by the company owner (settings) and by the platform owner (company page). The page notices each step by itself.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Circle, Copy, ExternalLink, Loader2, MessageCircle, QrCode, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";
import { companyLinkWhatsappHref, companyTgRows, linkExpiryText, linkWaitingFor, type CompanyLink, type CompanyTgState } from "@/lib/companyTelegramLink";

export function CompanyTelegramQR({ tenantId, state, botReady, ownerPhone, canLink, refresh }: {
  /** set = the platform owner makes the link of this company; unset = the company owner, his own company */
  tenantId?: string;
  state: CompanyTgState;
  botReady: boolean;
  ownerPhone?: string | null;
  canLink: boolean;
  /** reads the state again (the parent keeps it) */
  refresh: () => Promise<CompanyTgState | null>;
}) {
  const [link, setLink] = useState<CompanyLink | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const poll = useRef<number | null>(null);
  const stop = () => { if (poll.current) window.clearInterval(poll.current); poll.current = null; };
  useEffect(() => stop, []);

  useEffect(() => {
    if (!link) { setQr(null); return; }
    let live = true;
    QRCode.toDataURL(link.url, { width: 220, margin: 1 }).then((u: string) => live && setQr(u)).catch(() => live && setQr(null));
    return () => { live = false; };
  }, [link]);

  const watch = useCallback((until: string) => {
    stop();
    poll.current = window.setInterval(async () => {
      if (Date.now() > new Date(until).getTime()) { stop(); return; }
      const s = await refresh();
      if (s && !linkWaitingFor(s)) { stop(); setLink(null); toast.success("✓ تليجرام الشركة اتربط بالكامل"); }
    }, 3000);
  }, [refresh]);

  const make = async () => {
    setBusy(true);
    const { data, error } = tenantId
      ? await (supabase.rpc as any)("super_tg_company_link", { p_tenant: tenantId })
      : await (supabase.rpc as any)("tg_company_link_start");
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    const l = { url: String((data as any).url), expiresAt: String((data as any).expires_at) };
    setLink(l);
    watch(l.expiresAt);
  };

  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link.url); toast.success("تم نسخ الرابط"); } catch { toast.error("لم أستطع أنسخ — علّم على الرابط وانسخه بإيدك"); }
  };

  const rows = companyTgRows(state);
  const waiting = linkWaitingFor(state);

  return (
    <div className="rounded-lg border p-3 space-y-3" data-testid="tg-company-qr">
      <div className="flex items-center gap-2 font-bold"><QrCode className="w-5 h-5 text-primary" /> اربط تليجرام الشركة بـ QR واحد</div>
      <ul className="grid gap-1 sm:grid-cols-2 text-sm">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2" data-testid={`tg-row-${r.key}`}>
            {r.done ? <CheckCircle2 className="w-4 h-4 text-success" aria-label="تم" /> : <Circle className="w-4 h-4 text-muted-foreground" aria-label="لم يتم بعد" />}
            <span className={r.done ? "" : "text-muted-foreground"}>{r.label}</span>
            {r.note && <span className="text-xs text-muted-foreground">({r.note})</span>}
          </li>
        ))}
      </ul>

      {waiting && (
        <p className="text-sm text-muted-foreground">
          {waiting === "owner"
            ? "اضغط «اعرض QR الربط»، وصوّره من موبايل صاحب الشركة (أو ابعتله اللينك واتساب) واضغط Start. البوت هيبعت زرار «ضيف البوت لمجموعة الشركة» — اضغطه واختار المجموعة. كل حاجة هتتربط وتتفعّل لوحدها."
            : "باقي المجموعة: افتح المحادثة مع البوت على تليجرام واضغط «➕ ضيف البوت لمجموعة الشركة». لو الزرار مش ظاهر أو عدّى 24 ساعة، اعمل QR جديد."}
        </p>
      )}

      {link && qr && (
        <div className="rounded-md border border-primary/30 bg-primary/5 p-3 flex flex-wrap items-start gap-4" data-testid="tg-company-link">
          <img src={qr} alt="كود QR لربط تليجرام الشركة — صوّره بكاميرا الموبايل" width={180} height={180} className="rounded bg-white p-1" />
          <div className="space-y-2 min-w-[14rem] flex-1 text-sm">
            <div className="text-xs text-muted-foreground">{linkExpiryText(link.expiresAt)} — لمرة واحدة</div>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm"><a href={link.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-4 h-4" /> افتح تليجرام</a></Button>
              <Button asChild size="sm" variant="outline" className="border-success text-success hover:bg-success/10">
                <a href={companyLinkWhatsappHref(link.url, ownerPhone)} target="_blank" rel="noopener noreferrer"><MessageCircle className="w-4 h-4" /> ابعته واتساب</a>
              </Button>
              <Button size="sm" variant="outline" onClick={copy}><Copy className="w-4 h-4" /> انسخ الرابط</Button>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="w-3.5 h-3.5 animate-spin" /> مستني الربط… الصفحة هتتحدث لوحدها</div>
          </div>
        </div>
      )}

      {!botReady && <div className="text-sm text-warning">بوت التليجرام غير مُجهَّز بعد من إدارة المنصة.</div>}
      {canLink && waiting && (
        <Button onClick={make} disabled={!botReady || busy} data-testid="tg-company-make">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : link ? <RefreshCw className="w-4 h-4" /> : <QrCode className="w-4 h-4" />}
          {link ? "اعمل QR جديد (القديم يبطل)" : "اعرض QR الربط"}
        </Button>
      )}
    </div>
  );
}

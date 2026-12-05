import { netKind, netLabel } from "@/lib/netBalance";
import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { footerLines, fontCss, layoutOf, shows, sizeScale, type InvoiceLayout, type PartKey } from "@/lib/invoiceLayout";

export interface ThermalReceiptItem {
  /** the product's reference code (what staff search by) and its quantity in packs («2 كرتونة + 1 قطعة») — printed under the name */
  code?: string | null;
  pack?: string | null;
  name: string;
  qty: number;
  unit_price: number;
  total: number;
}

export interface ThermalReceiptItem2 {
  code?: string | null;
  pack?: string | null;
  name: string;
  qty: number;
  unit_price: number;
  total: number;
  received?: number;
}
export interface ThermalReceiptProps {
  kind: "sale" | "purchase" | "quote" | "sale_return" | "purchase_return" | "stock_transfer";
  companyName?: string;
  branchName?: string;
  invoiceNumber: string;
  createdAt: string | Date;
  paymentType?: string;
  dueDate?: string | null;
  cashier?: string | null;
  partyName?: string | null;
  notes?: string | null;
  items: (ThermalReceiptItem & { received?: number })[];
  subtotal: number;
  discount?: number;
  vatAmount?: number;
  vatRate?: number;
  total: number;
  paid?: number;
  /** the account's net before / after (netOf: + دائن, − مدين), printed «… مدين / دائن» */
  previousBalance?: number | null;
  currentBalance?: number | null;
  remaining?: number;
  paymentMethodLabel?: string;
  fromBranchName?: string | null;
  toBranchName?: string | null;
  reason?: string | null;
  originalRef?: string | null;
  originalRefLabel?: string | null;
  hidePrices?: boolean;
  itemsMode?: "default" | "transfer";
  /** 0326: the tax-system QR (data URL) once the receipt reached the system */
  etaQr?: string | null;
  /** the customer's mobile — printed when «موبايل العميل» is on (شكل الفاتورة والطباعة) */
  partyPhone?: string | null;
  /** the settings screen's live preview passes its unsaved layout */
  layout?: InvoiceLayout;
}

interface CompanyInfo {
  name?: string;
  logo_url?: string;
  phone?: string;
  address?: string;
  /** الإعدادات بتحفظ tax_number — tax_id متروك للتوافق مع بيانات قديمة */
  tax_number?: string;
  tax_id?: string;
}
interface InvoiceSettingsRow {
  footer_note?: string;
  show_logo?: boolean;
}
interface VatSettings {
  enabled?: boolean;
  rate?: number;
}

let cache: { company?: CompanyInfo; invoice?: InvoiceSettingsRow; vat?: VatSettings; layout?: unknown } | null = null;

/** يمسح الكاش عشان أي تعديل في الإعدادات يظهر في الطباعة فورًا */
export function invalidateReceiptSettings() {
  cache = null;
}

export function useReceiptSettings() {
  // الكاش بيتستخدم كقيمة أولية فقط — بنعيد الجلب دايمًا عشان "ملاحظة التذييل"
  // وأي تعديل في إعدادات الشركة يظهر في الطباعة من غير عمل Refresh للصفحة.
  const [data, setData] = useState(cache);
  useEffect(() => {
    let alive = true;
    (async () => {
      const { data: rows } = await supabase.from("settings").select("key, value").in("key", ["company", "invoice", "vat", "invoice_layout"]);
      if (!rows) return;
      const next: any = {};
      for (const r of rows) {
        if (r.key === "company") next.company = r.value;
        if (r.key === "invoice") next.invoice = r.value;
        if (r.key === "vat") next.vat = r.value;
        if (r.key === "invoice_layout") next.layout = r.value;
      }
      cache = next;
      if (alive) setData(next);
    })();
    return () => { alive = false; };
  }, []);
  return data ?? {};
}

/** «شكل الفاتورة والطباعة»: the saved layout (both papers) + the company data, for every printed / shown document */
export function useInvoiceLayout() {
  const s = useReceiptSettings();
  return { layout: layoutOf(s.layout, s.invoice), company: (s.company ?? {}) as CompanyInfo, ready: !!s.company || !!s.invoice || !!s.layout };
}


const fmt2 = (n: number) => {
  const v = Number(n ?? 0);
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
/** an account's net (+ دائن / − مدين, `netOf`) as «316,269.95 مدين» — no minus sign (owner PDF 2.4) */
const netFmt = (n: number) => (netKind(n) === "zero" ? "مسدد" : `${fmt2(Math.abs(n))} ${netLabel(n)}`);
const pad = (n: number) => String(n).padStart(2, "0");
const fmtDate = (d: string | Date) => {
  const x = typeof d === "string" ? new Date(d) : d;
  return `${x.getFullYear()}/${pad(x.getMonth() + 1)}/${pad(x.getDate())}`;
};
const fmtTime = (d: string | Date) => {
  const x = typeof d === "string" ? new Date(d) : d;
  let h = x.getHours();
  const m = pad(x.getMinutes());
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${pad(h)}:${m} ${ap}`;
};

const paymentLabel = (t?: string) => {
  if (!t) return "—";
  const map: Record<string, string> = {
    cash: "نقدي", credit: "آجل", visa: "فيزا",
    instapay: "Instapay", vodafone_cash: "فودافون كاش",
    bank_transfer: "تحويل بنكي",
  };
  return map[t] ?? t;
};

export function ThermalReceiptPrint(props: ThermalReceiptProps) {
  const settings = useReceiptSettings();
  const company = settings.company ?? {};
  const invoiceSettings = settings.invoice ?? {};

  const settingsCompanyName = company.name && !/^nexa\s*store$/i.test(company.name.trim()) ? company.name : "";
  const companyName = props.companyName || settingsCompanyName;
  const phone = company.phone || "";
  const address = company.address || "";
  // «شكل الفاتورة والطباعة» (owner 2026-12-05): every part of the 80 mm receipt follows the saved layout
  const L = props.layout ?? layoutOf(settings.layout, invoiceSettings);
  const on = (part: PartKey, value?: unknown) => shows(L, "receipt", part, value);
  const tax = company.tax_number || company.tax_id || "";
  const discount = Number(props.discount ?? 0);
  const remaining = Number(props.remaining ?? Math.max(props.total - (props.paid ?? 0), 0));


  const title =
    props.kind === "sale" ? "فاتورة بيع"
    : props.kind === "purchase" ? "فاتورة شراء"
    : props.kind === "quote" ? "عرض سعر"
    : props.kind === "sale_return" ? "مرتجع بيع"
    : props.kind === "purchase_return" ? "مرتجع شراء"
    : "نقل مخزون";
  const partyLabel =
    props.kind === "purchase" || props.kind === "purchase_return" ? "المورد"
    : props.kind === "stock_transfer" ? "—"
    : "العميل";
  const cashierLabel =
    props.kind === "purchase" || props.kind === "purchase_return" ? "أمين المخزن"
    : props.kind === "quote" ? "أصدر العرض"
    : props.kind === "stock_transfer" ? "أصدر النقل"
    : "أمين الصندوق";
  const hidePrices = props.hidePrices || props.kind === "stock_transfer";
  const isTransfer = props.kind === "stock_transfer";
  const vatAmount = Number(props.vatAmount ?? 0);
  const vatRate = Number(props.vatRate ?? 0);
  const totalRows: Array<{ label: string; value: ReactNode; highlight?: boolean; balance?: boolean }> = hidePrices ? [] : [
    { label: "الإجمالى", value: fmt2(props.subtotal) },
    ...(discount > 0 ? [{ label: "خصم", value: fmt2(discount) }] : []),
    ...(vatAmount > 0 ? [{ label: `ض.ق.م ${vatRate ? `(${vatRate}%)` : ""}`.trim(), value: fmt2(vatAmount) }] : []),
    { label: "المطلوب", value: fmt2(props.total), highlight: true },
    ...(typeof props.paid === "number" ? [{ label: "المدفوع", value: fmt2(props.paid) }] : []),
    ...(remaining > 0 && props.paymentType !== "credit" ? [{ label: "الباقى", value: fmt2(remaining) }] : []),
    ...(remaining > 0 && props.paymentType === "credit" ? [{ label: "الآجل", value: fmt2(remaining) }] : []),
    ...(on("balances") && typeof props.previousBalance === "number" ? [{ label: "الرصيد السابق", value: netFmt(props.previousBalance), balance: true }] : []),
    ...(on("balances") && typeof props.currentBalance === "number" ? [{ label: "الرصيد الحالى", value: netFmt(props.currentBalance), balance: true }] : []),
  ];

  return (
    <div id="invoice-print-area" className="thermal-print" dir="rtl" data-no-resize
      style={{ ["--rcpt-font" as any]: fontCss(L.receipt.font), ["--rs" as any]: sizeScale(L.receipt.size) }}>
      <div className="tr-header">
        {on("logo", company.logo_url) ? (
          <img
            src={company.logo_url}
            alt=""
            referrerPolicy="no-referrer"
            className="tr-logo"
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
          />
        ) : null}
        {on("company_name", companyName) && (() => {
          const n = splitCompanyName(companyName);
          return (
            <div className="tr-company-bar">
              <div className="tr-company-ar">{n.main}</div>
              {n.latin && <div className="tr-company-latin" dir="ltr">{n.latin}</div>}
            </div>
          );
        })()}
        <div className="tr-title">{title}</div>
        {on("tax_number", tax) && <div className="tr-tax">رقم ضريبى {tax}</div>}
      </div>

      <table className="tr-meta-grid" dir="ltr">
        <tbody>
          <tr>
            <td className="tr-meta-value">{fmtDate(props.createdAt)}</td>
            <th>التاريخ</th>
            <td className="tr-meta-gap" />
            <td className="tr-meta-value">{props.invoiceNumber}</td>
            <th>{
              props.kind === "quote" ? "رقم العرض"
              : props.kind === "sale_return" || props.kind === "purchase_return" ? "رقم المرتجع"
              : props.kind === "stock_transfer" ? "رقم النقل"
              : "رقم الفاتورة"
            }</th>
          </tr>
          <tr>
            <td className="tr-meta-value">{on("time") ? fmtTime(props.createdAt) : ""}</td>
            <th>{on("time") ? "الوقت" : ""}</th>
            <td className="tr-meta-gap" />
            <td className="tr-meta-value">{
              props.kind === "quote" || isTransfer ? "—" : paymentLabel(props.paymentType)
            }</td>
            <th>{
              props.kind === "quote" ? "النوع"
              : isTransfer ? "النوع"
              : props.kind === "sale_return" || props.kind === "purchase_return" ? "طريقة الاسترداد"
              : "نوع الفاتورة"
            }</th>
          </tr>
          {!isTransfer && (
            <tr>
              <td className="tr-meta-value">{props.dueDate ? fmtDate(props.dueDate) : fmtDate(props.createdAt)}</td>
              <th>{props.kind === "quote" ? "صالح حتى" : "تستحق"}</th>
              <td className="tr-meta-gap" />
              <td className="tr-meta-value">{on("cashier") ? props.cashier || "—" : ""}</td>
              <th>{on("cashier") ? cashierLabel : ""}</th>
            </tr>
          )}
          {isTransfer && (
            <>
              <tr>
                <td className="tr-meta-value">{props.fromBranchName ?? "—"}</td>
                <th>من فرع</th>
                <td className="tr-meta-gap" />
                <td className="tr-meta-value">{props.toBranchName ?? "—"}</td>
                <th>إلى فرع</th>
              </tr>
              <tr>
                <td />
                <th />
                <td className="tr-meta-gap" />
                <td className="tr-meta-value">{props.cashier || "—"}</td>
                <th>{cashierLabel}</th>
              </tr>
            </>
          )}
          {props.originalRef && (
            <tr>
              <td />
              <th />
              <td className="tr-meta-gap" />
              <td className="tr-meta-value">{props.originalRef}</td>
              <th>{props.originalRefLabel ?? "المرجع"}</th>
            </tr>
          )}
          {props.partyName && !isTransfer && on("customer") && (
            <tr>
              <td className="tr-meta-value" dir="ltr">{on("customer_phone", props.partyPhone) ? props.partyPhone : ""}</td>
              <th>{on("customer_phone", props.partyPhone) ? "موبايل" : ""}</th>
              <td className="tr-meta-gap" />
              <td className="tr-meta-value">{props.partyName}</td>
              <th>{partyLabel}</th>
            </tr>
          )}
          {((props.notes && on("notes")) || props.reason) && (
            <tr className="tr-notes-row">
              <td colSpan={4} className="tr-notes-value">{props.notes || props.reason}</td>
              <th>{props.reason && !props.notes ? "السبب" : "ملاحظات"}</th>
            </tr>
          )}
        </tbody>
      </table>

      {isTransfer ? (
        <table className="tr-items" dir="ltr">
          <colgroup>
            <col style={{ width: "22%" }} />
            <col style={{ width: "22%" }} />
            <col style={{ width: "56%" }} />
          </colgroup>
          <thead>
            <tr>
              <th>مستلم</th>
              <th>مرسل</th>
              <th>اسم الصنف</th>
            </tr>
          </thead>
          <tbody>
            {props.items.map((it, i) => (
              <tr key={i}>
                <td className="tr-num">{it.received ?? "—"}</td>
                <td className="tr-num">{it.qty}</td>
                <td className="tr-name">{it.name}{((on("item_code") && it.code) || (on("item_pack") && it.pack)) && <div style={{ fontSize: "0.85em", opacity: 0.85 }}>{[on("item_code") && it.code ? `كود: ${it.code}` : "", on("item_pack") && it.pack ? it.pack : ""].filter(Boolean).join(" — ")}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <table className="tr-items" dir="ltr">
          <colgroup>
            <col style={{ width: "22%" }} />
            <col style={{ width: "21%" }} />
            <col style={{ width: "13%" }} />
            <col style={{ width: "44%" }} />
          </colgroup>
          <thead>
            <tr>
              <th>الإجمالى</th>
              <th>السعر</th>
              <th>كمية</th>
              <th>اسم الصنف</th>
            </tr>
          </thead>
          <tbody>
            {props.items.map((it, i) => (
              <tr key={i}>
                <td className="tr-num">{fmt2(it.total)}</td>
                <td className="tr-num">{fmt2(it.unit_price)}</td>
                <td className="tr-num">{it.qty}</td>
                <td className="tr-name">{it.name}{((on("item_code") && it.code) || (on("item_pack") && it.pack)) && <div style={{ fontSize: "0.85em", opacity: 0.85 }}>{[on("item_code") && it.code ? `كود: ${it.code}` : "", on("item_pack") && it.pack ? it.pack : ""].filter(Boolean).join(" — ")}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <table className="tr-totals" dir="ltr">
        <tbody>
          {totalRows.map((row) => (
            <tr key={row.label} className={row.highlight ? "tr-total-highlight" : row.balance ? "tr-total-balance" : undefined}>
              <td className="tr-total-value">{row.value}</td>
              <th>{row.label}</th>
            </tr>
          ))}
        </tbody>
      </table>

      {props.paymentMethodLabel && on("payments") && (
        <div className="tr-pay-method">طريقة الدفع: {props.paymentMethodLabel}</div>
      )}

      {on("qr", props.etaQr) && (
        <div className="tr-eta-qr" style={{ textAlign: "center", margin: "4px 0" }}>
          <img src={props.etaQr} alt="رمز الإيصال الإلكتروني" style={{ width: "28mm", height: "28mm", display: "inline-block" }} />
          <div style={{ fontSize: "8pt" }}>إيصال إلكتروني — منظومة الضرائب المصرية</div>
        </div>
      )}
      <div className="tr-footer">
        {footerLines(L, "receipt").map((f, i) => <div key={f.key} className={i === 0 && f.key === "thanks" ? "tr-thanks" : undefined}>{f.text}</div>)}
        {on("phone", phone) && <div className="tr-phone">ت: {phone}</div>}
        {on("address", address) && <div>{address}</div>}
      </div>
    </div>
  );
}

/**
 * Print the thermal receipt inside an isolated iframe.
 * - Empty <title> removes the "Nexa Store" / URL headers the browser adds.
 * - @page size 80mm + zero margins forces the content to fill the thermal roll.
 * - The iframe auto-prints and removes itself; the print dialog opens straight
 *   on the receipt with no extra options page.
 */
/**
 * The company name on the receipt (owner 2026-11-19 «اسم الشركة مش منسق»): an Arabic name that ends with a Latin brand
 * («شركة ايه اند ان للأجهزة الكهربائية A & N») broke in the middle of the Latin part («A» on one line, «& N» on the
 * next). The Arabic part is its own line(s), the Latin part its own line, written left to right.
 */
export function splitCompanyName(name: string): { main: string; latin: string | null } {
  const t = name.replace(/\s+/g, " ").trim();
  const m = /^(.*[\u0600-\u06FF].*?)\s*([A-Za-z0-9][A-Za-z0-9&.,'\- ]*)$/.exec(t);
  if (!m || !/[A-Za-z]/.test(m[2])) return { main: t, latin: null };
  return { main: m[1].trim(), latin: m[2].trim() };
}

/** The 80mm receipt's print rules — the same for the printer (iframe below) and the WhatsApp PDF (src/lib/docPdfLink.ts). */
const THERMAL_RECEIPT_CSS_BASE = `
  #invoice-print-area {
    display: block !important; position: static !important;
    width: 72.1mm !important; max-width: 72.1mm !important; min-width: 72.1mm !important;
    margin: 0 auto !important; padding: 0 !important;
    box-sizing: border-box !important;
    font-family: var(--rcpt-font, "Vazir","Vazirmatn",Arial,Tahoma,sans-serif) !important;
    direction: rtl !important;
    font-size: 11pt !important; line-height: 1.35 !important;
    color: #000 !important; background: #fff !important;
  }
  #invoice-print-area .tr-logo { width: 24mm !important; height: 24mm !important; }
  #invoice-print-area .tr-header { margin-bottom: 2mm !important; }
  #invoice-print-area .tr-company-bar { font-size: 14pt !important; line-height: 1.25 !important; padding: 1.2mm 0 !important; }
  #invoice-print-area .tr-company-ar { text-wrap: balance; }
  #invoice-print-area .tr-company-latin { font-size: 12pt !important; letter-spacing: 0.06em; white-space: nowrap; margin-top: 0.4mm; }
  #invoice-print-area .tr-title { font-size: 12pt !important; padding-bottom: 1mm !important; }
  #invoice-print-area .tr-tax { font-size: 9pt !important; }
  #invoice-print-area .tr-meta-grid th,
  #invoice-print-area .tr-meta-grid td { font-size: 9pt !important; padding: 0.7mm 0.6mm !important; line-height: 1.3 !important; }
  #invoice-print-area table.tr-items { table-layout: fixed !important; width: 100% !important; }
  #invoice-print-area table.tr-items th,
  #invoice-print-area table.tr-items td { font-size: 9.5pt !important; padding: 1.6mm 0.8mm !important; border: 0.3mm solid #000 !important; line-height: 1.25 !important; word-wrap: break-word !important; overflow-wrap: break-word !important; white-space: normal !important; }
  #invoice-print-area table.tr-items th { font-size: 9.5pt !important; font-weight: 800 !important; }
  #invoice-print-area table.tr-items .tr-name { text-align: right !important; }
  #invoice-print-area .tr-totals th,
  #invoice-print-area .tr-totals td { font-size: 10.5pt !important; padding: 1.2mm 1mm !important; border: 0.3mm solid #000 !important; line-height: 1.22 !important; }
  #invoice-print-area .tr-total-highlight th,
  #invoice-print-area .tr-total-highlight td { font-size: 14pt !important; font-weight: 800 !important; border: 0.5mm solid #000 !important; }
  #invoice-print-area .tr-total-balance th,
  #invoice-print-area .tr-total-balance td { font-size: 10pt !important; }
  #invoice-print-area .tr-pay-method { font-size: 9.5pt !important; }
  #invoice-print-area .tr-footer { font-size: 9pt !important; line-height: 1.35 !important; }
  #invoice-print-area .tr-thanks { font-size: 11pt !important; }
  #invoice-print-area .tr-phone { font-size: 9pt !important; }
  /* Make sure nothing inherits visibility:hidden from the host @media print rules */
  #invoice-print-area, #invoice-print-area * { visibility: visible !important; }
`;

/** every font size of the receipt grows / shrinks with «حجم الخط» (--rs, شكل الفاتورة والطباعة) */
export const THERMAL_RECEIPT_CSS = THERMAL_RECEIPT_CSS_BASE.replace(/font-size: ([0-9.]+)pt/g, "font-size: calc($1pt * var(--rs, 1))");

export function printThermalInvoice() {
  const source = document.getElementById("invoice-print-area");
  if (!source) { window.print(); return; }

  // Collect all stylesheets / inline <style> tags so the iframe matches the app styling.
  const headStyles = Array.from(
    document.querySelectorAll('link[rel="stylesheet"], style')
  ).map((n) => n.outerHTML).join("\n");

  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(`<!doctype html>
<html dir="rtl" lang="ar">
<head>
<meta charset="utf-8" />
<title></title>
<base href="${location.origin}/" />
${headStyles}
<style>
  @page { size: 80mm 297mm; margin: 0; }
  html, body {
    width: 80mm; min-height: 297mm; margin: 0 !important; padding: 0 !important;
    background: #fff !important; color: #000 !important;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  body { display: block !important; overflow: hidden !important; }
${THERMAL_RECEIPT_CSS}
</style>
</head>
<body>${source.outerHTML}</body>
</html>`);
  doc.close();

  const cleanup = () => { try { iframe.remove(); } catch {} };
  const trigger = () => {
    const win = iframe.contentWindow!;
    const fonts = (doc as any).fonts;
    const start = () => {
      try {
        win.focus();
        win.print();
      } finally {
        // Give the browser time to open its print dialog before removing the iframe.
        setTimeout(cleanup, 1500);
      }
    };
    if (fonts?.ready) fonts.ready.then(start, start); else start();
  };

  if (doc.readyState === "complete") trigger();
  else iframe.addEventListener("load", trigger, { once: true });
}

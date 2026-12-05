// The A4 invoice (owner 2026-12-05 «شكل بسيط و به جميع معلومات الفاتورة»): one white paper — company and branch on the
// right, the document number / date / time on the left, customer and seller, the items, the totals on the left with
// the payments and the account's balance beside them, then the footer lines and the e-invoice QR. Every part follows
// «شكل الفاتورة والطباعة» (`InvoiceLayout`, paper "a4"). The same markup is shown on the screen, printed (printA4) and
// turned into the PDF, so they never differ.
import { netKind, netLabel } from "@/lib/netBalance";
import { footerLines, fontCss, shows, sizeScale, type InvoiceLayout } from "@/lib/invoiceLayout";

export interface PaperItem {
  name: string;
  /** colour / capacity / size of the line («أبيض • 10 ك») — part of what was sold, always printed */
  variant?: string | null;
  code?: string | null;
  pack?: string | null;
  qty: number;
  unit_price: number;
  discount?: number;
  total: number;
}

export interface PaperCompany {
  name?: string;
  logo_url?: string;
  phone?: string;
  address?: string;
  tax_number?: string;
  tax_id?: string;
}

export interface InvoicePaperProps {
  layout: InvoiceLayout;
  company: PaperCompany;
  title: string;
  numberLabel?: string;
  number: string;
  /** the document's day (YYYY-MM-DD) and the moment it was written (for the hour) */
  day?: string | null;
  at: string | Date;
  branchName?: string | null;
  branchPhone?: string | null;
  branchAddress?: string | null;
  cashierLabel?: string;
  cashier?: string | null;
  partyLabel?: string;
  partyName?: string | null;
  partyPhone?: string | null;
  status?: { text: string; tone: "ok" | "warn" | "muted" | "bad" } | null;
  notes?: string | null;
  items: PaperItem[];
  subtotal: number;
  discount?: number;
  vatAmount?: number;
  vatRate?: number;
  total: number;
  paid?: number | null;
  remaining?: number | null;
  payments?: { label: string; amount: number }[];
  /** the account's net before / after (netOf: + دائن, − مدين) */
  previousBalance?: number | null;
  currentBalance?: number | null;
  qr?: string | null;
  id?: string;
}

const money = (n: number) => Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const netText = (n: number) => (netKind(n) === "zero" ? "مسدد" : `${money(Math.abs(n))} ${netLabel(n)}`);

export function paperDay(day: string | null | undefined, at: string | Date): string {
  if (day && /^\d{4}-\d{2}-\d{2}/.test(day)) return day.slice(0, 10).split("-").join("/");
  const d = new Date(at);
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return p.split("-").join("/");
}

export function paperTime(at: string | Date): string {
  const d = new Date(at);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: true }).formatToParts(d);
  const h = parts.find((x) => x.type === "hour")?.value ?? "";
  const m = parts.find((x) => x.type === "minute")?.value ?? "";
  const pm = (parts.find((x) => x.type === "dayPeriod")?.value ?? "").toUpperCase() === "PM";
  return `${h}:${m} ${pm ? "م" : "ص"}`;
}

/** print rules of the A4 paper — used on the screen, in the print frame and for the PDF */
export const A4_PAPER_CSS = `
.a4-paper { background:#fff; color:#111; direction:rtl; box-sizing:border-box; width:100%; max-width:210mm; margin:0 auto;
  padding:14mm 12mm; font-size:calc(10.5pt * var(--ps,1)); line-height:1.55; border-radius:6px; }
.a4-paper * { box-sizing:border-box; }
.a4-paper .a4-head { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; padding-bottom:10px; border-bottom:1.5px solid #333; }
.a4-paper .a4-co { display:flex; gap:10px; align-items:flex-start; }
.a4-paper .a4-logo { width:20mm; height:20mm; object-fit:contain; }
.a4-paper .a4-co-name { font-size:calc(15pt * var(--ps,1)); font-weight:800; }
.a4-paper .a4-muted { color:#555; }
.a4-paper .a4-doc { text-align:left; }
.a4-paper .a4-title { font-size:calc(14pt * var(--ps,1)); font-weight:800; }
.a4-paper .a4-num { font-family:monospace; font-weight:700; font-size:calc(11.5pt * var(--ps,1)); }
.a4-paper .a4-who { display:grid; grid-template-columns:1fr 1fr; gap:8px 16px; padding:10px 0; border-bottom:1px solid #ccc; }
.a4-paper .a4-k { color:#555; }
.a4-paper .a4-ok { color:#0f6e3a; } .a4-paper .a4-warn { color:#8a5a00; } .a4-paper .a4-bad { color:#a32d2d; }
.a4-paper table.a4-items { width:100%; border-collapse:collapse; margin-top:10px; table-layout:fixed; }
.a4-paper table.a4-items th { background:#f1f1f1; font-weight:700; text-align:right; padding:6px; border-bottom:1px solid #999; }
.a4-paper table.a4-items td { padding:6px; border-bottom:1px solid #ddd; vertical-align:top; }
.a4-paper table.a4-items .n { text-align:center; direction:ltr; white-space:nowrap; font-variant-numeric:tabular-nums; }
.a4-paper .a4-sub { font-size:calc(8.5pt * var(--ps,1)); color:#666; }
.a4-paper .a4-bottom { display:flex; justify-content:space-between; gap:16px; margin-top:12px; align-items:flex-start; }
.a4-paper .a4-side { flex:1; color:#444; }
.a4-paper .a4-sums { width:70mm; }
.a4-paper .a4-row { display:flex; justify-content:space-between; gap:8px; padding:2px 0; }
.a4-paper .a4-row b, .a4-paper .a4-row span:last-child { direction:ltr; font-variant-numeric:tabular-nums; }
.a4-paper .a4-total { font-weight:800; font-size:calc(12.5pt * var(--ps,1)); border-top:1.5px solid #333; margin-top:4px; padding-top:4px; }
.a4-paper .a4-foot { display:flex; justify-content:space-between; align-items:center; gap:12px; border-top:1px solid #ccc; margin-top:14px; padding-top:8px; color:#555; }
.a4-paper .a4-qr { width:26mm; height:26mm; }
@media print { .a4-paper { border-radius:0; padding:0; max-width:none; } }
`;

export function InvoicePaperA4(p: InvoicePaperProps) {
  const L = p.layout;
  const on = (part: Parameters<typeof shows>[2], value?: unknown) => shows(L, "a4", part, value);
  const companyName = p.company.name && !/^nexa\s*store$/i.test(p.company.name.trim()) ? p.company.name : "";
  const tax = p.company.tax_number || p.company.tax_id || "";
  const phone = p.branchPhone || p.company.phone || "";
  const address = p.branchAddress || p.company.address || "";
  const withDiscount = on("discount_col") && p.items.some((i) => Number(i.discount ?? 0) > 0);
  const discount = Number(p.discount ?? 0);
  const vat = Number(p.vatAmount ?? 0);
  const foot = footerLines(L, "a4");
  const balances = on("balances") && typeof p.currentBalance === "number";
  const payments = on("payments") ? (p.payments ?? []).filter((x) => Math.abs(Number(x.amount)) > 0.004) : [];

  return (
    <div id={p.id} className="a4-paper" data-no-resize data-testid="invoice-a4"
      style={{ fontFamily: fontCss(L.a4.font), ["--ps" as any]: sizeScale(L.a4.size) }}>
      <style>{A4_PAPER_CSS}</style>
      <div className="a4-head">
        <div className="a4-co">
          {on("logo", p.company.logo_url) && (
            <img className="a4-logo" src={p.company.logo_url} alt="" referrerPolicy="no-referrer"
              onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
          )}
          <div>
            {on("company_name", companyName) && <div className="a4-co-name" data-part="company_name">{companyName}</div>}
            {(on("branch", p.branchName) || on("phone", phone)) && (
              <div className="a4-muted" data-part="branch">
                {[on("branch", p.branchName) ? `فرع ${p.branchName}` : "", on("phone", phone) ? phone : ""].filter(Boolean).join(" · ")}
              </div>
            )}
            {on("address", address) && <div className="a4-muted" data-part="address">{address}</div>}
            {on("tax_number", tax) && <div className="a4-muted" data-part="tax_number">الرقم الضريبي {tax}</div>}
          </div>
        </div>
        <div className="a4-doc">
          <div className="a4-title">{p.title}</div>
          <div className="a4-num" dir="ltr">{p.number}</div>
          <div className="a4-muted" data-part="date">
            {paperDay(p.day, p.at)}{on("time") ? ` · ${paperTime(p.at)}` : ""}
          </div>
        </div>
      </div>

      {(on("customer") || on("cashier", p.cashier) || p.status) && (
        <div className="a4-who">
          <div>
            {on("customer") && (
              <div data-part="customer"><span className="a4-k">{p.partyLabel ?? "العميل"}: </span>{p.partyName || "عميل نقدي"}</div>
            )}
            {on("customer") && on("customer_phone", p.partyPhone) && (
              <div data-part="customer_phone"><span className="a4-k">الموبايل: </span><span dir="ltr">{p.partyPhone}</span></div>
            )}
          </div>
          <div>
            {on("cashier", p.cashier) && <div data-part="cashier"><span className="a4-k">{p.cashierLabel ?? "البائع"}: </span>{p.cashier}</div>}
            {p.status && <div><span className="a4-k">الحالة: </span><span className={`a4-${p.status.tone}`}>{p.status.text}</span></div>}
          </div>
        </div>
      )}

      <table className="a4-items tr-items no-table-polish" data-align="start">
        <colgroup>
          <col style={{ width: "6%" }} />
          <col />
          <col style={{ width: "10%" }} />
          <col style={{ width: "14%" }} />
          {withDiscount && <col style={{ width: "11%" }} />}
          <col style={{ width: "15%" }} />
        </colgroup>
        <thead>
          <tr>
            <th className="n">#</th>
            <th>الصنف</th>
            <th className="n">الكمية</th>
            <th className="n">السعر</th>
            {withDiscount && <th className="n">خصم</th>}
            <th className="n">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          {p.items.map((it, i) => {
            const sub = [it.variant || "", on("item_code", it.code) ? `كود ${it.code}` : "", on("item_pack", it.pack) ? String(it.pack) : ""].filter(Boolean).join(" — ");
            return (
              <tr key={i}>
                <td className="n">{i + 1}</td>
                <td>{it.name}{sub && <div className="a4-sub">{sub}</div>}</td>
                <td className="n">{it.qty}</td>
                <td className="n">{money(it.unit_price)}</td>
                {withDiscount && <td className="n">{Number(it.discount ?? 0) > 0 ? money(Number(it.discount)) : "—"}</td>}
                <td className="n">{money(it.total)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="a4-bottom">
        <div className="a4-side">
          {payments.length > 0 && (
            <div data-part="payments">الدفع: {payments.map((x) => `${x.label} ${money(x.amount)}`).join(" · ")}</div>
          )}
          {balances && (
            <div data-part="balances">
              رصيد العميل: {typeof p.previousBalance === "number" ? `قبل ${netText(p.previousBalance)} ← ` : ""}بعد {netText(p.currentBalance!)}
            </div>
          )}
          {on("notes", p.notes) && <div data-part="notes">ملاحظات: {p.notes}</div>}
        </div>
        <div className="a4-sums">
          <div className="a4-row"><span className="a4-k">{discount > 0 ? "قبل الخصم" : "الإجمالي"}</span><span>{money(p.subtotal)}</span></div>
          {discount > 0 && <div className="a4-row"><span className="a4-k">الخصم</span><span>{money(discount)}</span></div>}
          {vat > 0 && <div className="a4-row"><span className="a4-k">ض.ق.م{p.vatRate ? ` (${p.vatRate}%)` : ""}</span><span>{money(vat)}</span></div>}
          <div className="a4-row a4-total"><span>المطلوب</span><span>{money(p.total)}</span></div>
          {typeof p.paid === "number" && <div className="a4-row"><span className="a4-k">المدفوع</span><span>{money(p.paid)}</span></div>}
          {typeof p.remaining === "number" && <div className="a4-row"><span className="a4-k">المتبقي</span><span>{money(Math.max(p.remaining, 0))}</span></div>}
        </div>
      </div>

      {(foot.length > 0 || on("qr", p.qr)) && (
        <div className="a4-foot">
          <div>{foot.map((f) => <div key={f.key} data-part={f.key}>{f.text}</div>)}</div>
          {on("qr", p.qr) && (
            <div style={{ textAlign: "center" }} data-part="qr">
              <img className="a4-qr" src={p.qr!} alt="رمز الفاتورة الإلكترونية" />
              <div className="a4-sub">منظومة الضرائب المصرية</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Print the A4 paper alone, in its own frame (no page header / URL), on an A4 page. */
export function printA4(elementId = "invoice-a4") {
  const source = document.getElementById(elementId);
  if (!source) { window.print(); return; }
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
  document.body.appendChild(iframe);
  const fonts = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map((n) => n.outerHTML).join("\n");
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8" /><title></title><base href="${location.origin}/" />${fonts}
<style>@page { size: A4 portrait; margin: 14mm 12mm; } html, body { margin:0; background:#fff; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
${A4_PAPER_CSS}</style></head><body>${source.outerHTML}</body></html>`);
  doc.close();
  const cleanup = () => { try { iframe.remove(); } catch { /* gone */ } };
  const go = () => {
    const win = iframe.contentWindow!;
    const start = () => { try { win.focus(); win.print(); } finally { setTimeout(cleanup, 1500); } };
    const f = (doc as any).fonts;
    if (f?.ready) f.ready.then(start, start); else start();
  };
  if (doc.readyState === "complete") go(); else iframe.addEventListener("load", go, { once: true });
}

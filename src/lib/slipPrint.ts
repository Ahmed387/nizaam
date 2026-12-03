/**
 * «إذن» slips for till rows that are not vouchers — a money transfer between branches, between vessels, a vessel count
 * (owner 2026-11-28): the same lines on screen («عرض») and on paper, A4 or 80 mm.
 */
export type SlipLine = [label: string, value: string];

const esc = (v: string) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

export function slipHtml(title: string, lines: SlipLine[], size: "a4" | "80mm", company = ""): string {
  const narrow = size === "80mm";
  const rows = lines.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v || "—")}</td></tr>`).join("");
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" /><title>${esc(title)}</title>
<style>
  @page { size: ${narrow ? "80mm auto" : "A4 portrait"}; margin: ${narrow ? "3mm" : "14mm 12mm"}; }
  body { font-family: "Cairo", "Tajawal", Arial, sans-serif; margin: 0; color: #111; font-size: ${narrow ? "12px" : "14px"}; }
  .page { ${narrow ? "width: 74mm;" : "max-width: 170mm;"} margin: 0 auto; }
  h1 { font-size: ${narrow ? "15px" : "20px"}; text-align: center; margin: 4px 0 2px; }
  .co { text-align: center; color: #555; font-size: ${narrow ? "11px" : "12px"}; margin-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border-bottom: 1px dashed #bbb; padding: ${narrow ? "4px 2px" : "7px 6px"}; text-align: right; vertical-align: top; }
  th { width: ${narrow ? "38%" : "32%"}; color: #444; font-weight: 600; }
  .sign { display: flex; justify-content: space-between; margin-top: ${narrow ? "14px" : "40px"}; font-size: ${narrow ? "11px" : "13px"}; }
  .print-bar { text-align: center; margin: 12px; } @media print { .print-bar { display: none; } }
</style></head><body><div class="page">
  <h1>${esc(title)}</h1>${company ? `<div class="co">${esc(company)}</div>` : ""}
  <table>${rows}</table>
  <div class="sign"><span>المسلّم: ............</span><span>المستلم: ............</span></div>
  <div class="co">تمت طباعة: ${esc(new Date().toLocaleString("ar-EG"))}</div>
</div>
<div class="print-bar"><button onclick="window.print()">🖨️ طباعة</button> <button onclick="window.close()">إغلاق</button></div>
<script>setTimeout(function(){ window.focus(); window.print(); }, 250);</script>
</body></html>`;
}

export function printSlip(title: string, lines: SlipLine[], size: "a4" | "80mm", company = "") {
  const w = window.open("", "_blank", size === "80mm" ? "width=420,height=700" : "width=900,height=800");
  if (!w) return;
  w.document.write(slipHtml(title, lines, size, company));
  w.document.close();
}

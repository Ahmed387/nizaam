/**
 * «سند عجز جرد» (migration 0379, owner «نفذ» 2026-12-12): the document of an employee advance or one-time penalty made by a
 * count — its own number SJ-<n>, who, the items and their cost, and the count's adjustment number. No cash moves, so it is
 * not a payment voucher (PV-…); it is printed and signed like one.
 */
import { supabase } from "@/integrations/supabase/client";
import { rpcErrorText } from "@/lib/rpcError";

export type CountDocItem = { code: string; name: string; qty: number; cost: number | null; value: number };
export type CountDoc = {
  doc: string; kind: "advance" | "penalty"; employee: string; branch: string; entry: string; day: string;
  amount: number; monthly: number | null; items: CountDocItem[]; status: string | null;
};

export function normCountDoc(d: any): CountDoc {
  return {
    doc: String(d?.doc ?? ""), kind: d?.kind === "penalty" ? "penalty" : "advance", employee: String(d?.employee ?? ""),
    branch: String(d?.branch ?? ""), entry: String(d?.entry ?? ""), day: String(d?.day ?? ""), amount: Number(d?.amount) || 0,
    monthly: d?.monthly == null ? null : Number(d.monthly), status: d?.status ?? null,
    items: Array.isArray(d?.items) ? d.items.map((i: any) => ({ code: String(i.code ?? ""), name: String(i.name ?? ""), qty: Number(i.qty) || 0,
      cost: i.cost == null ? null : Number(i.cost), value: Number(i.value) || 0 })) : [],
  };
}

export async function fetchCountDoc(doc: string): Promise<CountDoc> {
  const { data, error } = await (supabase.rpc as any)("count_doc", { p_doc: doc });
  if (error) throw new Error(rpcErrorText(error));
  return normCountDoc(data);
}

/** «سند SJ-0001» written inside an advance's or a penalty's reason by the server */
export const docInReason = (reason: string | null | undefined): string | null => (reason ?? "").match(/سند (SJ-\d+)/)?.[1] ?? null;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const num = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** months to clear an advance at its instalment (the last one smaller) */
export const monthsToClear = (amount: number, monthly: number | null) => (monthly && monthly > 0 ? Math.ceil(Math.round(amount * 100) / Math.round(monthly * 100)) : 1);

/** 2026-12-12 → 12/12/2026 */
export const dayText = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? ""); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso ?? ""; };
/** «شهر واحد / شهرين / 5 أشهر / 64 شهرًا» */
export const monthsWord = (n: number) => (n <= 1 ? "شهر واحد" : n === 2 ? "شهرين" : n <= 10 ? `${n} أشهر` : `${n} شهرًا`);

export const COUNT_DOC_CSS = `@media screen{body{padding-top:52px}}.cdoc{font-size:13px}
.cdoc header{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #000;padding-bottom:8px;margin-bottom:12px}
.cdoc h1{font-size:18px;margin:0}.cdoc .muted{color:#555;font-size:12px}.cdoc .who{text-align:left;line-height:1.8}
.cdoc .facts{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0;text-align:center;font-size:12px}
.cdoc .facts div{border:1px solid #ccc;border-radius:8px;padding:6px}.cdoc .facts b{display:block;margin-top:2px;font-size:14px}
.cdoc table{width:100%;border-collapse:collapse;margin-top:8px}.cdoc td,.cdoc th{padding:6px 4px;border-bottom:1px dashed #bbb;text-align:right}
.cdoc td.n,.cdoc th.n{text-align:left;white-space:nowrap;font-variant-numeric:tabular-nums}.cdoc tr.t td{font-weight:800;border-bottom:1.5px solid #000}
.cdoc .say{margin-top:14px;line-height:1.9}.cdoc .cancel{margin-top:10px;padding:6px 10px;border:1.5px solid #b91c1c;color:#b91c1c;border-radius:8px;font-weight:700;text-align:center}
.cdoc .sign{display:flex;justify-content:space-between;margin-top:34px;color:#555}`;

export function countDocHtml(d: CountDoc, company: string): string {
  const adv = d.kind === "advance";
  const months = monthsToClear(d.amount, d.monthly);
  const rows = d.items.map((i) => `<tr><td>${esc(i.code)}</td><td>${esc(i.name)}</td><td class="n">${num(i.qty)}</td><td class="n">${i.cost == null ? "—" : num(i.cost)}</td><td class="n">${num(i.value)}</td></tr>`).join("");
  const say = adv
    ? `أقر أنا <b>${esc(d.employee)}</b> بأن عجز الجرد المذكور أعلاه بقيمة <b>${num(d.amount)} ج.م</b> سُجّل عليّ سلفةً تُخصم من مرتبي بقسط شهري <b>${num(d.monthly ?? d.amount)} ج.م</b> (نحو ${monthsWord(months)}).`
    : `أقر أنا <b>${esc(d.employee)}</b> بأن عجز الجرد المذكور أعلاه بقيمة <b>${num(d.amount)} ج.م</b> سُجّل عليّ جزاءً يُخصم مرة واحدة من مرتب الشهر.`;
  return `<div class="cdoc">
<header><div><h1>سند عجز جرد — ${adv ? "سلفة بأقساط" : "جزاء مرة واحدة"}</h1><div class="muted">${esc(company)}</div></div>
<div class="who">رقم السند: <b dir="ltr">${esc(d.doc)}</b><br>التاريخ: <span dir="ltr">${esc(dayText(d.day))}</span><br>رقم تسوية الجرد: <span dir="ltr">${esc(d.entry)}</span></div></header>
<div class="facts"><div>الموظف<b>${esc(d.employee)}</b></div><div>الفرع<b>${esc(d.branch)}</b></div><div>المبلغ<b>${num(d.amount)} ج.م</b></div></div>
<table><thead><tr><th>الكود</th><th>الصنف</th><th class="n">العجز</th><th class="n">تكلفة القطعة</th><th class="n">القيمة</th></tr></thead>
<tbody>${rows}<tr class="t"><td colspan="4">الإجمالي</td><td class="n">${num(d.amount)}</td></tr></tbody></table>
<div class="say">${say}</div>
${d.status === "cancelled" ? `<div class="cancel">هذا السند ملغى (عُدِّل الجرد أو أُلغي)</div>` : ""}
<div class="sign"><span>توقيع الموظف</span><span>مدير الفرع</span><span>صاحب الشركة</span></div>
</div>`;
}

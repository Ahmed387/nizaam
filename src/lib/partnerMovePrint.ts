/**
 * «طباعة إيصال» of ONE partner movement (owner 2026-11-30, the actions column of «حركات الشركاء»).
 * Example: «الحاج ناصر ايوب — سحب قبل السيستم (من رأس المال) — 1,960,000 — 01/01/2026 — شغال».
 */
import { formatEGP } from "@/lib/format";
import { moveLabel, moveStatusText, txSign, type PartnerMovement } from "@/lib/partners";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

export function partnerMoveReceiptHtml(m: PartnerMovement, partner: string, place: string): string {
  const row = (k: string, v: string) => `<tr><th style="width:32%">${esc(k)}</th><td>${v}</td></tr>`;
  const sign = txSign(m.type) < 0 ? "−" : "+";
  return `<h2>إيصال حركة شريك</h2>
    <${"table"}>
      ${row("الشريك", esc(partner))}
      ${row("الحركة", esc(moveLabel(m)))}
      ${row("المبلغ", `<b>${sign}${esc(formatEGP(Number(m.amount)))}</b>`)}
      ${row("التاريخ", esc(m.date))}
      ${row("الفرع / الوعاء", esc(place))}
      ${row("البيان", esc(m.description ?? "—"))}
      ${row("الحالة", esc(m.void || m.replaces ? moveStatusText(m) : "شغال"))}
    </${"table"}>
    <p style="margin-top:28px;display:flex;justify-content:space-between"><span>توقيع الشريك: ..................</span><span>توقيع المسؤول: ..................</span></p>`;
}

export async function printPartnerMove(m: PartnerMovement, partner: string, place: string) {
  const { printHtml } = await import("@/lib/export");
  printHtml(`إيصال ${moveLabel(m)} — ${partner}`, partnerMoveReceiptHtml(m, partner, place));
}

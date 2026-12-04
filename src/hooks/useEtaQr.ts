/**
 * 0326: the tax-system QR of a sale / return receipt once it reached the system (status submitted / valid).
 * Empty while the receipt waits, was declined, or the company does not issue receipts — nothing is printed then.
 */
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { supabase } from "@/integrations/supabase/client";
import { receiptQr } from "@/lib/etaIssue";

export function etaQrText(d: any): string | null {
  if (!d || !d.uuid || !d.rin) return null;
  if (!["submitted", "valid"].includes(d.status)) return null;
  if (d.kind !== "receipt" && d.kind !== "return_receipt") return null;
  const total = Number(d.total ?? d.amount ?? 0);
  return receiptQr(d.env ?? "prod", d.uuid, d.issued_at, total, d.rin);
}

export function useEtaQr(sourceTable: "invoices" | "returns", id: string | null | undefined): string | null {
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setQr(null);
    if (!id) return;
    (supabase.rpc as any)("eta_doc_status", { p_source_table: sourceTable, p_source_id: id }).then(async (r: any) => {
      const text = r.error ? null : etaQrText(r.data);
      if (!text || !live) return;
      try { const url = await QRCode.toDataURL(text, { width: 160, margin: 1 }); if (live) setQr(url); } catch { /* no QR */ }
    });
    return () => { live = false; };
  }, [sourceTable, id]);
  return qr;
}

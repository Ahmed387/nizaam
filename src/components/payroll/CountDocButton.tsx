/** «سند عجز جرد» (0379): print the document of an advance / penalty a count put on an employee */
import { useState } from "react";
import { toast } from "sonner";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useReceiptSettings } from "@/components/ThermalReceiptPrint";
import { printHtml } from "@/lib/export";
import { COUNT_DOC_CSS, countDocHtml, fetchCountDoc } from "@/lib/countDoc";

export function CountDocButton({ doc }: { doc: string }) {
  const company = (useReceiptSettings() as any)?.company?.name ?? "";
  const [busy, setBusy] = useState(false);
  const print = async () => {
    setBusy(true);
    try { const d = await fetchCountDoc(doc); printHtml(`سند ${doc}`, `<style>${COUNT_DOC_CSS}</style>${countDocHtml(d, company)}`); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" disabled={busy} onClick={print}
      title="طباعة سند عجز الجرد" data-label={`طباعة السند ${doc}`} data-testid={`count-doc-${doc}`}>
      <Printer className="h-3.5 w-3.5" /> سند {doc}
    </Button>
  );
}

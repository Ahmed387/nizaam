import { useState } from "react";
import { Eye, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { printSlip, type SlipLine } from "@/lib/slipPrint";

/**
 * «عرض» + «طباعة A4» + «طباعة 80مم» for a till row that is not a voucher (transfers between branches / vessels, vessel
 * counts — owner 2026-11-28). The row's «⋮» lists them like any other row button.
 */
export function SlipActions({ title, lines, testId, onView }: { title: string; lines: SlipLine[]; testId?: string; /** the page's own details dialog, when it has one */ onView?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" className="h-8 w-8 p-0" title="عرض" data-testid={testId ? `${testId}-view` : undefined} onClick={() => (onView ? onView() : setOpen(true))}><Eye className="w-4 h-4" /></Button>
      <Button size="sm" variant="ghost" className="h-8 w-8 p-0" title="طباعة A4" onClick={() => printSlip(title, lines, "a4")}><Printer className="w-4 h-4" /></Button>
      <Button size="sm" variant="ghost" className="h-8 w-8 p-0" title="طباعة 80مم" onClick={() => printSlip(title, lines, "80mm")}><Printer className="w-3.5 h-3.5" /></Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
          <dl className="divide-y text-sm" data-testid={testId ? `${testId}-details` : undefined}>
            {lines.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 py-1.5"><dt className="text-muted-foreground">{k}</dt><dd className="font-semibold text-left tabular-nums">{v || "—"}</dd></div>
            ))}
          </dl>
          <div className="flex gap-2 pt-2">
            <Button variant="outline" onClick={() => printSlip(title, lines, "a4")}><Printer className="w-4 h-4 ml-1" /> طباعة A4</Button>
            <Button variant="outline" onClick={() => printSlip(title, lines, "80mm")}><Printer className="w-4 h-4 ml-1" /> طباعة 80مم</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

import { useRef, useState } from "react";
import { FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { exportShownExcel, exportShownPdf } from "@/lib/tableExport";

/**
 * Excel + PDF for a filter that is NOT the unified document filter (log pages, contacts, …) — same look as the buttons
 * inside UnifiedDocumentFilters. `excel` / `pdf` = the page's own full-list exporters; without them the table below the
 * buttons is exported as shown.
 */
export function FilterExportButtons({ title, excel, pdf }: { title: string; excel?: false | (() => unknown); pdf?: false | (() => unknown) }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [busy, setBusy] = useState(false);
  const run = async (kind: "excel" | "pdf") => {
    const own = (kind === "excel" ? excel : pdf) || undefined;
    setBusy(true);
    try {
      if (own) await own();
      else if (!ref.current || !(kind === "excel" ? exportShownExcel : exportShownPdf)(ref.current as unknown as HTMLFormElement, title)) toast.error("لا توجد صفوف ظاهرة للتصدير");
    } catch (e: any) { toast.error(e?.message ?? "تعذر التصدير"); }
    finally { setBusy(false); }
  };
  return (
    <span ref={ref} className="inline-flex items-center gap-2" data-filter-exports>
      {excel !== false && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run("excel")} data-testid="uf-export-excel"
        className="h-9 gap-1.5 rounded-full px-4 border-success/50 bg-success/10 text-success hover:bg-success/20">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />} Excel
      </Button>}
      {pdf !== false && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run("pdf")} data-testid="uf-export-pdf"
        className="h-9 gap-1.5 rounded-full px-4 border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />} PDF
      </Button>}
    </span>
  );
}

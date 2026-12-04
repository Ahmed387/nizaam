import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { exportElementToPdf } from "@/lib/inventoryPdf";

/**
 * «PDF» from a create screen (owner design 2026-12-04): the screen saves, then opens the document with `?pdf=1`;
 * once the document is on screen (`ready`) its print area becomes an A4 file download, and the flag is dropped so a
 * reload does not download again.
 */
export function usePdfParam(ready: boolean, filename: string, elementId = "invoice-print-area") {
  const [params, setParams] = useSearchParams();
  const done = useRef(false);
  useEffect(() => {
    if (params.get("pdf") !== "1" || done.current || !ready) return;
    done.current = true;
    const t = setTimeout(async () => {
      const el = document.getElementById(elementId);
      try {
        if (el) await exportElementToPdf(el, { filename, sessionId: "" });
      } catch (e: any) { toast.error(e?.message ?? "تعذر إنشاء ملف PDF"); }
      const next = new URLSearchParams(params); next.delete("pdf"); setParams(next, { replace: true });
    }, 900);
    return () => clearTimeout(t);
  }, [params, ready, filename, elementId, setParams]);
}

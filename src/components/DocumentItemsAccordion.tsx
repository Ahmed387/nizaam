import { AlertCircle, PackageOpen, RefreshCw } from "lucide-react";
import { ItemsSubTable } from "@/components/items/ItemsSubTable";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { formatEGP } from "@/lib/format";
import { useDocLines } from "@/hooks/useDocLines";
import { cn } from "@/lib/utils";

type AccordionDocType = "purchase" | "sale_return" | "purchase_return";

interface DocumentItemsAccordionProps {
  docType: AccordionDocType;
  tenantId: string;
  branchId: string;
  docId: string;
  expanded: boolean;
}

/**
 * Shared visual identity with InvoiceItemsAccordion (inset card, RTL accent border,
 * contrasting sub-header, badges, summary bar) — presentation only, zero data mutation.
 */
const CONFIG: Record<AccordionDocType, {
  hookType: "shipment" | "sale_return" | "purchase_return";
  unitPriceLabel: string | null;
  amountLabel: string;
  totalLabel: string;
  entityLabel: string;
  showDiscount: boolean;
}> = {
  purchase: {
    hookType: "shipment",
    unitPriceLabel: "سعر التكلفة",
    amountLabel: "الإجمالي",
    totalLabel: "إجمالي البضاعة",
    entityLabel: "فاتورة الشراء",
    showDiscount: true,
  },
  sale_return: {
    hookType: "sale_return",
    unitPriceLabel: null,
    amountLabel: "قيمة المرتجع",
    totalLabel: "إجمالي المسترد",
    entityLabel: "مرتجع البيع",
    showDiscount: false,
  },
  purchase_return: {
    hookType: "purchase_return",
    unitPriceLabel: "سعر الوحدة",
    amountLabel: "الإجمالي",
    totalLabel: "إجمالي المرتجع",
    entityLabel: "مرتجع الشراء",
    showDiscount: false,
  },
};

export function DocumentItemsAccordion({ docType, tenantId, branchId, docId, expanded }: DocumentItemsAccordionProps) {
  const cfg = CONFIG[docType];
  const { data: items = [], isLoading, isError, error, refetch, isFetching } = useDocLines(docType, docId, expanded);

  const totalQuantity = items.reduce((sum, item) => sum + Number(item.qty || 0), 0);
  const totalAmount = items.reduce((sum, item) => sum + Number(item.total || 0), 0);

  const Container = ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <div
      className={cn(
        "mx-4 my-2 rounded-xl border border-slate-200/80 bg-slate-100/90 shadow-sm dark:border-slate-800/80 dark:bg-slate-900/80",
        "border-r-4 border-r-blue-600 dark:border-r-blue-500",
        className,
      )}
    >
      {children}
    </div>
  );

  if (isLoading) {
    return (
      <Container className="p-4" aria-label={`جارٍ تحميل أصناف ${cfg.entityLabel}`}>
        <Skeleton className="h-9 w-full" />
        <Skeleton className="mt-2 h-9 w-full" />
      </Container>
    );
  }

  if (isError) {
    return (
      <Container>
        <div className="flex flex-wrap items-center justify-center gap-3 p-5 text-sm text-destructive">
          <AlertCircle className="h-4 w-4" />
          <span>{error instanceof Error ? error.message : `تعذر تحميل أصناف ${cfg.entityLabel}`}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={`ml-1 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} /> إعادة المحاولة
          </Button>
        </div>
      </Container>
    );
  }

  if (!items.length) {
    return (
      <Container>
        <div className="flex items-center justify-center gap-2 p-5 text-sm text-muted-foreground">
          <PackageOpen className="h-4 w-4" /> لا توجد أصناف مسجلة لهذا المستند
        </div>
      </Container>
    );
  }

  return (
    <Container>
      <div className="overflow-x-auto p-3 md:p-4">
        <ItemsSubTable lines={items} title={`أصناف ${cfg.entityLabel}`} withProfit={docType === "sale_return"} />
      </div>

      {/* Summary highlight bar */}
      <div className="rounded-b-xl border-t border-slate-200/80 bg-gradient-to-l from-blue-600/10 to-slate-200/60 p-3 dark:border-slate-800/80 dark:from-blue-600/15 dark:to-slate-800/60">
        <div className="flex flex-wrap items-center justify-end gap-4 text-sm">
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">عدد الأصناف:</span>
            <Badge variant="secondary" className="font-bold">
              {items.length}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">إجمالي القطع:</span>
            <Badge variant="secondary" className="font-bold">
              {totalQuantity}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{cfg.totalLabel}:</span>
            <span className="font-extrabold text-foreground">{formatEGP(totalAmount)}</span>
          </div>
        </div>
      </div>
    </Container>
  );
}

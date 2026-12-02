import { AlertCircle, PackageOpen, RefreshCw } from "lucide-react";
import { ItemsSubTable } from "@/components/items/ItemsSubTable";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { formatEGP } from "@/lib/format";
import { useDocLines } from "@/hooks/useDocLines";
import { cn } from "@/lib/utils";

interface InvoiceItemsAccordionProps {
  tenantId: string;
  branchId: string;
  invoiceId: string;
  expanded: boolean;
}

export function InvoiceItemsAccordion({ tenantId, branchId, invoiceId, expanded }: InvoiceItemsAccordionProps) {
  const { data: items = [], isLoading, isError, error, refetch, isFetching } = useDocLines("sale", invoiceId, expanded);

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
      <Container className="p-4" aria-label="جارٍ تحميل أصناف الفاتورة">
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
          <span>{error instanceof Error ? error.message : "تعذر تحميل أصناف الفاتورة"}</span>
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
          <PackageOpen className="h-4 w-4" /> لا توجد أصناف مسجلة لهذه الفاتورة
        </div>
      </Container>
    );
  }

  return (
    <Container>
      <div className="overflow-x-auto p-3 md:p-4">
        <ItemsSubTable lines={items} title="أصناف فاتورة بيع" />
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
            <span className="text-muted-foreground">إجمالي البضاعة:</span>
            <span className="font-extrabold text-foreground">{formatEGP(totalAmount)}</span>
          </div>
        </div>
      </div>
    </Container>
  );
}

import { useMemo, useState } from "react";
import { Printer, FileSpreadsheet } from "lucide-react";
import { PermTable } from "@/components/PermTable";
import { useAuth } from "@/contexts/AuthContext";
import { autoPartId, useCurrentPermPage, usePermCustomize } from "@/contexts/PermCustomize";
import { partKey } from "@/lib/permissionCatalog";
import { useCanViewNetProfit } from "@/lib/netProfitAccess";
import { formatEGP } from "@/lib/format";
import { exportToExcel, printReport } from "@/lib/export";
import { sheetHtml, sheetRows } from "@/lib/tableExport";
import { buildSheet, sumSelected, SUB_COL_LABEL, SubColId, SubLine } from "@/lib/subTableLines";
import { cn } from "@/lib/utils";

interface Props {
  lines: SubLine[];
  /** title of the print / Excel file */
  title: string;
  /** the profit column exists at all for this kind of document (sale / sale return) */
  withProfit?: boolean;
  /** «الكمية المتاحة بعد» — only for operations that really happened (not for the pickers) */
  withAfter?: boolean;
  /** small text (pickers) */
  compact?: boolean;
  className?: string;
}

/**
 * The sub-table under an expandable document row — the same eight columns everywhere (owner 2026-12-02):
 * # | تحديد | الصنف / المنتج | الكمية | سعر البيع بعد الخصم | تكلفة القطعة وقت البيع | الربح | الكمية المتاحة بعد | السعر | الإجمالي.
 * (the two price columns, owner 2026-12-10, go with the profit: same permission, same «—» for purchases)
 * - the profit column is REMOVED (table, print, Excel, selection total) for a person without «net_profit.view»;
 * - every column header gets the eye of «افتح الصفحة وظبطها» through PermTable (the owner hides a column per person);
 * - ticked lines → print / Excel / sum of the ticked; nothing ticked → print / Excel of all lines.
 */
export function ItemsSubTable({ lines, title, withProfit = true, withAfter = true, compact = false, className }: Props) {
  const canProfit = useCanViewNetProfit();
  const { can } = useAuth();
  const page = useCurrentPermPage();
  const cust = usePermCustomize();
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const showProfit = withProfit && canProfit;
  const cols: SubColId[] = useMemo(
    () => ["idx", "sel", "name", "qty", ...(showProfit ? (["net", "cost", "profit"] as SubColId[]) : []), ...(withAfter ? (["after"] as SubColId[]) : []), "price", "total"],
    [showProfit, withAfter],
  );

  // a column the owner hid for this person is also left out of the print / Excel (same key PermTable uses)
  const colShown = (c: SubColId) => {
    if (!page || cust.active) return true;
    return can(partKey(page, autoPartId("col", SUB_COL_LABEL[c])));
  };
  const outCols = cols.filter(colShown);

  const allOn = lines.length > 0 && picked.size === lines.length;
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const sum = sumSelected(lines, picked, showProfit && colShown("profit"));
  const sheet = () => buildSheet(lines, picked, outCols);
  const cell = compact ? "p-1.5" : "p-2";

  const doPrint = () => {
    const s = sheet();
    printReport(title, `<h1>${title}</h1><div class="meta">${s.rows.length} صنف${picked.size ? " — المحدد فقط" : ""}</div>${sheetHtml(s)}`, { landscape: s.headers.length > 6 });
  };
  const doExcel = () => exportToExcel(title, [{ name: title, rows: sheetRows(sheet()) }]);

  return (
    <div className={cn("space-y-2", className)} onClick={(e) => e.stopPropagation()}>
      <PermTable noFilter className={cn("w-full border border-border/60 rounded-md overflow-hidden", compact ? "text-xs" : "text-sm")}>
        <thead className="bg-surface-2">
          <tr>
            <th className={cn(cell, "w-10 text-center")}>#</th>
            <th className={cn(cell, "w-16 text-center")}>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input type="checkbox" aria-label="تحديد الكل" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(lines.map((l) => l.id)))} />
                <span>تحديد</span>
              </label>
            </th>
            <th className={cn(cell, "text-right")}>{SUB_COL_LABEL.name}</th>
            <th className={cn(cell, "text-center")}>{SUB_COL_LABEL.qty}</th>
            {showProfit && <th className={cn(cell, "text-center")}>{SUB_COL_LABEL.net}</th>}
            {showProfit && <th className={cn(cell, "text-center")}>{SUB_COL_LABEL.cost}</th>}
            {showProfit && <th className={cn(cell, "text-center")}>{SUB_COL_LABEL.profit}</th>}
            {withAfter && <th className={cn(cell, "text-center")}>{SUB_COL_LABEL.after}</th>}
            <th className={cn(cell, "text-center")}>{SUB_COL_LABEL.price}</th>
            <th className={cn(cell, "text-center")}>{SUB_COL_LABEL.total}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={l.id} className={cn("border-t border-border/40 bg-card", picked.has(l.id) && "bg-primary/5")}>
              <td className={cn(cell, "text-center text-muted-foreground tabular-nums")}>{i + 1}</td>
              <td className={cn(cell, "text-center")}>
                <input type="checkbox" aria-label={`تحديد ${l.name}`} checked={picked.has(l.id)} onChange={() => toggle(l.id)} />
              </td>
              <td className={cn(cell, "text-right")}>
                <div>{l.name}</div>
                {l.attrs && <div className="text-xs text-muted-foreground">{l.attrs}</div>}
              </td>
              <td className={cn(cell, "text-center tabular-nums")}>{l.qty}</td>
              {showProfit && <td className={cn(cell, "text-center tabular-nums")} dir="ltr">{l.net == null ? "—" : formatEGP(l.net)}</td>}
              {showProfit && <td className={cn(cell, "text-center tabular-nums")} dir="ltr">{l.unitCost == null ? "—" : formatEGP(l.unitCost)}</td>}
              {showProfit && (
                <td className={cn(cell, "text-center tabular-nums", l.profit != null && (l.profit < 0 ? "text-destructive" : "text-emerald-600"))} dir="ltr">
                  {l.profit == null ? "—" : formatEGP(l.profit)}
                </td>
              )}
              {withAfter && <td className={cn(cell, "text-center tabular-nums")}>{l.after == null ? "—" : l.after}</td>}
              <td className={cn(cell, "text-center tabular-nums")}>{l.price == null ? "—" : formatEGP(l.price)}</td>
              <td className={cn(cell, "text-center tabular-nums font-semibold")}>{formatEGP(l.total)}</td>
            </tr>
          ))}
        </tbody>
      </PermTable>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {picked.size > 0 ? (
          <span data-testid="sub-sum" className="font-medium">
            المحدد: {sum.count} — الكمية {sum.qty} — الإجمالي {formatEGP(sum.total)}{sum.profit != null && ` — الربح ${formatEGP(sum.profit)}`}
          </span>
        ) : (
          <span className="text-muted-foreground">حدّد صنفًا أو أكثر للطباعة أو التصدير أو جمع المحدد — ومن غير تحديد يُطبع ويُصدَّر الكل</span>
        )}
        <span className="ms-auto inline-flex items-center gap-2 print:hidden">
          <button type="button" onClick={doPrint} title="يفتح الطباعة — اختر «حفظ كـ PDF» لملف PDF" className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-accent"><Printer className="w-3.5 h-3.5" aria-hidden="true" />طباعة / PDF</button>
          <button type="button" onClick={doExcel} className="inline-flex items-center gap-1 rounded border px-2 py-1 hover:bg-accent"><FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />تصدير Excel</button>
        </span>
      </div>
    </div>
  );
}

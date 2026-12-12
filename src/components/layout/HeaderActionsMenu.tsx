import type { ReactNode } from "react";
import { MoreVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PermButton, useButtonShown, usePermCustomize } from "@/contexts/PermCustomize";

export interface HeaderAction {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /** false = not shown (permission / page part) */
  show?: boolean;
}

/**
 * ⋮ «الإجراءات» next to the page's main button (owner 2026-11-30, PDF items 2–4): the less used page actions
 * (Excel / PDF, the archive, «أرصدة مدين / دائن», barcodes, import) live in one menu. Nothing when no item is shown.
 * Each item keeps the per-person switch it had as a header button (owner 2026-10-25, key = its text): an item hidden
 * for the person is not listed; in «افتح الصفحة واضبطها» the items show as buttons, each with its «ظاهر / مخفي».
 */
export function HeaderActionsMenu({ items, label = "الإجراءات", testId }: { items: HeaderAction[]; label?: string; testId?: string }) {
  const { active, preview } = usePermCustomize();
  const shownTo = useButtonShown();
  const shown = items.filter((i) => i.show !== false && shownTo(i.label));
  if (!shown.length) return null;
  if (active && !preview) {
    return (
      <div className="flex flex-wrap gap-2" data-testid={testId ?? "header-actions"}>
        {shown.map((i) => (
          <PermButton key={i.label} label={i.label}>
            <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={i.disabled} onClick={() => i.onClick()}>
              {i.icon}
              <span>{i.label}</span>
            </Button>
          </PermButton>
        ))}
      </div>
    );
  }
  return (
    <DropdownMenu dir="rtl">
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5" data-testid={testId ?? "header-actions"}>
          <MoreVertical className="w-4 h-4" strokeWidth={3} /> {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[12rem]">
        {shown.map((i) => (
          <DropdownMenuItem key={i.label} disabled={i.disabled} onSelect={() => i.onClick()} className="gap-2 cursor-pointer">
            {i.icon}
            <span>{i.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

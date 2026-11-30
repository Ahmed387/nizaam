import type { ReactNode } from "react";
import { MoreVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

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
 */
export function HeaderActionsMenu({ items, label = "الإجراءات", testId }: { items: HeaderAction[]; label?: string; testId?: string }) {
  const shown = items.filter((i) => i.show !== false);
  if (!shown.length) return null;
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

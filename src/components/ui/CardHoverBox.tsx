import type { ReactNode } from "react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import type { MetricHintProps } from "@/components/ui/MetricHint";

/**
 * KPI card hover box (owner 2026-11-29): resting the mouse on a card shows a small box with its name, its value and
 * what it means (meaning · source · formula) — instead of the ⓘ icon, which stays only on touch screens.
 */
export function CardHoverBox({ label, value, hint, children }: { label: string; value: ReactNode; hint?: MetricHintProps; children: ReactNode }) {
  if (!hint) return <>{children}</>;
  return (
    <HoverCard openDelay={250} closeDelay={80}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent dir="rtl" className="w-[min(20rem,calc(100vw-2rem))] space-y-2 p-3 text-right" data-card-hover="">
        <div className="text-sm font-bold">{label}</div>
        <div className="text-base font-extrabold tabular-nums" dir="ltr">{value}</div>
        <p className="text-xs leading-5 text-muted-foreground">{hint.meaning}</p>
        <p className="border-t pt-2 text-[11px] leading-5 text-muted-foreground"><b className="text-foreground">المصدر: </b>{hint.source}</p>
        <p className="rounded bg-muted px-2 py-1 text-[11px] font-semibold leading-5">{hint.formula}</p>
      </HoverCardContent>
    </HoverCard>
  );
}

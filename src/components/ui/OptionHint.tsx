import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuthMaybe } from "@/contexts/AuthContext";
import { useOptionHints } from "@/lib/optionHints";

/**
 * The (i) next to a choice (owner 2026-12-08): what the choice does and an example. Hidden when the owner switched
 * «شرح الاختيارات» off. A click opens it (works on a phone too) and never picks the choice it sits in.
 */
export function OptionHint({ title, text, example, testId }: { title: string; text: string; example?: string; testId?: string }) {
  // works inside and outside the app's AuthProvider (forms are also rendered alone in tests) — `useAuth` outside it
  // reloads the page, so a stand-alone browser harness looped forever
  const tenantId: string | null = (useAuthMaybe() as any)?.tenantId ?? null;
  const on = useOptionHints(tenantId);
  if (!on) return null;
  const stop = (e: React.SyntheticEvent) => { e.stopPropagation(); };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <span role="button" tabIndex={0} aria-label={`شرح: ${title}`} data-testid={testId ?? "option-hint"}
          onClick={stop} onPointerDown={stop} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); }}
          className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-primary align-middle hover:bg-primary/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
          <Info className="h-4 w-4" />
        </span>
      </PopoverTrigger>
      <PopoverContent dir="rtl" side="top" className="w-72 text-sm" onClick={stop} data-testid="option-hint-body">
        <div className="mb-1 font-bold">{title}</div>
        <p className="whitespace-pre-line leading-6 text-muted-foreground">{text}</p>
        {example && <p className="mt-2 rounded-md bg-muted/60 px-2 py-1.5 leading-6"><b>مثال:</b> {example}</p>}
      </PopoverContent>
    </Popover>
  );
}

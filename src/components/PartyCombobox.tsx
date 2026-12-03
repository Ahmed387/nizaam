import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatEGP } from "@/lib/format";
import { useAccountNet } from "@/components/contact/CurrentBalance";
import { netText, netTone } from "@/lib/netBalance";
import { searchMatch } from "@/lib/search";
import { useParams } from "react-router-dom";
import { ContactLookup } from "@/components/ContactLookup";

export type PartyType = "supplier" | "customer" | "employee";

interface Props {
  type: PartyType;
  value: string;
  onChange: (id: string, label?: string) => void;
  placeholder?: string;
  /** Defaults to the :id route param. */
  branchId?: string | null;
}

/** Searchable party picker with live balance badge. */
const isContactType = (t: string) => t === "customer" || t === "supplier";

export function PartyCombobox({ type, value, onChange, placeholder, branchId: branchIdProp }: Props) {
  const params = useParams<{ id: string }>();
  const branchId = branchIdProp ?? params.id ?? null;
  const isContact = type !== "employee";
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<{ id: string; name: string }[]>([]);
  const [bal, setBal] = useState<{ label: string; amount: number; tone: "good" | "bad" | "neutral" } | null>(null);

  // Employees only — contacts are searched server-side through ContactLookup.
  const loadItems = useCallback(async () => {
    if (type !== "employee") { setItems([]); return; }
    // stopped employees are not offered (owner 2026-12-03); one already on the voucher keeps its name
    const { data } = await supabase.from("employees").select("id, name").eq("is_active", true).order("name");
    const list = (data ?? []).map((d: any) => ({ id: d.id, name: d.name }));
    if (value && !list.some((x) => x.id === value)) {
      const { data: one } = await supabase.from("employees").select("id, name").eq("id", value).maybeSingle();
      if (one) list.push({ id: (one as any).id, name: `${(one as any).name} (موقوف)` });
    }
    setItems(list);
  }, [type, value]);

  useEffect(() => { loadItems(); }, [loadItems]);
  // realtime على الجداول الحقيقية (contacts / employees) + حدث محلي فوري بعد الإضافة
  useRealtimeRefresh(["employees"], loadItems);
  useEffect(() => {
    const h = () => loadItems();
    window.addEventListener("party:refresh", h);
    return () => window.removeEventListener("party:refresh", h);
  }, [loadItems]);


  // a customer / supplier: the account's ONE net balance (owner PDF 2.2 — «أحمد 316,269.95 مدين»); an employee: his advances
  const accountNet = useAccountNet(isContactType(type) ? value : null, branchId);
  useEffect(() => {
    if (!value || isContactType(type)) { setBal(null); return; }
    (async () => {
      try {
        const { data } = await supabase.from("advances" as any).select("remaining").eq("employee_id", value);
        const total = (data ?? []).reduce((s: number, r: any) => s + Number(r.remaining ?? 0), 0);
        setBal({ label: "سلف مستحقة على الموظف", amount: total, tone: total > 0 ? "bad" : "neutral" });
      } catch { setBal(null); }
    })();
  }, [value, type]);


  const selected = useMemo(() => items.find((i) => i.id === value), [items, value]);

  return (
    <div className="space-y-1.5">
      {isContact ? (
        <ContactLookup branchId={branchId} kind={type as "customer" | "supplier"} value={value} onChange={(id, c) => onChange(id, c?.name)} placeholder={placeholder ?? "— اختر —"} />
      ) : (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox" className="w-full justify-between font-normal">
            {selected ? selected.name : (placeholder ?? "— اختر —")}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
          <Command filter={(value, search) => (searchMatch(search, value) ? 1 : 0)}>
            <CommandInput placeholder="ابحث..." />
            <CommandList>
              <CommandEmpty>لا توجد نتائج</CommandEmpty>
              <CommandGroup>
                {items.map((it) => (
                  <CommandItem key={it.id} value={`${it.name} ${(it as any).phone ?? ""} ${it.id}`} onSelect={() => { onChange(it.id, it.name); setOpen(false); }}>
                    <Check className={cn("ml-2 h-4 w-4", value === it.id ? "opacity-100" : "opacity-0")} />
                    {it.name}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      )}
      {accountNet && value && (
        <div className="flex items-center gap-2 text-xs" data-testid="party-net">
          <span className="text-muted-foreground">الرصيد الحالي ({accountNet.scope}):</span>
          <span className={cn("font-bold tabular-nums", netTone(accountNet.net))}>{netText(accountNet.net)}</span>
        </div>
      )}
      {bal && value && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">{bal.label}</span>
          <Badge variant={bal.tone === "bad" ? "destructive" : bal.tone === "good" ? "default" : "secondary"}>
            {formatEGP(bal.amount)}
          </Badge>
        </div>
      )}
    </div>
  );
}

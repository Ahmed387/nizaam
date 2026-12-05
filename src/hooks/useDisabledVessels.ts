import { useEffect, useState } from "react";
import { loadAllPaymentMethods } from "@/lib/paymentMethods";
import { disabledVesselKeys, notInList } from "@/lib/disabledVessels";

/** the vessels switched off (owner 2026-12-05: gone from every screen but the reports) — keys + a PostgREST «not in» list */
export function useDisabledVessels(): { keys: string[]; notIn: string | null } {
  const [keys, setKeys] = useState<string[]>([]);
  useEffect(() => {
    let on = true;
    loadAllPaymentMethods().then((m) => { if (on) setKeys(disabledVesselKeys(m)); }).catch(() => {});
    return () => { on = false; };
  }, []);
  return { keys, notIn: notInList(keys) };
}

import { useCallback, useEffect, useState } from "react";
import { loadAllPaymentMethods, vesselName, type PaymentMethodOption } from "@/lib/paymentMethods";

/** The company's vessel names, for lists of payments: `name("vodafone")` → «محفظة إلكترونية» (or the name set in settings). */
export function useVesselNames(): (method: string | null | undefined) => string {
  const [options, setOptions] = useState<PaymentMethodOption[]>([]);
  useEffect(() => {
    let off = false;
    loadAllPaymentMethods().then((o) => { if (!off) setOptions(o); }).catch(() => {});
    return () => { off = true; };
  }, []);
  return useCallback((method) => vesselName(method, options), [options]);
}

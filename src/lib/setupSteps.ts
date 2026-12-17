/**
 * «جهّز شركتك» (owner 2026-12-17, migration 0402 `owner_setup_progress`): the company owner finishes every step himself.
 * The server says which steps apply and which are done; this file names them and says where each one is done.
 */
export interface SetupProgress {
  steps: { key: string; done: boolean }[];
  done: number;
  total: number;
  dismissed?: boolean | null;
  bot_ready?: boolean;
  group_linked?: boolean;
}

export const SETUP_STEPS: Record<string, { label: string; hint: string; to?: string }> = {
  owner: { label: "بياناتك (الاسم والموبايل)", hint: "للتواصل معك عند الحاجة", to: "/admin/settings?tab=owner" },
  telegram: { label: "ربط تليجرام", hint: "امسح رمز QR بهاتفك واضغط Start — ستصلك التقارير والمستندات تلقائيًا" },
  branches: { label: "أول فرع", hint: "أضف فروعك ومخازنك", to: "/admin/catalog?tab=branches" },
  users: { label: "الموظفين", hint: "أضف الكاشير والمدير وحدد صلاحياتهم", to: "/admin/settings?tab=user-permissions" },
  eta: { label: "الفاتورة الإلكترونية", hint: "اربط حساب الشركة على منظومة الضرائب", to: "/admin/settings?tab=eta" },
  first_doc: { label: "أول فاتورة", hint: "أنشئ أول فاتورة بيع من صفحة الفرع" },
};

/** the card shows while something is left and the owner did not hide it */
export function showSetupCard(p: SetupProgress | null): boolean {
  return !!p && !p.dismissed && p.total > 0 && p.done < p.total;
}

export function nextStep(p: SetupProgress): string | null {
  return p.steps.find((s) => !s.done)?.key ?? null;
}

export function setupPercent(p: SetupProgress): number {
  return p.total ? Math.round((p.done / p.total) * 100) : 100;
}

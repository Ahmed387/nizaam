import { waPhone } from "@/lib/whatsappShare";

/**
 * After a company is created (owner 2026-12-17 «س9 نفذ»): ONE WhatsApp message to its owner with the login address,
 * the email, the password and «كمّل جهّز شركتك» — so he finishes everything himself.
 */
export function welcomeText(p: { origin: string; company: string; email: string; password: string }): string {
  return [
    `أهلاً بيك في نظام «${p.company}» 👋`,
    "",
    `رابط الدخول: ${p.origin.replace(/\/+$/, "")}/login`,
    `البريد: ${p.email}`,
    `كلمة المرور: ${p.password}`,
    "",
    "بعد الدخول ستجد بطاقة «جهّز شركتك» في الصفحة الرئيسية:",
    "أكمل خطواتها (بياناتك، ربط تليجرام برمز QR، الفروع، الموظفين) وسيعمل كل شيء تلقائيًا.",
    "غيّر كلمة المرور بعد أول دخول.",
  ].join("\n");
}

export function welcomeWhatsappHref(p: { origin: string; company: string; email: string; password: string; phone?: string | null }): string {
  const to = waPhone(p.phone ?? null);
  return `https://wa.me/${to ?? ""}?text=${encodeURIComponent(welcomeText(p))}`;
}

-- 0322 — «زر مباشر» per vessel (owner design PDF 2026-12-04 «أتحكم فيها من الإعدادات ← طرق الدفع»).
-- On the four create screens «نقدي (الدرج)» and «آجل» are fixed buttons; a vessel switched on here is a button
-- next to them, every other one sits in «المزيد». NULL = not chosen yet: until a company marks any vessel the
-- screens show the first two transfer vessels as buttons (src/lib/invoiceScreen.ts splitVessels).
-- Display only: no money, balance, permission or report reads it.
ALTER TABLE public.transfer_fees ADD COLUMN IF NOT EXISTS show_as_button boolean;
COMMENT ON COLUMN public.transfer_fees.show_as_button IS
  'Invoice screens: true = a direct button next to نقدي / آجل, false = inside «المزيد», NULL = not chosen (first two are buttons)';

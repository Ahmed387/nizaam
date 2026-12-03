-- 0318 (owner 2026-12-03): a voucher can name a PARTNER as its party («سحب شركاء»).
-- Alone on purpose: a new enum value is usable only after its transaction commits, and 0319 uses it.
ALTER TYPE public.voucher_party_type ADD VALUE IF NOT EXISTS 'partner';

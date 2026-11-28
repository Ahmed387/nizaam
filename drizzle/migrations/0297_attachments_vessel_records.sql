-- 0297 (owner 2026-11-28): attachments on «تحويلات بين الأوعية» and «تسويات الأوعية» rows — a photo of the wallet's transfer
-- receipt, of the money that was counted. Only the allowed record types change; NOT applied yet (database access).
ALTER TABLE public.attachments DROP CONSTRAINT IF EXISTS attachments_record_type_check;
ALTER TABLE public.attachments ADD CONSTRAINT attachments_record_type_check CHECK (record_type = ANY (ARRAY[
  'voucher', 'invoice', 'shipment', 'sale_return', 'purchase_return', 'stock_transfer', 'inventory_adjustment',
  'personal_expense', 'treasury_transfer', 'quote', 'partner_transaction', 'vessel_transfer', 'vessel_count']));

-- 0308: indexes on foreign-key columns that had none (owner 2026-11-30 «طبق», found while preparing the 1-9 wipe).
-- Deleting a parent row made Postgres scan the whole child table once per row (journal_entries.reversed_by alone:
-- 19,000 deletes × 84,000 rows). No data changes.
CREATE INDEX IF NOT EXISTS journal_entries_reversed_by_idx ON public.journal_entries (reversed_by) WHERE reversed_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS money_movements_treasury_id_idx ON public.money_movements (treasury_id) WHERE treasury_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_transactions_related_voucher_id_idx ON public.partner_transactions (related_voucher_id) WHERE related_voucher_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_transactions_replaces_idx ON public.partner_transactions (replaces) WHERE replaces IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_transactions_replaced_by_idx ON public.partner_transactions (replaced_by) WHERE replaced_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS payment_transactions_voided_by_tx_id_idx ON public.payment_transactions (voided_by_tx_id) WHERE voided_by_tx_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS purchase_returns_shipment_id_idx ON public.purchase_returns (shipment_id);
CREATE INDEX IF NOT EXISTS sale_requests_invoice_id_idx ON public.sale_requests (invoice_id);
CREATE INDEX IF NOT EXISTS stock_shortages_invoice_id_idx ON public.stock_shortages (invoice_id);
CREATE INDEX IF NOT EXISTS stock_shortages_invoice_item_id_idx ON public.stock_shortages (invoice_item_id);
CREATE INDEX IF NOT EXISTS prior_year_returns_treasury_id_idx ON public.prior_year_returns (treasury_id) WHERE treasury_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prior_year_returns_deposit_voucher_id_idx ON public.prior_year_returns (deposit_voucher_id) WHERE deposit_voucher_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS partner_advances_treasury_id_idx ON public.partner_advances (treasury_id) WHERE treasury_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS shipments_kept_refund_treasury_id_idx ON public.shipments (kept_refund_treasury_id) WHERE kept_refund_treasury_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS voucher_category_changes_voucher_id_idx ON public.voucher_category_changes (voucher_id);
CREATE INDEX IF NOT EXISTS fiscal_periods_closing_entry_id_idx ON public.fiscal_periods (closing_entry_id) WHERE closing_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS profit_distributions_journal_entry_id_idx ON public.profit_distributions (journal_entry_id) WHERE journal_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS profit_distribution_lines_partner_transaction_id_idx ON public.profit_distribution_lines (partner_transaction_id) WHERE partner_transaction_id IS NOT NULL;

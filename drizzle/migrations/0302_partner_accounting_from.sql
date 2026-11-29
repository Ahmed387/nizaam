-- 0302 (owner 2026-11-29): «يتحاسب من إمتى» — the first day a partner's share of the profit counts.
-- Empty = from the partnership start (as before). «بداية الشراكة» stays the date the partnership began.
-- Example: partnership 2026-01-01, «يتحاسب من» 2026-03-01 → January and February profit is shared without him.
ALTER TABLE public.equity_partners ADD COLUMN IF NOT EXISTS accounting_start_date date;
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'equity_partners_accounting_after_start') THEN
    ALTER TABLE public.equity_partners ADD CONSTRAINT equity_partners_accounting_after_start
      CHECK (accounting_start_date IS NULL OR partnership_start_date IS NULL OR accounting_start_date >= partnership_start_date);
  END IF;
END $c$;
COMMENT ON COLUMN public.equity_partners.accounting_start_date IS '«يتحاسب من إمتى»: first day his profit share counts (NULL = partnership_start_date)';

DO $mig$
DECLARE d text; n text;
BEGIN
  -- save_partner: takes p->>'accounting_from'
  d := pg_get_functiondef('public.save_partner(jsonb)'::regprocedure); n := d;
  n := replace(n, 'partnership_start_date, notes, employee_id, role_kind,', 'partnership_start_date, accounting_start_date, notes, employee_id, role_kind,');
  n := replace(n, $s$coalesce(nullif(p->>'start_date', '')::date, public.cairo_today()), nullif(p->>'notes', ''), v_emp,$s$,
                  $s$coalesce(nullif(p->>'start_date', '')::date, public.cairo_today()), nullif(p->>'accounting_from', '')::date, nullif(p->>'notes', ''), v_emp,$s$);
  n := replace(n, $s$partnership_start_date = coalesce(nullif(p->>'start_date', '')::date, partnership_start_date),$s$,
                  $s$partnership_start_date = coalesce(nullif(p->>'start_date', '')::date, partnership_start_date),
      accounting_start_date = CASE WHEN p ? 'accounting_from' THEN nullif(p->>'accounting_from', '')::date ELSE accounting_start_date END,$s$);
  n := replace(n, $s$IF v_name IS NULL THEN RAISE EXCEPTION 'اكتب اسم الشريك'; END IF;$s$,
                  $s$IF v_name IS NULL THEN RAISE EXCEPTION 'اكتب اسم الشريك'; END IF;
  IF nullif(p->>'accounting_from', '') IS NOT NULL AND nullif(p->>'start_date', '') IS NOT NULL
     AND (p->>'accounting_from')::date < (p->>'start_date')::date THEN
    RAISE EXCEPTION '«يتحاسب من» مينفعش يبقى قبل بداية الشراكة';
  END IF;$s$);
  IF n = d OR (length(n) - length(d)) < 300 THEN RAISE EXCEPTION '0302: save_partner text not found'; END IF;
  EXECUTE n;

  -- the month's shares: he counts from «يتحاسب من» (or the start)
  d := pg_get_functiondef('public.partner_shares_for_month(uuid,date)'::regprocedure);
  n := replace(d, '(p.partnership_start_date IS NULL OR p.partnership_start_date <=',
                  '(coalesce(p.accounting_start_date, p.partnership_start_date) IS NULL OR coalesce(p.accounting_start_date, p.partnership_start_date) <=');
  IF n = d THEN RAISE EXCEPTION '0302: partner_shares_for_month text not found'; END IF;
  EXECUTE n;

  -- the partner's page / form get it back
  d := pg_get_functiondef('public.partner_cards(uuid)'::regprocedure);
  n := replace(d, $s$'start_date', p.partnership_start_date,$s$, $s$'start_date', p.partnership_start_date, 'accounting_from', p.accounting_start_date,$s$);
  IF n = d THEN RAISE EXCEPTION '0302: partner_cards text not found'; END IF;
  EXECUTE n;
END
$mig$;

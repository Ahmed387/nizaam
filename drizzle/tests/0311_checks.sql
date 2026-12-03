-- 0311 checks (rollback-only: always raises DRY). ONE call: helpers + migration 0311 (where marked) + the DO block.
create function pg_temp.pr(f date, t date) returns numeric language sql as $$
  select ((public.profit_statement_core('5316fbfe-b862-4c91-b48b-1d81c8aa5a71', f, t, null))->'total'->>'net_profit')::numeric $$;
create function pg_temp.books() returns text language sql as $$
  with t as (select '5316fbfe-b862-4c91-b48b-1d81c8aa5a71'::uuid id),
  till as (select tr.branch_id, sum(case when public.ledger_cash_account(tr.payment_method)='1100' then (case when tr.type='income' then tr.amount else -tr.amount end) else 0 end) c,
                  sum(case when public.ledger_cash_account(tr.payment_method)='1110' then (case when tr.type='income' then tr.amount else -tr.amount end) else 0 end) w
             from public.treasury tr, t where tr.tenant_id=t.id group by 1),
  gl as (select e.branch_id, sum(l.debit-l.credit) filter (where a.code='1100') g0, sum(l.debit-l.credit) filter (where a.code='1110') g1
           from public.journal_entry_lines l join public.journal_entries e on e.id=l.entry_id and e.status='posted' join public.chart_of_accounts a on a.id=l.account_id, t
          where e.tenant_id=t.id and a.code in ('1100','1110') group by 1)
  select concat('خزن≠دفاتر ', (select count(*) from till join gl using(branch_id) where abs(coalesce(g0,0)-c)>0.01 or abs(coalesce(g1,0)-w)>0.01)) $$;
create function pg_temp.vb(b uuid, m text) returns numeric language sql as $$ select public._vessel_balance(b, m, public.cairo_today()) $$;
-- number balance in a branch as the screens read it (vessel_account_balances), NULL account = «من غير حساب»
create function pg_temp.nb(b uuid, a uuid, m text) returns numeric language sql as $$
  select coalesce((select balance from public.vessel_account_balances(b) x where x.payment_method = m and x.vessel_account_id is not distinct from a), 0) $$;
create function pg_temp.co(a uuid) returns numeric language sql as $$ select balance from public.vessel_account_usage(array[a]) $$;
create function pg_temp.wal(b uuid) returns text language sql as $$ select public.get_branch_wallet_balances(b)::text $$;

-- >>> paste drizzle/migrations/0311_vessel_number_allocations.sql here <<<

do $dry$
declare t uuid := '5316fbfe-b862-4c91-b48b-1d81c8aa5a71'; owner uuid := '85c76e60-3d27-4a99-8cd7-c8f8b39d914a'; mgr uuid := '9aa41d69-13ef-41d8-a6ca-b6c722c95c62';
  sk uuid := '1329f6cc-a4a5-418c-9e91-cccd651b3142'; ab uuid := '7a9f9e1b-d6ae-47c0-9965-bf23d0d31213';
  n1 uuid := '944b468e-a6c9-45bc-bf71-7b9f40141a5d'; n2 uuid := '4830d903-00ed-4a79-b64a-fec7cc465bb2'; n3 uuid := '94a0d0cf-a1ad-4305-b1f4-37e14c619dc0';
  ip uuid := '2f5df077-c1ee-45d0-a7d7-ebe94eb86768'; sh uuid := 'f2b47364-4837-4e1b-84b0-e39f78940d59';
  o text := ''; r jsonb; b jsonb; sys numeric; sys2 numeric; sys3 numeric; w0 text; p0 numeric; p1 numeric; d0 date := date_trunc('month', cairo_today())::date;
begin
  create temp table _seq on commit drop as select schemaname, sequencename, last_value from pg_sequences where schemaname='public' and last_value is not null;
  SET CONSTRAINTS ALL IMMEDIATE;
  perform set_config('request.jwt.claims', json_build_object('sub',owner,'role','authenticated')::text, true);
  o := concat(o, E'\nقبل: ', pg_temp.books());
  sys := pg_temp.vb(sk, 'vodafone'); w0 := pg_temp.wal(sk); p0 := pg_temp.pr(d0, cairo_today());
  o := concat(o, E'\nC0 فودافون سكة في السيستم ', sys, ' — من غير حساب ', pg_temp.nb(sk, null, 'vodafone'), ' — رقم1 ', pg_temp.nb(sk, n1, 'vodafone'));
  -- C1 board
  b := vessel_allocation_board();
  o := concat(o, E'\nC1 الشاشة: فروع ', jsonb_array_length(b->'branches'), ' — ',
    (select string_agg(x->>'name' || ':' || jsonb_array_length(x->'vessels'), '، ') from jsonb_array_elements(b->'branches') x),
    ' — فودافون سكة: ', (select v->>'system' || ' / أرقام ' || jsonb_array_length(v->'numbers') from jsonb_array_elements(b->'branches') x, jsonb_array_elements(x->'vessels') v
                         where (x->>'id')::uuid = sk and v->>'method' = 'vodafone'));
  -- C2 exact split
  r := save_vessel_allocation(sk, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', 120000), jsonb_build_object('id', n2, 'target', 50000),
                                                                jsonb_build_object('id', n3, 'target', sys - 170000)));
  o := concat(o, E'\nC2 توزيع مطابق ', r->>'number', ' فرق ', r->>'difference', ' تسوية؟ ', coalesce(r->>'count_number', 'لا'),
    ' | رقم1 ', pg_temp.nb(sk, n1, 'vodafone'), ' رقم2 ', pg_temp.nb(sk, n2, 'vodafone'), ' رقم3 ', pg_temp.nb(sk, n3, 'vodafone'),
    ' من غير حساب ', pg_temp.nb(sk, null, 'vodafone'), ' | الوعاء ', pg_temp.vb(sk, 'vodafone'), ' (', pg_temp.vb(sk, 'vodafone') = sys, ')',
    ' | المحافظ زي ما هي؟ ', pg_temp.wal(sk) = w0, ' | الربح زي ما هو؟ ', pg_temp.pr(d0, cairo_today()) = p0, ' | ', pg_temp.books(),
    ' | رقم1 في الشركة ', pg_temp.co(n1));
  -- C3 another branch's share of the same number
  sys2 := pg_temp.vb(ab, 'vodafone');
  r := save_vessel_allocation(ab, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', 30000), jsonb_build_object('id', n2, 'target', sys2 - 30000)));
  o := concat(o, E'\nC3 عبدالمنعم: رقم1 ', pg_temp.nb(ab, n1, 'vodafone'), ' — رقم1 في سكة لسه ', pg_temp.nb(sk, n1, 'vodafone'),
    ' — رقم1 في الشركة ', pg_temp.co(n1), ' (=150000؟ ', pg_temp.co(n1) = 150000, ') فرق ', r->>'difference');
  -- C4 re-split: n1 → 100000, n2 → 70000 (n3 untouched keeps its balance)
  r := save_vessel_allocation(sk, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', 100000), jsonb_build_object('id', n2, 'target', 70000)));
  o := concat(o, E'\nC4 إعادة توزيع: رقم1 ', pg_temp.nb(sk, n1, 'vodafone'), ' رقم2 ', pg_temp.nb(sk, n2, 'vodafone'), ' رقم3 ', pg_temp.nb(sk, n3, 'vodafone'),
    ' من غير حساب ', pg_temp.nb(sk, null, 'vodafone'), ' فرق ', r->>'difference',
    ' سطور: ', (select string_agg(before_balance || '→' || target, '، ') from vessel_allocation_lines where allocation_id = (r->>'id')::uuid));
  -- C5 shortage 1,000 in شلبى (positive till), without / with a treatment; سكة's whole till is below zero (guard check_treasury_balance)
  sys3 := pg_temp.vb(sh, 'vodafone');
  begin
    perform save_vessel_allocation(sh, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', sys3 - 1000)));
    o := concat(o, E'\nC5a عجز من غير اختيار اتقبل!!');
  exception when others then o := concat(o, E'\nC5a عجز 1,000 من غير اختيار: ', left(sqlerrm, 70)); end;
  p1 := pg_temp.pr(d0, cairo_today());
  r := save_vessel_allocation(sh, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', sys3 - 1000)), 'loss', null, 'تجربة');
  o := concat(o, E'\nC5b شلبى عجز على الشركة: تسوية ', r->>'count_number', ' فرق ', r->>'difference', ' | الوعاء ', pg_temp.vb(sh, 'vodafone'), ' = ', sys3 - 1000,
    ' | رقم1 ', pg_temp.nb(sh, n1, 'vodafone'), ' من غير حساب ', pg_temp.nb(sh, null, 'vodafone'),
    ' | الربح نقص ', p1 - pg_temp.pr(d0, cairo_today()), ' | ', pg_temp.books());
  p1 := pg_temp.pr(d0, cairo_today());
  r := save_vessel_allocation(sk, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', 101000)), 'gain', null, 'تجربة');
  o := concat(o, E'\nC5c سكة زيادة 1,000 ربح: تسوية ', r->>'count_number', ' فرق ', r->>'difference', ' | الوعاء ', pg_temp.vb(sk, 'vodafone'), ' = ', sys + 1000,
    ' | رقم1 ', pg_temp.nb(sk, n1, 'vodafone'), ' من غير حساب ', pg_temp.nb(sk, null, 'vodafone'),
    ' | الربح زاد ', pg_temp.pr(d0, cairo_today()) - p1, ' | ', pg_temp.books());
  begin perform save_vessel_allocation(sk, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', 100000)), 'loss', null, 'تجربة');
    o := concat(o, E'\nC5d عجز في سكة اتقبل'); exception when others then o := concat(o, E'\nC5d عجز في سكة (الخزنة كلها تحت الصفر): ', left(sqlerrm, 60)); end;
  -- C6 refusals
  begin perform save_vessel_allocation(sk, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', 101000)));
    o := concat(o, E'\nC6a مفيش تغيير اتقبل!!'); exception when others then o := concat(o, E'\nC6a مفيش تغيير: ', left(sqlerrm, 60)); end;
  begin perform save_vessel_allocation(sk, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', -5)));
    o := concat(o, E'\nC6b سالب اتقبل!!'); exception when others then o := concat(o, E'\nC6b سالب: ', left(sqlerrm, 60)); end;
  begin perform save_vessel_allocation(sk, 'vodafone', jsonb_build_array(jsonb_build_object('id', ip, 'target', 5)));
    o := concat(o, E'\nC6c رقم إنستاباي في فودافون اتقبل!!'); exception when others then o := concat(o, E'\nC6c رقم وعاء تاني: ', left(sqlerrm, 60)); end;
  begin perform save_vessel_allocation(sk, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', 5), jsonb_build_object('id', n1, 'target', 6)));
    o := concat(o, E'\nC6d متكرر اتقبل!!'); exception when others then o := concat(o, E'\nC6d متكرر: ', left(sqlerrm, 60)); end;
  begin perform save_vessel_allocation(sk, 'cash', jsonb_build_array(jsonb_build_object('id', n1, 'target', 5)));
    o := concat(o, E'\nC6e النقدية اتقبلت!!'); exception when others then o := concat(o, E'\nC6e النقدية: ', left(sqlerrm, 60)); end;
  -- C7 not the owner
  perform set_config('request.jwt.claims', json_build_object('sub',mgr,'role','authenticated')::text, true);
  begin perform save_vessel_allocation(sk, 'vodafone', jsonb_build_array(jsonb_build_object('id', n1, 'target', 1)));
    o := concat(o, E'\nC7a المدير اتقبل!!'); exception when others then o := concat(o, E'\nC7a المدير: ', left(sqlerrm, 60)); end;
  begin perform vessel_allocation_board(); o := concat(o, E'\nC7b المدير شاف الشاشة!!'); exception when others then o := concat(o, E'\nC7b شاشة المدير: ', left(sqlerrm, 60)); end;
  o := concat(o, E'\nC7c المدير يشوف رقم1 في سكة ', pg_temp.nb(sk, n1, 'vodafone'));
  perform set_config('request.jwt.claims', json_build_object('sub',owner,'role','authenticated')::text, true);
  -- C8 the board shows the history
  b := vessel_allocation_board();
  o := concat(o, E'\nC8 السجل: ', jsonb_array_length(b->'history'), ' — آخر واحد ', b->'history'->0->>'number', ' ', b->'history'->0->>'branch',
              ' تسوية ', coalesce(b->'history'->0->>'count_number', '—'));
  o := concat(o, E'\nبعد: ', pg_temp.books());
  perform setval(format('%I.%I', s2.schemaname, s2.sequencename), s2.last_value) from _seq s2;
  raise exception 'DRY %', o;
end $dry$;

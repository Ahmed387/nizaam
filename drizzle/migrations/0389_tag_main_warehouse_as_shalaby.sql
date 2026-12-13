-- 0389: link the contact «المخزن الرئيسي» (سكة's account for شلبى) to the شلبى branch.
-- Data only: balances and movements are untouched.
UPDATE public.contacts
   SET internal_branch_id = 'f2b47364-4837-4e1b-84b0-e39f78940d59'
 WHERE id = 'f409707e-e127-46f7-b53c-086e34c74a34'
   AND tenant_id = '5316fbfe-b862-4c91-b48b-1d81c8aa5a71'
   AND internal_branch_id IS NULL;

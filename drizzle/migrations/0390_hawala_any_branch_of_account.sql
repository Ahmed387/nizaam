-- 0390 (owner «نفذ» 2026-12-13, ONE hawala screen): an account is one account in every branch with its own balance per branch
-- (0206 / 0162), and the screen now asks «في أنهي فرع؟» for each account. `create_contact_transfer_x` refused a hawala between
-- two branches when the account's HOME branch was not the branch picked («ليس من حسابات الفرع المحوِّل / المحوَّل له») —
-- the same-branch door (`create_contact_transfer`) never had that rule. The two checks are dropped; nothing else changes
-- (request branch must still be one of the two, permission, approval by the other branch, dates, method, sides).
DO $mig$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO d FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname = 'public' AND p.proname = 'create_contact_transfer_x';
  n := replace(d, $a$  IF f.branch_id IS NOT NULL AND f.branch_id <> p_from_branch THEN RAISE EXCEPTION '«%» ليس من حسابات الفرع المحوِّل', f.name; END IF;
$a$, '');
  n := replace(n, $a$  IF t.branch_id IS NOT NULL AND t.branch_id <> p_to_branch THEN RAISE EXCEPTION '«%» ليس من حسابات الفرع المحوَّل له', t.name; END IF;
$a$, '');
  IF n = d OR position('ليس من حسابات الفرع' IN n) > 0 THEN RAISE EXCEPTION '0390: النص المطلوب لم يُوجد في create_contact_transfer_x'; END IF;
  EXECUTE n;
END $mig$;

-- 0382 (owner «طبق» 2026-12-13 03:24): the two سكة shifts of 13/12 follow the 0381 rule «دخلت الدرج دلوقتي؟ = آه».
-- Shift 127b1d26 (ا/محمود علاء ضيف, 13/12 01:28 → 03:04): during it he entered 12/12's IN48486 (19,450 cash), RV-8028 5,000,
-- RV-8030 150 and PV-9781…9784 (−570) = +24,030 cash with the date 12/12, so the drawer stayed 6,135, refused PV 9,000 at 02:41
-- and the owner's count of 30,165 showed +24,030 «over». Those seven till rows are stamped for that shift: its expected =
-- 6,135 + 24,030 = 30,165 = the count → no difference left (state 'none', the note kept in closing_settlement).
-- Shift ce672355 (open since 03:06 with 30,165): two more 12/12 documents entered in it are stamped for it — PV-9785 9,000
-- (الحاج مصطفى بدر, entered 03:07) and RV-8034 17,600 (فضل رمضان, entered 03:20) → its drawer = 30,165 − 9,000 + 17,600 − the
-- 11,600 sale return PV-9786 of 03:15 = 27,165 = the branch's cash in the books. Nothing else moves: no document, date, till
-- amount or entry.
DO $$
DECLARE n int; v_exp numeric;
BEGIN
  UPDATE public.treasury SET drawer_shift_id = '127b1d26-4d7d-4071-8e29-06298d36c7ea'
   WHERE id IN ('1987334d-1ee3-416d-a066-d63ecbc6ab17', '5bcd8790-8b0f-4c99-8d0a-26aa959693f3', 'e877eb4c-a18f-4a48-af4e-9067504d9729',
                '360b1b53-34a5-4349-b324-007e27182d67', '75bac020-ec04-4653-9580-f1055d8900cd', '32025341-942b-4951-9a6e-6066c20e0cf3',
                '3ca4ce3b-0da2-41cc-950c-a344a27d7ea0')
     AND drawer_shift_id IS NULL AND COALESCE(payment_method, 'cash') = 'cash';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 7 THEN RAISE EXCEPTION '0382: expected 7 rows of 12/12, found %', n; END IF;
  v_exp := round(6135 + public.shift_cash_movement('127b1d26-4d7d-4071-8e29-06298d36c7ea'), 2);
  IF v_exp <> 30165 THEN RAISE EXCEPTION '0382: shift 127b1d26 expected % (not 30,165)', v_exp; END IF;
  UPDATE public.cashier_shifts
     SET expected_cash = v_exp, variance = 0, closing_diff_state = 'none',
         closing_settlement = jsonb_build_object('explained', true, 'by_migration', '0382', 'at', now(),
           'note', 'الـ 24,030 = مستندات 12/12 اتسجلت في الوردية (IN48486، RV-8028، RV-8030، PV-9781…9784) — دخلت الدرج وقتها')
   WHERE id = '127b1d26-4d7d-4071-8e29-06298d36c7ea' AND closing_diff_state = 'open';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION '0382: shift 127b1d26 not open-difference any more'; END IF;

  UPDATE public.treasury SET drawer_shift_id = 'ce672355-2c72-44fb-a0b1-5e659099e05d'
   WHERE id IN ('6d52cbc1-7993-4a6a-830b-49451e71f06f', 'ea3c0a11-02ce-4f8c-bfd8-fe738a9e3a59') AND drawer_shift_id IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 2 THEN RAISE EXCEPTION '0382: PV-9785 / RV-8034 till rows not found (%)', n; END IF;
END $$;

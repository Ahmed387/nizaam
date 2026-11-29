# خطة: دمج الأصناف + قائمة ⋮ للعملاء والموردين (PDF v3، قرارات المالك 2026-11-28)

## قرارات المالك
- التكلفة: (أ) إعادة حساب التكلفة على التاريخ (`recost_product_sales` للكود الباقي من أول يوم). المعاينة تعرض فرق ربح كل شهر، والدمج يترفض لو هيلمس فترة مقفولة أو متوزّع أرباحها.
- الحد الأدنى للمخزون: (أ) قيمة واحدة لكل الفروع (قاعدة 0119)، تتكتب في المعاينة.
- الكود البديل: (ب) الكود القديم يتحط في `legacy_code` لو فاضية.
- التسويتين: (أ) للمالك بس، زي ما هي.
- «⋮»: الأزرار الموجودة جوه الصف / رأس الصفحة، والقايمة تشغّلها (من غير فصل الحوارات).

## قائمة ⋮ (اتنفذت)
- [x] `useActionMenu` مشترك (src/components/table/RowActions.tsx) + `ActionsMenu` لرأس الصفحة (src/components/table/ActionsMenu.tsx).
- [x] ملف الحساب: كل الإجراءات في «⋮ إجراءات» (تحصيل، سداد، التسويتين، دمج، إخفاء، تعديل، أرشفة، أيضاً عميل / مورد)؛ «رجوع» زرار لوحده.
- [x] صفوف العملاء والموردين: التسويتين + دمج + إخفاء / إظهار (للمالك بس) جوه «⋮» الصف (`OwnerAccountActions`)؛ حالة الإخفاء من `hidden_contacts_list` مرة واحدة للقايمة.
- [x] «أرشفة» آخر حاجة بالأحمر، ومن غير «تأكيد» مكرر (`data-own-confirm`، نافذتها بتسأل).
- [x] اسم البند = أقصر اسم للزرار («سند قبض» مش «إنشاء سند قبض لـ …»)؛ الخطر بالمعنى مش باللون.
- [x] اختبارات: `RowActions.test.tsx`، `e2e/hidden-contacts.ui.cjs` (المالك / المدير).

## دمج الأصناف (مستني صلاحية قاعدة البيانات)
1. قراءة تعريف `merge_contacts`، `recost_product_sales`، `product_cost_ledger`، التريجرات على جداول السطور والمخزون (immutable)، `trg_sync_product_identity_across_branches`.
2. `merge_products(p_from_sku, p_into_sku, p_apply, p_name, p_min_level, p_low_alert)` — مالك بس، SECURITY DEFINER، allowlist:
   - كل فرع فيه الكودين: نقل السطور (فواتير، مشتريات، مرتجعات، مرتجعات شراء، عروض، تسويات، جرد، حجوزات، تحويلات، شرائح، حركات مخزون، مرتجعات قبل 2026) للصنف الباقي بعلامة `app.product_merge` في التريجرات (مش ALTER TABLE).
   - الكمية = المجموع؛ سعر البيع = آخر سعر بيع لأي منهم في الفرع (يتسجل في سجل الأسعار بسبب «دمج»)؛ الحد الأدنى واحد لكل الفروع.
   - الكود القديم → `legacy_code` لو فاضية؛ الصنف القديم: كمية 0 + `archived_at` (من غير مسح).
   - `recost_product_sales` للكود الباقي من 2026-01-01؛ رفض لو بيلمس فترة مقفولة.
   - موانع: حجز نشط، جلسة جرد شغالة، تحويل معلق، كود فرع داخلي / نظام.
   - المعاينة = نفس الكود في sub-transaction بيترجع (زي `merge_contacts`): كمية / قيمة / متوسط قبل وبعد لكل فرع + فرق ربح كل شهر.
3. `merge_product_candidates(p_sku, p_query)` بحث بالكلمات (قواعد `normalize_search_text`).
4. UI: «دمج صنف تاني» في ⋮ صف الصنف (المخزون / كل الفروع) + المعاينة.
5. dry-run على البيانات الحقيقية في `execute_sql` واحد ينتهي بـ `raise exception 'DRY'` (sequences ترجع)، ثم التطبيق بعد «نفذ».

## الحالة 2026-11-29 (مكتوب ومستني الربط — مش مرفوع)
- [x] `drizzle/migrations/0298_merge_products.sql`: `product_merges` (سجل)، `merge_products` (معاينة بترجع / تطبيق)، `merge_product_candidates`، allowlist.
- [x] UI: `MergeProductButton` (src/components/inventory) — صف المخزون، كل الفروع، «⋮ إجراءات» في صفحة الصنف؛ للمالك بس.
- [x] اختبارات: `src/lib/productMerge.test.ts` (5)، `MergeProductButton.test.tsx` (3)، `e2e/roles-buttons.ui.cjs` (+14 فحص دمج).
- [ ] لما الربط يرجع: dry-run في `execute_sql` واحد على كودين حقيقيين (preview ثم apply ثم raise DRY، sequences ترجع). حاجات لازم تتأكد في الـ dry-run:
  - `ALTER TABLE … DISABLE TRIGGER USER` جوه الدالة شغال (الدالة owner = postgres) — وإلا نرجع لعلامة `app.product_merge` في التريجرات.
  - مفيش unique constraint على `product_id` في جدول من الجداول اللي بتتنقل (sizes / inventory_session_items / price_list_sources …).
  - `inventory_session_items.session_id` و `stock_transfers.status = 'pending'` بنفس الأسماء دي في القاعدة الحالية.
  - `profit_distributions.period_from / period_to / status = 'posted'` موجودين (0289).
  - المعاينة بترجع كل حاجة (ولا صف في `product_merges` بعد preview).
- [ ] بعد التطبيق: commit للملفات (migration + UI + tests) + bullet في AGENTS.md + Publish.

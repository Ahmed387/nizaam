-- 0413: وقت العدّ لجردَي سكة تلة وعبدالمنعم = وقت فتح الجرد (owner «نفذ» + «طبّق» 2026-12-19)
-- The two open counts were taken before 0411 recorded per-item count times.
-- The owner chose the count's opening time as the count time for every counted
-- line (lines marked «لم يُعدّ» stay without one). The rolled-back trial showed
-- no number changes: عبدالمنعم Σ −21, سكة Σ −148, 0 items changed. The screen now
-- shows a count time for every counted item. شلبى (10/12) is not touched.
UPDATE public.inventory_session_items i
   SET counted_at = public._count_snapshot_at(i.session_id)
 WHERE i.session_id IN ('d3271a1b-b290-41f4-8851-1360576ce5ec', 'bdd3d330-4449-4b76-91e2-ba51bad9b334')
   AND i.counted_at IS NULL
   AND NOT coalesce(i.not_counted, false)
   AND i.actual_quantity IS NOT NULL;

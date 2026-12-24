-- ============================================================================
-- §15 — A period's production no longer depends on the range it is read in.
-- A line of a universal machine closed before the stage choice existed, with
-- no finished quantity on the order sheet, is counted at the largest final
-- quantity typed on it. ai.production_between took that quantity from the
-- whole range asked for, so by month or by day a period could carry a quantity
-- typed in another one, and one month had two figures. It is now the largest
-- typed in the period itself, as the dashboard's queries count it
-- (server/src/modules/kpi.sql.ts). A whole range (per = span) reads as before.
--
-- Only the function's body changes: its name, arguments, columns, grants and
-- comment stay, and no record is touched. The way back is a new migration with
-- the body of 0031.
-- ============================================================================

CREATE OR REPLACE FUNCTION ai.production_between(p_from date, p_to date, p_per text DEFAULT 'span', p_all_machines boolean DEFAULT false)
RETURNS TABLE (
  session_id uuid, order_line_id uuid, machine_code text, machine text, factory text, process text,
  order_number text, item_code text, item text, customer text,
  closed_at timestamptz, closed_day date, closed_month text, period text,
  final_qty double precision, produced double precision, defect_pieces double precision,
  counts_on_dashboard boolean)
LANGUAGE sql STABLE AS $$
  WITH r AS (
    SELECT b.*,
           CASE lower(p_per) WHEN 'month' THEN b.closed_month WHEN 'day' THEN b.closed_day::text ELSE '' END AS part
      FROM ai.production_sessions b
     WHERE b.closed_day BETWEEN p_from AND p_to
       AND (p_all_machines OR b.counts_on_dashboard)
  ), w AS (
    SELECT r.*,
           CASE WHEN r.sheet_finished_qty > 0 THEN r.sheet_finished_qty
                ELSE max(r.final_qty) OVER (PARTITION BY r.order_line_id, r.counted_once_per_line, r.part) END AS line_qty,
           bool_or(r.universal_kind = 'staged') OVER (PARTITION BY r.order_line_id, r.counted_once_per_line, r.part) AS line_staged,
           max(r.top_stage) OVER (PARTITION BY r.order_line_id, r.counted_once_per_line, r.part) AS line_top,
           row_number() OVER (PARTITION BY r.order_line_id, r.counted_once_per_line, r.part ORDER BY r.closed_at, r.session_id) AS line_first
      FROM r
  ), t AS (
    SELECT w.*, COALESCE((w.stage_quantities ->> w.line_top::text)::float8, 0) AS at_top
      FROM w
  )
  SELECT t.session_id, t.order_line_id, t.machine_code, t.machine, t.factory, t.process,
         t.order_number, t.item_code, t.item, t.customer,
         t.closed_at, t.closed_day, t.closed_month,
         CASE lower(p_per) WHEN 'month' THEN t.closed_month WHEN 'day' THEN t.closed_day::text
              ELSE p_from::text || '..' || p_to::text END,
         t.final_qty,
         CASE WHEN NOT t.counted_once_per_line THEN t.final_qty
              WHEN t.line_first <> 1 THEN 0
              WHEN t.line_staged THEN sum(t.at_top) OVER (PARTITION BY t.order_line_id, t.counted_once_per_line, t.part)
              ELSE t.line_qty END,
         t.defect_pieces,
         t.counts_on_dashboard
    FROM t
$$;

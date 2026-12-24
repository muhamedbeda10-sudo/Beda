-- §24 — a stage number the ERP writes with a fraction ("1.5") is kept as written instead of refusing the file.
--
-- stage_no stays the whole number it was, for everything that reads it; what is after the point is kept beside it, so
-- no recorded row is touched. The number as written is their sum. The version before this one writes stage_no alone: before
-- going back to it, set stage_fraction to 0, or a corrected stage would keep the old fraction.

ALTER TABLE production_task_records
  ADD COLUMN stage_fraction numeric NOT NULL DEFAULT 0,
  ADD CONSTRAINT production_task_records_stage_fraction CHECK (stage_fraction >= 0 AND stage_fraction < 1 AND (stage_no IS NOT NULL OR stage_fraction = 0));

-- As in 0041, with stage at the end.
CREATE OR REPLACE VIEW ai.production_task_records AS
SELECT btrim(r.line_key)                      AS line_key,
       btrim(r.erp_record_id)                 AS erp_record_id,
       o.id                                   AS order_line_id,
       o.id IS NOT NULL                       AS order_line_known,
       btrim(o.item_code)                     AS item_code,
       btrim(o.customer)                      AS customer,
       o.required_qty::float8                 AS order_required_qty,
       o.finished_qty::float8                 AS order_finished_qty,
       btrim(o.erp_status)                    AS erp_status,
       r.week,
       r.week_no,
       r.week_year,
       btrim(r.order_number)                  AS order_number,
       btrim(r.item)                          AS item,
       btrim(r.colour)                        AS colour,
       r.produced_qty::float8                 AS produced_qty,
       r.required_qty::float8                 AS required_qty,
       r.worker_1,
       r.worker_2,
       r.worker_3,
       r.worker_4,
       w.names                                AS workers,
       r.day_no,
       r.work_day,
       to_char(r.work_day, 'YYYY-MM')         AS work_month,
       btrim(r.work_center_code)              AS work_center_code,
       CASE WHEN btrim(r.work_center_code) = '' THEN ''
            ELSE COALESCE(NULLIF(btrim(m.display_name), ''), 'Machine ' || btrim(r.work_center_code)) END AS machine,
       COALESCE(btrim(m.factory), '')         AS factory,
       m.process,
       m.on_dashboard IS NOT FALSE            AS counts_on_dashboard,
       btrim(r.resource)                      AS resource,
       r.duration_hours::float8               AS duration_hours,
       r.planned_hours::float8                AS planned_hours,
       r.actual_hours::float8                 AS actual_hours,
       r.stage_no,
       r.stage_qty::float8                    AS stage_qty,
       btrim(r.remarks)                       AS remarks,
       r.length_mm::float8                    AS length_mm,
       r.width_mm::float8                     AS width_mm,
       r.thickness_mm::float8                 AS thickness_mm,
       btrim(r.shift)                         AS shift,
       r.weight_kg::float8                    AS weight_kg,
       r.produced_weight_kg::float8           AS produced_weight_kg,
       r.produced_length_m::float8            AS produced_length_m,
       r.imported_at,
       (r.stage_no + r.stage_fraction)::float8 AS stage
  FROM production_task_records r
  -- The line of the order sheet: its key is unique there whatever the case, so at most one row.
  LEFT JOIN production_orders o ON lower(o.line_key) = lower(r.line_key) AND o.deleted_at IS NULL
  LEFT JOIN LATERAL (
    SELECT m.display_name, m.factory, m.process, m.on_dashboard FROM machines m
     WHERE ai.machine_key(m.code) = ai.machine_key(r.work_center_code) AND m.deleted_at IS NULL
     ORDER BY m.created_at LIMIT 1) m ON true
  -- The four worker columns as one list: blanks left out, a name once, in their columns' order (shared workersOf).
  LEFT JOIN LATERAL (
    SELECT COALESCE(array_agg(x.name ORDER BY x.pos), '{}'::text[]) AS names
      FROM (SELECT DISTINCT ON (n.name) n.name, n.pos
              FROM (SELECT btrim(regexp_replace(u.raw, '\s+', ' ', 'g')) AS name, u.pos
                      FROM unnest(ARRAY[r.worker_1, r.worker_2, r.worker_3, r.worker_4]) WITH ORDINALITY AS u(raw, pos)) n
             WHERE n.name <> ''
             ORDER BY n.name, n.pos) x) w ON true
 WHERE r.deleted_at IS NULL;

COMMENT ON COLUMN ai.production_task_records.stage IS 'The stage as the ERP wrote it, fraction included (1.5): group, filter and show stages by this one. Staged (universal) lines only; NULL on every other row.';
COMMENT ON COLUMN ai.production_task_records.stage_no IS 'Staged (universal) lines only: the stage this row''s work was for, with stage_qty the pieces that passed it that day; such a row has produced_qty 0 - the line''s finished pieces are on its last row (stage_no NULL). NULL on every other row (stage_qty 0 or NULL). The whole number only: a stage 1.5 is 1 here, so take stage for the number as written.';

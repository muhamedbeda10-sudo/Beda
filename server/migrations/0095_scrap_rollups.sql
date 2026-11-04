-- Scrap pieces in the rollups and the assistant's sessions (0094 added the
-- value). The functions as 0072 left them, with scrap_pieces worked out the
-- same way as the other dispositions; the view as 0073 left it, with
-- disposition_scrap_pieces at the end.
ALTER TABLE sample_rollups ADD COLUMN scrap_pieces numeric NOT NULL DEFAULT 0;
ALTER TABLE session_rollups ADD COLUMN scrap_pieces numeric NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION refresh_sample_rollups(ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN; END IF;
  PERFORM 1 FROM production_orders o
   WHERE o.id IN (SELECT x.order_id FROM inspection_samples x WHERE x.id = ANY (ids))
   ORDER BY o.id FOR SHARE;
  PERFORM 1 FROM coils reg
   WHERE lower(reg.coil_number) IN (SELECT lower(sc.coil_number) FROM sample_coils sc WHERE sc.sample_id = ANY (ids) AND sc.deleted_at IS NULL)
   ORDER BY reg.id FOR SHARE;
  PERFORM pg_advisory_xact_lock_shared(67, n.k)
     FROM (SELECT DISTINCT hashtext(lower(sc.coil_number)) AS k FROM sample_coils sc
            WHERE sc.sample_id = ANY (ids) AND sc.deleted_at IS NULL ORDER BY 1) n;
  INSERT INTO sample_rollups (sample_id)
  SELECT x.id FROM inspection_samples x WHERE x.id = ANY (ids) ORDER BY x.id
  ON CONFLICT (sample_id) DO NOTHING;
  PERFORM 1 FROM sample_rollups WHERE sample_id = ANY (ids) ORDER BY sample_id FOR UPDATE;
  UPDATE sample_rollups r SET
    dimension_rows = d.dimension_rows, dimensions_measured = d.dimensions_measured, dimensions_pass = d.dimensions_pass,
    dimensions_warning = d.dimensions_warning, dimensions_fail = d.dimensions_fail,
    defect_records = f.defect_records, defect_pieces = f.defect_pieces, hold_records = f.hold_records, hold_pieces = f.hold_pieces,
    rejected_pieces = f.rejected_pieces, repair_pieces = f.repair_pieces, used_elsewhere_pieces = f.used_elsewhere_pieces,
    concession_pieces = f.concession_pieces, scrap_pieces = f.scrap_pieces,
    pt_lengths_tested = t.tested, pt_lengths_rejected = t.rejected,
    coils = c.coils, coil_material = c.coil_material,
    material = CASE WHEN c.coil_material IN ('black', 'galvanized') THEN c.coil_material ELSE ai.material_kind(o.expected_grade) END
  FROM inspection_samples x
  JOIN production_orders o ON o.id = x.order_id
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS dimension_rows,
           count(*) FILTER (WHERE dr.actual IS NOT NULL)::integer AS dimensions_measured,
           count(*) FILTER (WHERE dr.actual IS NOT NULL AND dr.status = 'Pass')::integer AS dimensions_pass,
           count(*) FILTER (WHERE dr.actual IS NOT NULL AND dr.status = 'Warning')::integer AS dimensions_warning,
           count(*) FILTER (WHERE dr.status = 'Fail')::integer AS dimensions_fail
      FROM dimension_results dr WHERE dr.sample_id = x.id AND dr.deleted_at IS NULL
  ) d
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS defect_records,
           COALESCE(sum(df.qty), 0) AS defect_pieces,
           count(*) FILTER (WHERE df.disposition = 'Hold')::integer AS hold_records,
           COALESCE(sum(df.qty) FILTER (WHERE df.disposition = 'Hold'), 0) AS hold_pieces,
           COALESCE(sum(df.qty) FILTER (WHERE df.disposition = 'Rejected'), 0) AS rejected_pieces,
           COALESCE(sum(df.qty) FILTER (WHERE df.disposition = 'Repair'), 0) AS repair_pieces,
           COALESCE(sum(df.qty) FILTER (WHERE df.disposition = 'Used in another order'), 0) AS used_elsewhere_pieces,
           COALESCE(sum(df.qty) FILTER (WHERE df.disposition = 'Accept with concession'), 0) AS concession_pieces,
           COALESCE(sum(df.qty) FILTER (WHERE df.disposition = 'Scrap'), 0) AS scrap_pieces
      FROM defect_results df WHERE df.sample_id = x.id AND df.deleted_at IS NULL
  ) f
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS tested, count(*) FILTER (WHERE l.verdict = 'Reject / Repair')::integer AS rejected
      FROM pt_tested_lengths l JOIN pt_records pr ON pr.id = l.pt_record_id
     WHERE pr.sample_id = x.id AND pr.deleted_at IS NULL AND l.deleted_at IS NULL
  ) t
  CROSS JOIN LATERAL (
    SELECT string_agg(sc.coil_number, ', ' ORDER BY sc.coil_number) AS coils,
           CASE count(DISTINCT k.kind) FILTER (WHERE k.kind IN ('black', 'galvanized'))
             WHEN 0 THEN NULL
             WHEN 1 THEN max(k.kind) FILTER (WHERE k.kind IN ('black', 'galvanized'))
             ELSE 'mixed' END AS coil_material
      FROM sample_coils sc
      LEFT JOIN coils reg ON lower(reg.coil_number) = lower(sc.coil_number) AND reg.deleted_at IS NULL
      CROSS JOIN LATERAL (SELECT ai.material_kind(COALESCE(NULLIF(btrim(sc.grade), ''), NULLIF(btrim(reg.grade), ''))) AS kind) k
     WHERE sc.sample_id = x.id AND sc.deleted_at IS NULL
  ) c
  WHERE x.id = r.sample_id AND r.sample_id = ANY (ids);
  PERFORM refresh_session_rollups(ARRAY(SELECT DISTINCT x.session_id FROM inspection_samples x WHERE x.id = ANY (ids)));
END
$function$;

CREATE OR REPLACE FUNCTION refresh_session_rollups(ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN; END IF;
  INSERT INTO session_rollups (session_id)
  SELECT s.id FROM inspection_sessions s WHERE s.id = ANY (ids) ORDER BY s.id
  ON CONFLICT (session_id) DO NOTHING;
  -- One save at a time per session: the next works its figures out after this one is committed.
  PERFORM 1 FROM session_rollups WHERE session_id = ANY (ids) ORDER BY session_id FOR UPDATE;
  UPDATE session_rollups r SET
    samples = a.samples, pieces_inspected = a.pieces_inspected, sample_inspectors = a.sample_inspectors,
    defect_records = a.defect_records, defect_pieces = a.defect_pieces, hold_records = a.hold_records, hold_pieces = a.hold_pieces,
    rejected_pieces = a.rejected_pieces, repair_pieces = a.repair_pieces, used_elsewhere_pieces = a.used_elsewhere_pieces,
    concession_pieces = a.concession_pieces, scrap_pieces = a.scrap_pieces, dimension_fails = a.dimension_fails,
    pt_lengths_tested = a.pt_lengths_tested, pt_lengths_rejected = a.pt_lengths_rejected,
    notes = n.notes, stages = q.stages, top_stage = q.top_stage
  FROM inspection_sessions s
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS samples,
           COALESCE(sum(x.sample_qty), 0) AS pieces_inspected,
           string_agg(DISTINCT x.inspector_name, ', ') AS sample_inspectors,
           COALESCE(sum(sr.defect_records), 0)::integer AS defect_records,
           COALESCE(sum(sr.defect_pieces), 0) AS defect_pieces,
           COALESCE(sum(sr.hold_records), 0)::integer AS hold_records,
           COALESCE(sum(sr.hold_pieces), 0) AS hold_pieces,
           COALESCE(sum(sr.rejected_pieces), 0) AS rejected_pieces,
           COALESCE(sum(sr.repair_pieces), 0) AS repair_pieces,
           COALESCE(sum(sr.used_elsewhere_pieces), 0) AS used_elsewhere_pieces,
           COALESCE(sum(sr.concession_pieces), 0) AS concession_pieces,
           COALESCE(sum(sr.scrap_pieces), 0) AS scrap_pieces,
           COALESCE(sum(sr.dimensions_fail), 0)::integer AS dimension_fails,
           COALESCE(sum(sr.pt_lengths_tested), 0)::integer AS pt_lengths_tested,
           COALESCE(sum(sr.pt_lengths_rejected), 0)::integer AS pt_lengths_rejected
      FROM inspection_samples x
      LEFT JOIN sample_rollups sr ON sr.sample_id = x.id
     WHERE x.session_id = s.id AND x.deleted_at IS NULL
  ) a
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS notes FROM session_notes sn WHERE sn.session_id = s.id AND sn.deleted_at IS NULL
  ) n
  CROSS JOIN LATERAL (
    SELECT string_agg((q.stage || ': ') || trim_scale(q.qty), ' · ' ORDER BY q.stage) AS stages, max(q.stage)::integer AS top_stage
      FROM session_stage_quantities q WHERE q.session_id = s.id AND q.deleted_at IS NULL
  ) q
  WHERE s.id = r.session_id AND r.session_id = ANY (ids);
END
$function$;

CREATE OR REPLACE VIEW ai.inspection_sessions AS
 SELECT session_id,
    session_no,
    status,
    order_line_id,
    order_number,
    is_stock,
    order_line_key,
    item_code,
    item,
    customer,
    expected_grade,
    erp_status,
    order_line_retired,
    machine_code,
    machine,
    factory,
    process,
    counts_on_dashboard,
    opened_by_id,
    opened_by,
    sample_inspectors,
    started_at,
    started_day,
    closed_at,
    closed_day,
    closed_by,
    rejected_before_release,
    rejected_before_release_by,
    first_part_clean,
    final_qty,
    produced_qty_stock,
    universal_kind,
    stages,
    top_stage,
    samples,
    pieces_inspected,
    defect_records,
    defect_pieces,
    hold_records,
    hold_pieces,
    disposition_rejected_pieces,
    disposition_repair_pieces,
    disposition_used_elsewhere_pieces,
    disposition_concession_pieces,
    dimension_fails,
    pt_lengths_tested,
    pt_lengths_rejected,
    notes,
    prior_defects_elsewhere,
        CASE
            WHEN status = 'Closed'::text AND final_qty > 0::double precision THEN round((defect_pieces / final_qty * 100::double precision)::numeric, 1)
            ELSE NULL::numeric
        END AS defect_rate_pct,
        CASE
            WHEN pieces_inspected > 0::double precision THEN round((defect_pieces / pieces_inspected * 100::double precision)::numeric, 1)
            ELSE NULL::numeric
        END AS inspected_defect_pct,
        CASE
            WHEN process = 'welding'::text AND status = 'Closed'::text AND final_qty IS NOT NULL THEN
            CASE
                WHEN final_qty <= 0::double precision THEN 0
                ELSE ceil(final_qty * 5::double precision / 100.0::double precision - 0.000000001::double precision)::integer
            END
            ELSE NULL::integer
        END AS pt_lengths_required,
    disposition_scrap_pieces
   FROM ( SELECT s.id AS session_id,
            s.seq AS session_no,
            s.status::text AS status,
            s.order_id AS order_line_id,
            btrim(o.order_number) AS order_number,
            upper(btrim(o.order_number)) = 'STOCK'::text AS is_stock,
            o.line_key AS order_line_key,
            btrim(o.item_code) AS item_code,
            btrim(o.item) AS item,
            btrim(o.customer) AS customer,
            btrim(o.expected_grade) AS expected_grade,
            btrim(o.erp_status) AS erp_status,
            o.deleted_at IS NOT NULL AS order_line_retired,
            s.work_center_code AS machine_code,
            COALESCE(NULLIF(btrim(m.display_name), ''::text), 'Machine '::text || s.work_center_code) AS machine,
            COALESCE(m.factory, ''::text) AS factory,
            COALESCE(m.process, 'universal'::text) AS process,
            m.on_dashboard IS NOT FALSE AS counts_on_dashboard,
            s.inspector_id AS opened_by_id,
            s.inspector_name AS opened_by,
            sr.sample_inspectors,
            s.started_at,
            ai.factory_day(s.started_at, current_setting('TimeZone'::text)) AS started_day,
            s.closed_at,
            ai.factory_day(s.closed_at, current_setting('TimeZone'::text)) AS closed_day,
                CASE
                    WHEN s.closed_at IS NULL THEN NULL::text
                    ELSE COALESCE(( SELECT u.name
                       FROM users u
                      WHERE u.id = s.closed_by_id), 'Unknown'::text)
                END AS closed_by,
                CASE
                    WHEN s.start_qty_at IS NOT NULL AND s.start_qty_by_id IS NOT NULL THEN s.start_qty
                    ELSE NULL::numeric
                END::double precision AS rejected_before_release,
            s.start_qty_by_name AS rejected_before_release_by,
            COALESCE(s.start_qty, 0::numeric) = 0::numeric AS first_part_clean,
            s.final_qty::double precision AS final_qty,
                CASE
                    WHEN upper(btrim(o.order_number)) = 'STOCK'::text THEN s.produced_qty
                    ELSE NULL::numeric
                END::double precision AS produced_qty_stock,
            s.universal_kind,
            sr.stages,
            sr.top_stage,
            COALESCE(sr.samples, 0) AS samples,
            COALESCE(sr.pieces_inspected, 0::numeric)::double precision AS pieces_inspected,
            COALESCE(sr.defect_records, 0) AS defect_records,
            COALESCE(sr.defect_pieces, 0::numeric)::double precision AS defect_pieces,
            COALESCE(sr.hold_records, 0) AS hold_records,
            COALESCE(sr.hold_pieces, 0::numeric)::double precision AS hold_pieces,
            COALESCE(sr.rejected_pieces, 0::numeric)::double precision AS disposition_rejected_pieces,
            COALESCE(sr.repair_pieces, 0::numeric)::double precision AS disposition_repair_pieces,
            COALESCE(sr.used_elsewhere_pieces, 0::numeric)::double precision AS disposition_used_elsewhere_pieces,
            COALESCE(sr.concession_pieces, 0::numeric)::double precision AS disposition_concession_pieces,
            COALESCE(sr.dimension_fails, 0) AS dimension_fails,
            COALESCE(sr.pt_lengths_tested, 0) AS pt_lengths_tested,
            COALESCE(sr.pt_lengths_rejected, 0) AS pt_lengths_rejected,
            COALESCE(sr.notes, 0) AS notes,
            (EXISTS ( SELECT 1
                   FROM production_orders o1
                     JOIN production_orders o2 ON lower(o2.order_number) = lower(o1.order_number) AND lower(o2.item_code) = lower(o1.item_code) AND lower(btrim(o2.item)) = lower(btrim(o1.item))
                     JOIN inspection_sessions s2 ON s2.order_id = o2.id AND s2.id <> s.id AND s2.deleted_at IS NULL
                     JOIN inspection_samples x2 ON x2.session_id = s2.id AND x2.deleted_at IS NULL
                     JOIN defect_results d2 ON d2.sample_id = x2.id AND d2.deleted_at IS NULL
                  WHERE o1.id = s.order_id AND btrim(o1.item_code) <> ''::text AND (lower(s2.work_center_code) <> lower(s.work_center_code) OR s2.started_at < s.started_at))) AS prior_defects_elsewhere,
            COALESCE(sr.scrap_pieces, 0::numeric)::double precision AS disposition_scrap_pieces
           FROM inspection_sessions s
             JOIN production_orders o ON o.id = s.order_id
             LEFT JOIN machines m ON lower(m.code) = lower(s.work_center_code) AND m.deleted_at IS NULL
             LEFT JOIN session_rollups sr ON sr.session_id = s.id
          WHERE s.deleted_at IS NULL) b;

COMMENT ON COLUMN ai.inspection_sessions.disposition_scrap_pieces IS 'Defect pieces dispositioned Scrap (هالك — thrown away, neither repaired nor rejected back), from the rollups like the other disposition_* columns.';
COMMENT ON COLUMN ai.defects.disposition IS 'Rejected | Hold (awaiting a decision) | Repair | Used in another order | Accept with concession | Scrap (هالك, thrown away). A Hold is resolved by changing the disposition, or split into several defects of the same name, one per decision, whose quantities add up to the Hold''s (history in ai.audit_log, entity DefectResult).';
COMMENT ON COLUMN ai.inspection_photos.disposition IS 'The defect''s disposition (Rejected, Hold, Repair, Used in another order, Accept with concession, Scrap), for a defect''s photo; else NULL.';


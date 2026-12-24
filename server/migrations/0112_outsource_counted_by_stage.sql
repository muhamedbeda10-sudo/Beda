-- §31 — An outsource item goes through several stages (manufacturing, sand blasting, painting, galvanization) and is
-- inspected at each: its pieces used to be counted again at every stage. From here on an item counts once:
--
--   inspected   the most pieces inspected at any one of its stages
--   accepted    the pieces accepted at the project's last stage (in the order above); concession the same
--   rejected    the pieces rejected at every stage together: a piece rejected at one does not reach the next; hold the same
--
-- Within a stage every visit adds up: a second visit inspects other pieces, and a repaired piece has its decision
-- changed on its own visit. A project with no stages chosen reads each item's last inspected stage.
--
-- The visits themselves are not touched: only the figures kept on the items and projects are worked out again.

-- A visit saved while this runs waits for it, instead of each waiting for the other.
LOCK TABLE outsource_items, outsource_projects IN EXCLUSIVE MODE;

-- The last of a set of stages, in the order the work goes through them; null for none.
CREATE FUNCTION outsource_last_stage(stages text[]) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT s FROM unnest(ARRAY['manufacturing', 'sand-blasting', 'painting', 'galvanization']) WITH ORDINALITY AS o(s, n)
   WHERE s = ANY (stages) ORDER BY n DESC LIMIT 1
$$;

CREATE OR REPLACE FUNCTION outsource_items_refresh(ids uuid[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN; END IF;
  PERFORM 1 FROM outsource_items WHERE id = ANY (ids) ORDER BY id FOR UPDATE;
  UPDATE outsource_items t SET inspections = x.inspections, qty_inspected = x.qty_inspected, qty_accepted = x.qty_accepted,
         qty_rejected = x.qty_rejected, qty_hold = x.qty_hold, qty_concession = x.qty_concession,
         last_inspected_on = x.last_inspected_on, last_process = x.last_process
  FROM (
    SELECT v.id, a.inspections, a.qty_inspected, a.qty_accepted, a.qty_rejected, a.qty_hold, a.qty_concession, a.last_inspected_on, l.process AS last_process
      FROM (SELECT DISTINCT unnest(ids) AS id) v
      JOIN outsource_items oi ON oi.id = v.id
      JOIN outsource_projects p ON p.id = oi.project_id
      CROSS JOIN LATERAL (
        SELECT COALESCE(sum(s.visits), 0)::int AS inspections,
               COALESCE(max(s.inspected), 0)::bigint AS qty_inspected,
               COALESCE(sum(s.accepted) FILTER (WHERE s.process = s.final), 0)::bigint AS qty_accepted,
               COALESCE(sum(s.rejected), 0)::bigint AS qty_rejected,
               COALESCE(sum(s.hold), 0)::bigint AS qty_hold,
               COALESCE(sum(s.concession) FILTER (WHERE s.process = s.final), 0)::bigint AS qty_concession,
               max(s.last_on) AS last_inspected_on
          FROM (
            SELECT i.process, count(*) AS visits, sum(i.qty_inspected) AS inspected, sum(i.qty_accepted) AS accepted, sum(i.qty_rejected) AS rejected,
                   sum(i.qty_hold) AS hold, sum(i.qty_concession) AS concession, max(i.inspected_on) AS last_on,
                   COALESCE(outsource_last_stage(p.processes), outsource_last_stage(array_agg(i.process) OVER ())) AS final
              FROM outsource_inspections i WHERE i.item_id = v.id AND i.deleted_at IS NULL GROUP BY i.process
          ) s
      ) a
      LEFT JOIN LATERAL (
        SELECT i.process FROM outsource_inspections i WHERE i.item_id = v.id AND i.deleted_at IS NULL
         ORDER BY i.inspected_on DESC, i.created_at DESC, i.id DESC LIMIT 1
      ) l ON true
  ) x
  WHERE t.id = x.id
    AND (t.inspections, t.qty_inspected, t.qty_accepted, t.qty_rejected, t.qty_hold, t.qty_concession, t.last_inspected_on, t.last_process)
        IS DISTINCT FROM (x.inspections, x.qty_inspected, x.qty_accepted, x.qty_rejected, x.qty_hold, x.qty_concession, x.last_inspected_on, x.last_process);
END
$$;

-- The project's stages decide which one accepts: other stages chosen, or an item moved to another project, count again.
CREATE FUNCTION outsource_projects_stages_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[];
BEGIN
  SELECT array_agg(t.id) INTO ids FROM new_rows n JOIN old_rows o ON o.id = n.id AND o.processes IS DISTINCT FROM n.processes
    JOIN outsource_items t ON t.project_id = n.id;
  PERFORM outsource_items_refresh(ids);
  RETURN NULL;
END
$$;
CREATE TRIGGER outsource_projects_stages_upd AFTER UPDATE ON outsource_projects REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_projects_stages_changed();

CREATE FUNCTION outsource_items_moved() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[];
BEGIN
  SELECT array_agg(n.id) INTO ids FROM new_rows n JOIN old_rows o ON o.id = n.id AND o.project_id IS DISTINCT FROM n.project_id;
  PERFORM outsource_items_refresh(ids);
  RETURN NULL;
END
$$;
CREATE TRIGGER outsource_items_moved_upd AFTER UPDATE ON outsource_items REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_items_moved();

REVOKE EXECUTE ON FUNCTION outsource_projects_stages_changed(), outsource_items_moved() FROM PUBLIC;

-- What is recorded so far, counted the new way.
SELECT outsource_items_refresh((SELECT array_agg(id) FROM outsource_items));
SELECT outsource_projects_refresh((SELECT array_agg(id) FROM outsource_projects));

COMMENT ON COLUMN ai.outsource_projects.qty_inspected IS 'Pieces inspected, each item counted once: an item inspected at several stages (processes) counts the most pieces inspected at one of them. Never sum ai.outsource_inspections over stages for this.';
COMMENT ON COLUMN ai.outsource_projects.qty_accepted IS 'Of those, accepted at the project''s last stage (manufacturing, sand-blasting, painting, galvanization, in that order): 0 until that stage is inspected. What each stage accepted: ai.outsource_inspections grouped by process.';
COMMENT ON COLUMN ai.outsource_projects.qty_rejected IS 'Pieces rejected at any stage, all stages together. The reject rate is qty_rejected / qty_inspected.';
COMMENT ON COLUMN ai.outsource_projects.qty_hold IS 'Pieces on hold now at any stage, all stages together.';
COMMENT ON COLUMN ai.outsource_projects.qty_concession IS 'Pieces accepted with a concession at the project''s last stage.';
COMMENT ON COLUMN ai.outsource_items.qty_inspected IS 'Pieces inspected, counted once: the most inspected at one of its stages (within a stage its visits add up). Never sum ai.outsource_inspections over stages for this.';
COMMENT ON COLUMN ai.outsource_items.qty_accepted IS 'Of those, accepted at the project''s last stage: 0 until that stage is inspected.';
COMMENT ON COLUMN ai.outsource_items.qty_rejected IS 'Pieces rejected at any stage, all stages together. The reject rate is qty_rejected / qty_inspected.';
COMMENT ON COLUMN ai.outsource_items.qty_hold IS 'Pieces on hold now at any stage, all stages together.';
COMMENT ON COLUMN ai.outsource_items.qty_concession IS 'Pieces accepted with a concession at the project''s last stage.';
COMMENT ON COLUMN ai.outsource_inspections.qty_inspected IS 'Pieces inspected on this visit (more than 0). The same pieces are inspected again at the next stage: sum it within one process only, never over processes.';

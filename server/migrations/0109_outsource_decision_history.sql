-- ============================================================================
-- §31 — The history of the outsource inspections' decisions: what the pieces
-- of a visit were and what they became (held pieces accepted later, a
-- rejection changed, a visit corrected), and an item's status (Open, Hold,
-- Closed), each with who, when and why. Appended by the routes in the same
-- transaction as the change; read on QA → Outsource inspection → History, on
-- the item's page, and by the assistant (ai.outsource_decisions).
-- ============================================================================

CREATE TABLE outsource_decisions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- recorded: the visit's first decisions; decided: its held or rejected pieces given another decision;
  -- corrected: its counts changed on its form; item-status: the item itself opened, held or closed.
  kind              text NOT NULL CHECK (kind IN ('recorded', 'decided', 'corrected', 'item-status')),
  project_id        uuid NOT NULL REFERENCES outsource_projects (id),
  item_id           uuid NOT NULL REFERENCES outsource_items (id),
  inspection_id     uuid REFERENCES outsource_inspections (id),
  accepted_before   integer CHECK (accepted_before >= 0),
  rejected_before   integer CHECK (rejected_before >= 0),
  hold_before       integer CHECK (hold_before >= 0),
  concession_before integer CHECK (concession_before >= 0),
  accepted_after    integer CHECK (accepted_after >= 0),
  rejected_after    integer CHECK (rejected_after >= 0),
  hold_after        integer CHECK (hold_after >= 0),
  concession_after  integer CHECK (concession_after >= 0),
  status_before     text CHECK (status_before IN ('open', 'hold', 'closed')),
  status_after      text CHECK (status_after IN ('open', 'hold', 'closed')),
  reason            text NOT NULL DEFAULT '' CHECK (length(reason) <= 2000),
  concession_by     text NOT NULL DEFAULT '' CHECK (length(concession_by) <= 200),
  by_id             uuid REFERENCES users (id),
  by_name           text NOT NULL,
  at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT outsource_decisions_whole CHECK (CASE WHEN kind = 'item-status'
    THEN inspection_id IS NULL AND status_before IS NOT NULL AND status_after IS NOT NULL
    ELSE inspection_id IS NOT NULL AND num_nulls(accepted_before, rejected_before, hold_before, concession_before, accepted_after, rejected_after, hold_after, concession_after) = 0 END)
);
CREATE INDEX outsource_decisions_at_idx ON outsource_decisions (at DESC, id DESC);
CREATE INDEX outsource_decisions_item_idx ON outsource_decisions (item_id, at DESC);
CREATE INDEX outsource_decisions_inspection_idx ON outsource_decisions (inspection_id, at) WHERE inspection_id IS NOT NULL;
CREATE INDEX outsource_decisions_project_idx ON outsource_decisions (project_id, at DESC);
CREATE INDEX outsource_decisions_by_idx ON outsource_decisions (by_id);

-- What still waits, or was refused: the On hold & rejected list.
CREATE INDEX outsource_inspections_held_idx ON outsource_inspections (inspected_on DESC) WHERE deleted_at IS NULL AND (qty_hold > 0 OR qty_rejected > 0);

-- The history so far, from the audit log: each visit is walked back from its counts as they stand, one correction
-- at a time, to the counts it was recorded with.
DO $$
DECLARE
  v record;
  c record;
  acc integer; rej integer; hol integer; con integer;
  acc0 integer; rej0 integer; hol0 integer; con0 integer;
BEGIN
  CREATE TEMP TABLE outsource_corrections ON COMMIT DROP AS
  SELECT a.entity_id, a.at, min(a.user_id::text)::uuid AS by_id, min(a.user_name) AS by_name,
         max(a.old_value) FILTER (WHERE a.field = 'accepted')::integer   AS accepted,
         max(a.old_value) FILTER (WHERE a.field = 'rejected')::integer   AS rejected,
         max(a.old_value) FILTER (WHERE a.field = 'hold')::integer       AS hold,
         max(a.old_value) FILTER (WHERE a.field = 'concession')::integer AS concession
    FROM audit_log a
   WHERE a.entity = 'OutsourceInspection' AND a.action = 'update' AND a.field IN ('accepted', 'rejected', 'hold', 'concession') AND a.old_value ~ '^\d{1,8}$'
   GROUP BY a.entity_id, a.at;
  CREATE INDEX ON outsource_corrections (entity_id, at);

  FOR v IN SELECT * FROM outsource_inspections LOOP
    acc := v.qty_accepted; rej := v.qty_rejected; hol := v.qty_hold; con := v.qty_concession;
    FOR c IN SELECT * FROM outsource_corrections x WHERE x.entity_id = v.id::text ORDER BY x.at DESC LOOP
      acc0 := COALESCE(c.accepted, acc); rej0 := COALESCE(c.rejected, rej); hol0 := COALESCE(c.hold, hol); con0 := COALESCE(c.concession, con);
      INSERT INTO outsource_decisions (kind, project_id, item_id, inspection_id, accepted_before, rejected_before, hold_before, concession_before,
          accepted_after, rejected_after, hold_after, concession_after, by_id, by_name, at)
        VALUES ('corrected', v.project_id, v.item_id, v.id, acc0, rej0, hol0, con0, acc, rej, hol, con, c.by_id, c.by_name, c.at);
      acc := acc0; rej := rej0; hol := hol0; con := con0;
    END LOOP;
    INSERT INTO outsource_decisions (kind, project_id, item_id, inspection_id, accepted_before, rejected_before, hold_before, concession_before,
        accepted_after, rejected_after, hold_after, concession_after, by_id, by_name, at)
      VALUES ('recorded', v.project_id, v.item_id, v.id, 0, 0, 0, 0, acc, rej, hol, con, v.created_by_id, v.created_by_name, v.created_at);
  END LOOP;

  INSERT INTO outsource_decisions (kind, project_id, item_id, status_before, status_after, by_id, by_name, at)
  SELECT 'item-status', t.project_id, t.id, a.old_value, a.new_value, a.user_id, a.user_name, a.at
    FROM audit_log a JOIN outsource_items t ON t.id::text = a.entity_id
   WHERE a.entity = 'OutsourceItem' AND a.action = 'update' AND a.field = 'status'
     AND a.old_value IN ('open', 'hold', 'closed') AND a.new_value IN ('open', 'hold', 'closed');
  DROP TABLE outsource_corrections;
END $$;

CREATE FUNCTION outsource_decisions_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'outsource_decisions is append-only';
END $$;
CREATE TRIGGER outsource_decisions_keep BEFORE UPDATE OR DELETE ON outsource_decisions FOR EACH ROW EXECUTE FUNCTION outsource_decisions_keep();
REVOKE EXECUTE ON FUNCTION outsource_decisions_keep() FROM PUBLIC;

-- ---- The assistant's view ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW ai.outsource_decisions AS
SELECT e.id              AS outsource_decision_id,
       e.kind,
       e.inspection_id,
       e.item_id,
       e.project_id,
       p.name            AS project,
       p.supplier,
       t.name            AS item,
       t.drawing_no,
       i.process,
       i.inspected_on,
       e.accepted_before,
       e.rejected_before,
       e.hold_before,
       e.concession_before,
       e.accepted_after,
       e.rejected_after,
       e.hold_after,
       e.concession_after,
       e.status_before   AS item_status_before,
       e.status_after    AS item_status_after,
       e.reason,
       e.concession_by,
       e.at              AS decided_at,
       e.by_id           AS decided_by_id,
       e.by_name         AS decided_by_name
  FROM outsource_decisions e
  JOIN outsource_items t ON t.id = e.item_id AND t.deleted_at IS NULL
  JOIN outsource_projects p ON p.id = e.project_id AND p.deleted_at IS NULL
  LEFT JOIN outsource_inspections i ON i.id = e.inspection_id
 WHERE e.inspection_id IS NULL OR i.deleted_at IS NULL;

COMMENT ON VIEW ai.outsource_decisions IS 'The history of the outsource inspections'' decisions: one row each time a visit''s pieces were decided or their decision changed (held pieces accepted later, a rejection changed), or an item''s own status changed. The counts as they stand now are on ai.outsource_inspections and ai.outsource_items: count pieces there, changes here. Filter the period on decided_at.';
COMMENT ON COLUMN ai.outsource_decisions.outsource_decision_id IS 'The row''s id.';
COMMENT ON COLUMN ai.outsource_decisions.kind IS 'recorded (the visit''s first decisions) | decided (its held or rejected pieces given another decision, with the reason) | corrected (its counts changed on its form) | item-status (the item itself opened, put on hold or closed). Changes: kind <> ''recorded''.';
COMMENT ON COLUMN ai.outsource_decisions.inspection_id IS 'The visit = ai.outsource_inspections.inspection_id (indexed); null on item-status rows.';
COMMENT ON COLUMN ai.outsource_decisions.item_id IS 'Its item = ai.outsource_items.item_id (indexed).';
COMMENT ON COLUMN ai.outsource_decisions.project_id IS 'Its project = ai.outsource_projects.project_id (indexed).';
COMMENT ON COLUMN ai.outsource_decisions.project IS 'Its project''s name.';
COMMENT ON COLUMN ai.outsource_decisions.supplier IS 'Its project''s outside supplier; may be empty.';
COMMENT ON COLUMN ai.outsource_decisions.item IS 'Its item''s name; may be empty.';
COMMENT ON COLUMN ai.outsource_decisions.drawing_no IS 'Its item''s drawing number; may be empty.';
COMMENT ON COLUMN ai.outsource_decisions.process IS 'The visit''s process: manufacturing | sand-blasting | painting | galvanization; null on item-status rows.';
COMMENT ON COLUMN ai.outsource_decisions.inspected_on IS 'The visit''s day; null on item-status rows.';
COMMENT ON COLUMN ai.outsource_decisions.accepted_before IS 'Pieces of the visit accepted before the change (0 on recorded; null on item-status).';
COMMENT ON COLUMN ai.outsource_decisions.rejected_before IS 'Pieces rejected before the change.';
COMMENT ON COLUMN ai.outsource_decisions.hold_before IS 'Pieces on hold before the change: released = hold_before - hold_after where kind = ''decided''.';
COMMENT ON COLUMN ai.outsource_decisions.concession_before IS 'Pieces accepted with a concession before the change.';
COMMENT ON COLUMN ai.outsource_decisions.accepted_after IS 'Pieces accepted after it.';
COMMENT ON COLUMN ai.outsource_decisions.rejected_after IS 'Pieces rejected after it.';
COMMENT ON COLUMN ai.outsource_decisions.hold_after IS 'Pieces on hold after it.';
COMMENT ON COLUMN ai.outsource_decisions.concession_after IS 'Pieces accepted with a concession after it.';
COMMENT ON COLUMN ai.outsource_decisions.item_status_before IS 'On item-status rows, the item''s status before: open | hold | closed; null on the others.';
COMMENT ON COLUMN ai.outsource_decisions.item_status_after IS 'On item-status rows, the item''s status after: open | hold | closed; null on the others.';
COMMENT ON COLUMN ai.outsource_decisions.reason IS 'Why it changed, as written; empty on recorded rows and on corrections made on the form.';
COMMENT ON COLUMN ai.outsource_decisions.concession_by IS 'Who gave the concession, when the change made one; empty otherwise.';
COMMENT ON COLUMN ai.outsource_decisions.decided_at IS 'When (indexed).';
COMMENT ON COLUMN ai.outsource_decisions.decided_by_id IS 'Who = ai.users.user_id.';
COMMENT ON COLUMN ai.outsource_decisions.decided_by_name IS 'Who, by name.';

DO $$
DECLARE
  role text := current_database() || '_ai_materials';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role) THEN
    EXECUTE format('GRANT SELECT ON ai.outsource_decisions TO %I', role);
  END IF;
END $$;

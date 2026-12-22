-- ============================================================================
-- §27 — Receiving's decisions as a history of their own: each decision knows
-- the one it replaced (from_status), so "Hold → Accepted" is read from its
-- row, on the History screen (Receiving → History) and by the assistant
-- (ai.receiving_decisions), never worked out over the rows before it.
-- ============================================================================

ALTER TABLE receiving_note_events ADD COLUMN from_status text CHECK (from_status IN ('pending', 'accepted', 'partial', 'rejected', 'hold')),
  -- Why a decision put the item on Hold: its line forgets the reason once the Hold is decided.
  ADD COLUMN hold_reason text NOT NULL DEFAULT '' CHECK (length(hold_reason) <= 120);

-- The decisions already given: each took over from the one before it on its line, the first from pending.
ALTER TABLE receiving_note_events DISABLE TRIGGER receiving_note_events_keep;
UPDATE receiving_note_events e SET from_status = p.before,
       hold_reason = CASE WHEN e.status = 'hold' AND e.text LIKE 'Hold: %' THEN left(split_part(substr(e.text, 7), ' — ', 1), 120) ELSE '' END
  FROM (SELECT id, COALESCE(lag(status) OVER (PARTITION BY line_id ORDER BY at, id), 'pending') AS before
          FROM receiving_note_events WHERE kind = 'decided') p
 WHERE p.id = e.id;
ALTER TABLE receiving_note_events ENABLE TRIGGER receiving_note_events_keep;

ALTER TABLE receiving_note_events ADD CONSTRAINT receiving_note_events_decided CHECK (kind <> 'decided' OR (from_status IS NOT NULL AND status IS NOT NULL AND line_id IS NOT NULL));
CREATE INDEX receiving_note_events_decided_idx ON receiving_note_events (at DESC, id DESC) WHERE kind = 'decided';
CREATE INDEX receiving_note_events_line_idx ON receiving_note_events (line_id, at) WHERE kind = 'decided';

CREATE OR REPLACE VIEW ai.receiving_decisions AS
SELECT e.id                              AS receiving_decision_id,
       e.line_id                         AS receiving_note_line_id,
       e.note_id                         AS receiving_note_id,
       n.reference,
       p.po_number,
       p.supplier,
       n.factory,
       e.item_code,
       e.from_status                     AS from_decision,
       e.status                          AS to_decision,
       (e.from_status <> 'pending' AND e.from_status <> e.status) AS changed,
       e.hold_reason,
       e.text                            AS details,
       e.at                              AS decided_at,
       e.by_id                           AS decided_by_id,
       e.by_name                         AS decided_by_name
  FROM receiving_note_events e
  JOIN receiving_notes n ON n.id = e.note_id AND n.deleted_at IS NULL
  JOIN purchase_orders p ON p.id = n.po_id
 WHERE e.kind = 'decided';

COMMENT ON VIEW ai.receiving_decisions IS 'The history of quality receiving''s decisions: one row each time a delivered item was decided or its decision changed (a Hold decided later, a rejection accepted after sorting). The decision an item stands at now, and its quantities, are on ai.receiving_note_lines: count items there, changes here. Filter the period on decided_at.';
COMMENT ON COLUMN ai.receiving_decisions.receiving_decision_id IS 'The row''s id.';
COMMENT ON COLUMN ai.receiving_decisions.receiving_note_line_id IS 'The item decided = ai.receiving_note_lines.receiving_note_line_id (indexed).';
COMMENT ON COLUMN ai.receiving_decisions.receiving_note_id IS 'Its note = ai.receiving_notes.receiving_note_id (indexed).';
COMMENT ON COLUMN ai.receiving_decisions.reference IS 'Its note''s number (DN-26-0012).';
COMMENT ON COLUMN ai.receiving_decisions.po_number IS 'Its PO''s number.';
COMMENT ON COLUMN ai.receiving_decisions.supplier IS 'Its PO''s supplier.';
COMMENT ON COLUMN ai.receiving_decisions.factory IS 'The factory that received it.';
COMMENT ON COLUMN ai.receiving_decisions.item_code IS 'The item, as it was when decided.';
COMMENT ON COLUMN ai.receiving_decisions.from_decision IS 'The decision before: pending (its first decision) | accepted | partial | rejected | hold.';
COMMENT ON COLUMN ai.receiving_decisions.to_decision IS 'The decision given: accepted | partial | rejected | hold.';
COMMENT ON COLUMN ai.receiving_decisions.changed IS 'true when it replaced a different decision; false for a first decision, or one whose notes alone were corrected.';
COMMENT ON COLUMN ai.receiving_decisions.hold_reason IS 'Why it was put on Hold (Missing MTC…), on the rows to hold; kept here after the Hold is decided. Empty on the others.';
COMMENT ON COLUMN ai.receiving_decisions.details IS 'The decision in words: quantities, the Hold''s reason, why rejected, notes.';
COMMENT ON COLUMN ai.receiving_decisions.decided_at IS 'When it was given (indexed). A Hold''s length: from the row to hold to the item''s next row.';
COMMENT ON COLUMN ai.receiving_decisions.decided_by_id IS 'Who gave it = ai.users.user_id.';
COMMENT ON COLUMN ai.receiving_decisions.decided_by_name IS 'Who gave it.';

DO $$
DECLARE
  role text := current_database() || '_ai_materials';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role) THEN
    EXECUTE format('GRANT SELECT ON ai.receiving_decisions TO %I', role);
  END IF;
END $$;

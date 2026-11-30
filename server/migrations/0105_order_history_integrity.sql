-- §7.7.2 — the order sheet's change history kept exact under concurrency and at
-- its edges (review of 0104). Uploads, their ends and the Access sync take one
-- lock on the order sheet in turn (orderHistory.ts lockOrderSheet), so this
-- migration only adds what that needs written down:
--   • a chunk that arrives after its upload ended is recorded in it and counted;
--   • a history step that was skipped (it could not get its lock in time) is
--     noted, so a batch whose record is incomplete says so;
--   • a big sheet's Order IDs reach the upload's end in bounded chunks;
--   • a line sent twice in one file is kept as one change (first old value,
--     last new one): the batch's own earlier row may be merged away, and only
--     while that batch is being written.

ALTER TABLE order_import_batches
  ADD COLUMN rows_after_finish integer NOT NULL DEFAULT 0 CHECK (rows_after_finish >= 0);
COMMENT ON COLUMN order_import_batches.rows_after_finish IS
  'Rows of the file that arrived after the upload had ended (a late or repeated request); recorded in the batch all the same.';

-- A history step skipped: the import went on without it, so the batch's record is incomplete. `ref` is the batch's id
-- (an upload) or its sync run's id. No foreign key, so a gap is written even while the batch row is held or before the
-- batch exists.
CREATE TABLE order_history_gaps (
  id    bigserial PRIMARY KEY,
  ref   uuid NOT NULL,
  at    timestamptz NOT NULL DEFAULT now(),
  step  text NOT NULL CHECK (length(step) <= 200)
);
CREATE INDEX order_history_gaps_ref_idx ON order_history_gaps (ref);
CREATE TRIGGER order_history_gaps_no_delete BEFORE DELETE ON order_history_gaps FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();
COMMENT ON TABLE order_history_gaps IS 'History steps an import went on without (§7.7.2): the batch whose id or sync run is `ref` is incomplete.';

-- The Order IDs of an upload being ended, sent in chunks (lower case, each at most an Order ID long). Working rows:
-- cleared when the upload ends.
CREATE TABLE order_import_batch_keys (
  batch_id  uuid NOT NULL REFERENCES order_import_batches (id),
  key       text NOT NULL CHECK (length(key) <= 120),
  PRIMARY KEY (batch_id, key)
);
COMMENT ON TABLE order_import_batch_keys IS 'Order IDs of an upload not yet ended (§7.7.2), sent in chunks; cleared at its end.';

-- The history is never deleted, but for one thing: while a batch is written (the setting qc.order_history_merge names
-- it, for that transaction only), its own earlier change of a line's field may be merged away — a line a file sent
-- twice that ended as it began.
CREATE FUNCTION order_change_history_guard_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.batch_id::text = current_setting('qc.order_history_merge', true) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Hard delete is not allowed on %.', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;
DROP TRIGGER order_change_history_no_delete ON order_change_history;
CREATE TRIGGER order_change_history_no_delete BEFORE DELETE ON order_change_history FOR EACH ROW EXECUTE FUNCTION order_change_history_guard_delete();

-- Sync batches still open, closed once their run has ended (failed, or given up as stale).
CREATE INDEX order_import_batches_open_sync_idx ON order_import_batches (sync_run_id) WHERE finished_at IS NULL AND sync_run_id IS NOT NULL;

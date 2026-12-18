-- §7.7.2 — the order sheet's change history. Every upload of the order sheet
-- (Data import → Orders), every Access sync run and every "Remove all current
-- order lines" is a batch; each order line it added, changed, removed or left
-- out is a row of the history, field by field for a change (old → new, compared
-- by value: shared/orderChanges.ts). The order lines themselves are untouched by
-- it: the history only reads them before and after the import writes them.
-- Rows are never hard-deleted.

CREATE TABLE order_import_batches (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- file: an upload of the order sheet; sync: an Access sync run; clear: "Remove all current order lines".
  source             text NOT NULL CHECK (source IN ('file', 'sync', 'clear')),
  started_at         timestamptz NOT NULL DEFAULT now(),
  -- When the whole file was sent (or the sync run finished); null while it runs, or when it stopped part way.
  finished_at        timestamptz,
  -- Who uploaded it (for a sync: whoever made the integration key).
  user_id            uuid REFERENCES users (id),
  user_name          text NOT NULL,
  -- The file's name, or what the sync agent called its source.
  file_name          text CHECK (length(file_name) <= 300),
  sync_run_id        uuid UNIQUE REFERENCES order_sync_runs (id),
  -- Data rows in the file (or rows the sync read), and the rows actually sent to be written.
  rows_in_file       integer CHECK (rows_in_file >= 0),
  rows_sent          integer NOT NULL DEFAULT 0 CHECK (rows_sent >= 0),
  -- Lines, by what happened to them; field_changes counts the fields of the changed lines.
  added              integer NOT NULL DEFAULT 0 CHECK (added >= 0),
  changed            integer NOT NULL DEFAULT 0 CHECK (changed >= 0),
  removed            integer NOT NULL DEFAULT 0 CHECK (removed >= 0),
  missing            integer NOT NULL DEFAULT 0 CHECK (missing >= 0),
  field_changes      integer NOT NULL DEFAULT 0 CHECK (field_changes >= 0),
  -- Lines the file left out that were not listed one by one (when the file plainly was not the whole sheet).
  missing_not_listed integer NOT NULL DEFAULT 0 CHECK (missing_not_listed >= 0),
  note               text CHECK (length(note) <= 1000)
);
CREATE INDEX order_import_batches_started_idx ON order_import_batches (started_at DESC);
CREATE INDEX order_import_batches_user_idx ON order_import_batches (user_id) WHERE user_id IS NOT NULL;
CREATE TRIGGER order_import_batches_no_delete BEFORE DELETE ON order_import_batches FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE TABLE order_change_history (
  id               bigserial PRIMARY KEY,
  batch_id         uuid NOT NULL REFERENCES order_import_batches (id),
  at               timestamptz NOT NULL DEFAULT now(),
  order_id         uuid REFERENCES production_orders (id),
  -- The line as it was named when it changed: its ERP Order ID, order, work centre and item.
  line_key         text NOT NULL,
  order_number     text,
  work_center_code text,
  item_code        text,
  change_type      text NOT NULL CHECK (change_type IN ('added', 'changed', 'removed', 'missing')),
  -- The field's key (shared/orderChanges.ts ORDER_HISTORY_FIELDS), for a change; null for a whole line.
  field            text,
  -- Values in their compared form: numbers plain, days YYYY-MM-DD, moments ISO in UTC, text with its spaces tidied.
  old_value        text,
  new_value        text,
  note             text CHECK (length(note) <= 500),
  CHECK ((change_type = 'changed') = (field IS NOT NULL))
);
CREATE INDEX order_change_history_batch_idx ON order_change_history (batch_id, id);
CREATE INDEX order_change_history_order_idx ON order_change_history (order_id, id DESC);
-- A line's own history, its latest row first; and a search on the start of its Order ID.
CREATE INDEX order_change_history_line_idx ON order_change_history (lower(line_key) text_pattern_ops, id DESC);
CREATE INDEX order_change_history_number_idx ON order_change_history (lower(order_number) text_pattern_ops);
CREATE INDEX order_change_history_at_idx ON order_change_history (at DESC);
CREATE INDEX order_change_history_field_idx ON order_change_history (field, at DESC) WHERE field IS NOT NULL;
CREATE TRIGGER order_change_history_no_delete BEFORE DELETE ON order_change_history FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

-- A customer complaint's colour is picked from a fixed list the factory keeps
-- (Configuration → Complaint colours), not from every colour any production
-- order ever carried. Values are taken off the list (soft), never erased; a
-- complaint keeps the colour it was saved with. While the list is empty the
-- complaint still offers the orders' colours, as before.
CREATE TABLE quality_list_values (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list       text NOT NULL CHECK (list IN ('colour')),
  value      text NOT NULL CHECK (btrim(value) <> '' AND length(value) <= 120),
  position   integer NOT NULL DEFAULT 0,
  deleted_at timestamptz
);
CREATE UNIQUE INDEX quality_list_values_value_idx ON quality_list_values (list, lower(btrim(value))) WHERE deleted_at IS NULL;
CREATE TRIGGER quality_list_values_no_delete BEFORE DELETE ON quality_list_values FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

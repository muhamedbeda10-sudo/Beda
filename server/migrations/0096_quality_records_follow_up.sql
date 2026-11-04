-- NCRs and customer complaints, as the factory follows them up:
--   * each is Open or Closed (filtered on), and when it was closed;
--   * a complaint raises its external NCR when it is saved, and the two point
--     at each other (linked_record_id), so one opens the other;
--   * either can be deleted (soft, as everywhere), by those allowed to;
--   * photos belong to a section of the form (the NCR's report, correction,
--     follow-up; the complaint's details, complaint) — '' for those attached
--     before, shown where they always were;
--   * an NCR is internal or external (in its data, ncrType); the complaint's
--     dimensions and colours are lists picked from the item, no longer text.
ALTER TABLE quality_records
  ADD COLUMN status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN linked_record_id uuid REFERENCES quality_records (id),
  ADD COLUMN deleted_by_id uuid REFERENCES users (id);
CREATE INDEX quality_records_status_idx ON quality_records (kind, status, date DESC) WHERE deleted_at IS NULL;
CREATE INDEX quality_records_linked_idx ON quality_records (linked_record_id) WHERE linked_record_id IS NOT NULL;
CREATE INDEX quality_records_deleted_by_idx ON quality_records (deleted_by_id) WHERE deleted_by_id IS NOT NULL;

ALTER TABLE quality_record_images
  ADD COLUMN section text NOT NULL DEFAULT '' CHECK (section IN ('', 'report', 'correction', 'follow-up', 'details', 'complaint'));

-- An NCR whose actions were found effective is closed; every other stays open.
UPDATE quality_records SET status = 'closed', closed_at = updated_at
 WHERE kind = 'ncr' AND data->>'effectiveness' = 'Effective';
UPDATE quality_records SET data = data || '{"ncrType": "internal"}'::jsonb
 WHERE kind = 'ncr' AND NOT data ? 'ncrType';
UPDATE quality_records SET data = data || jsonb_build_object(
    'dimensions', CASE WHEN btrim(COALESCE(data->>'dimensions', '')) = '' THEN '[]'::jsonb ELSE jsonb_build_array(left(btrim(data->>'dimensions'), 200)) END,
    'colour', CASE WHEN btrim(COALESCE(data->>'colour', '')) = '' THEN '[]'::jsonb ELSE jsonb_build_array(left(btrim(data->>'colour'), 200)) END)
 WHERE kind = 'customer-complaint' AND jsonb_typeof(data->'dimensions') IS DISTINCT FROM 'array';

INSERT INTO permissions (id) VALUES ('delete-ncr'), ('delete-customer-complaint') ON CONFLICT DO NOTHING;
-- Whoever records them may delete them, to begin with; administrators change it under Users → Roles.
INSERT INTO role_permissions (role, permission)
SELECT role, CASE permission WHEN 'record-ncr' THEN 'delete-ncr' ELSE 'delete-customer-complaint' END
  FROM role_permissions WHERE permission IN ('record-ncr', 'record-customer-complaint')
ON CONFLICT DO NOTHING;

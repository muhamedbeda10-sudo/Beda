-- Concessions are corrected and deleted after they are saved, as NCRs are:
--   * a correction bumps `version` (two people editing at once: the second is
--     told), keeps who and when, and is audited field by field;
--   * a machine or a screenshot taken off a concession is marked removed, not
--     erased (rows are never hard-deleted), and comes back if it is put again;
--   * deleting is soft, by those holding delete-concession.
ALTER TABLE concessions
  ADD COLUMN version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  ADD COLUMN updated_at timestamptz,
  ADD COLUMN updated_by_id uuid REFERENCES users (id),
  ADD COLUMN updated_by_name text,
  ADD COLUMN deleted_by_id uuid REFERENCES users (id);
CREATE INDEX concessions_updated_by_idx ON concessions (updated_by_id) WHERE updated_by_id IS NOT NULL;
CREATE INDEX concessions_deleted_by_idx ON concessions (deleted_by_id) WHERE deleted_by_id IS NOT NULL;

ALTER TABLE concession_machines ADD COLUMN removed_at timestamptz;
ALTER TABLE concession_images ADD COLUMN removed_at timestamptz;
CREATE INDEX concession_images_live_image_idx ON concession_images (image_id) WHERE removed_at IS NULL;

INSERT INTO permissions (id) VALUES ('delete-concession') ON CONFLICT DO NOTHING;
-- Whoever records concessions may delete them, to begin with; administrators change it under Users → Roles.
INSERT INTO role_permissions (role, permission)
SELECT role, 'delete-concession' FROM role_permissions WHERE permission = 'record-concession'
ON CONFLICT DO NOTHING;
INSERT INTO user_permissions (user_id, permission, granted, updated_by_id, updated_by_name)
SELECT user_id, 'delete-concession', true, updated_by_id, updated_by_name FROM user_permissions
 WHERE permission = 'record-concession' AND granted
ON CONFLICT DO NOTHING;

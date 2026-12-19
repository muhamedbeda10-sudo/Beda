-- The draft is private to a turn. Neither drafts nor personal templates
-- are production records for the ai SQL reader.
ALTER TABLE ai_turns ADD COLUMN screen_context jsonb;
CREATE TABLE custom_sheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 100),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  version integer NOT NULL CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX custom_sheets_versions ON custom_sheets(user_id, lower(name), version DESC);
CREATE INDEX custom_sheets_created ON custom_sheets(created_at);
INSERT INTO permissions(id) VALUES ('create-custom-sheet') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role, permission) VALUES ('admin','create-custom-sheet'), ('supervisor','create-custom-sheet') ON CONFLICT DO NOTHING;

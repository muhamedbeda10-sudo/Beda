-- §30 — 3D: the sites. A site's racking is drawn in 3D from its layout drawing
-- (the models are code: shared/threeDSites.ts); the quality team on the site
-- pins inspection notes on it. This is their table: a note or a defect, where it
-- is on the model (in metres, in the model's axes) and in words, who wrote it,
-- whether it is still open, and the photos taken of what it is about. Rows are
-- never hard-deleted.

CREATE TABLE three_d_site_notes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id   uuid NOT NULL UNIQUE,
  -- The site's id in the code's list.
  site            text NOT NULL CHECK (btrim(site) <> '' AND length(site) <= 60),
  -- Its number on the site, counted as the notes are written: what its pin reads.
  number          integer NOT NULL CHECK (number >= 1),
  kind            text NOT NULL CHECK (kind IN ('Note', 'Defect')),
  body            text NOT NULL CHECK (btrim(body) <> '' AND length(body) <= 2000),
  x               numeric(8, 3) NOT NULL,
  y               numeric(8, 3) NOT NULL,
  z               numeric(8, 3) NOT NULL,
  -- Where it is, in words, as it was when the note was written.
  place           text NOT NULL CHECK (length(place) <= 200),
  status          text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Closed')),
  closed_at       timestamptz,
  closed_by_id    uuid REFERENCES users (id),
  closed_by_name  text,
  closing_remark  text NOT NULL DEFAULT '' CHECK (length(closing_remark) <= 2000),
  version         integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by_id   uuid NOT NULL REFERENCES users (id),
  created_by_name text NOT NULL,
  updated_at      timestamptz,
  updated_by_id   uuid REFERENCES users (id),
  updated_by_name text,
  deleted_at      timestamptz,
  deleted_by_id   uuid REFERENCES users (id),
  CHECK ((status = 'Closed') = (closed_at IS NOT NULL))
);
-- A number is given once on a site, and stays its note's after the note is deleted.
CREATE UNIQUE INDEX three_d_site_notes_number_idx ON three_d_site_notes (site, number);
-- The site's notes as the model reads them, and its counts by status and kind.
CREATE INDEX three_d_site_notes_site_idx ON three_d_site_notes (site, status, kind) WHERE deleted_at IS NULL;
CREATE INDEX three_d_site_notes_created_by_idx ON three_d_site_notes (created_by_id);
CREATE INDEX three_d_site_notes_closed_by_idx ON three_d_site_notes (closed_by_id) WHERE closed_by_id IS NOT NULL;
CREATE INDEX three_d_site_notes_updated_by_idx ON three_d_site_notes (updated_by_id) WHERE updated_by_id IS NOT NULL;
CREATE INDEX three_d_site_notes_deleted_by_idx ON three_d_site_notes (deleted_by_id) WHERE deleted_by_id IS NOT NULL;
CREATE TRIGGER three_d_site_notes_no_delete BEFORE DELETE ON three_d_site_notes FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

-- A note's photos, in the order they were taken. One taken off is marked, not erased.
CREATE TABLE three_d_site_note_images (
  note_id    uuid NOT NULL REFERENCES three_d_site_notes (id),
  image_id   uuid NOT NULL REFERENCES images (id),
  position   integer NOT NULL CHECK (position >= 0),
  removed_at timestamptz,
  PRIMARY KEY (note_id, image_id)
);
CREATE INDEX three_d_site_note_images_image_idx ON three_d_site_note_images (image_id) WHERE removed_at IS NULL;
CREATE TRIGGER three_d_site_note_images_no_delete BEFORE DELETE ON three_d_site_note_images FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

-- As with the rest of 3D, administrators start with it; they give it to the site's people under Users → Roles.
INSERT INTO permissions (id) VALUES ('record-3d-site-notes') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role, permission) VALUES ('admin'::user_role, 'record-3d-site-notes') ON CONFLICT DO NOTHING;

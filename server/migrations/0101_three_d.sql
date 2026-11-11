-- §30 — 3D, a trial. A part is a 3D model drawn from a template's parameters
-- (the APR upright of drawing H/B-1223) with its dimensions placed on it; a
-- piece is measured against it, one reading per dimension. The module writes
-- only these tables; rows are never hard-deleted.
--
--   three_d_parts            the part: its template and the model's sizes
--   three_d_part_dimensions  its dimensions: name, nominal, tolerance, where on the model
--   three_d_measurements     a piece measured against a part, with its counts and verdict
--   three_d_readings         its readings: the dimension as it was when the piece was started, and the actual
--
-- A piece keeps the part as it was when it was started (the model's sizes and
-- each dimension's name, nominal and tolerance), so correcting a part later
-- never changes what an earlier piece was judged against.

CREATE TABLE three_d_parts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
  template        text NOT NULL CHECK (template IN ('upright')),
  model_code      text NOT NULL DEFAULT '' CHECK (length(model_code) <= 60),
  item_code       text NOT NULL DEFAULT '' CHECK (length(item_code) <= 500),
  item            text NOT NULL DEFAULT '' CHECK (length(item) <= 1000),
  drawing         text NOT NULL DEFAULT '' CHECK (length(drawing) <= 200),
  params          jsonb NOT NULL CHECK (jsonb_typeof(params) = 'object'),
  version         integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by_id   uuid NOT NULL REFERENCES users (id),
  created_by_name text NOT NULL,
  updated_at      timestamptz,
  updated_by_id   uuid REFERENCES users (id),
  updated_by_name text,
  deleted_at      timestamptz,
  deleted_by_id   uuid REFERENCES users (id)
);
-- One live part of a name.
CREATE UNIQUE INDEX three_d_parts_name_idx ON three_d_parts (lower(btrim(name))) WHERE deleted_at IS NULL;
CREATE INDEX three_d_parts_created_by_idx ON three_d_parts (created_by_id);
CREATE INDEX three_d_parts_updated_by_idx ON three_d_parts (updated_by_id) WHERE updated_by_id IS NOT NULL;
CREATE INDEX three_d_parts_deleted_by_idx ON three_d_parts (deleted_by_id) WHERE deleted_by_id IS NOT NULL;
CREATE TRIGGER three_d_parts_no_delete BEFORE DELETE ON three_d_parts FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE TABLE three_d_part_dimensions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  part_id    uuid NOT NULL REFERENCES three_d_parts (id),
  name       text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
  sequence   integer NOT NULL CHECK (sequence >= 1),
  -- Where it sits on the model (a template's feature: A, B, TH…); null when it is not a place on it.
  feature    text CHECK (feature IS NULL OR (btrim(feature) <> '' AND length(feature) <= 20)),
  nominal    numeric(14, 4),
  tol_plus   numeric(14, 4) NOT NULL DEFAULT 0 CHECK (tol_plus >= 0),
  tol_minus  numeric(14, 4) NOT NULL DEFAULT 0 CHECK (tol_minus >= 0),
  unit       text NOT NULL DEFAULT 'mm' CHECK (length(unit) <= 20),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Taken off the part: kept for the pieces measured with it.
  removed_at timestamptz
);
CREATE INDEX three_d_part_dimensions_part_idx ON three_d_part_dimensions (part_id, sequence) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX three_d_part_dimensions_name_idx ON three_d_part_dimensions (part_id, lower(btrim(name))) WHERE removed_at IS NULL;
CREATE TRIGGER three_d_part_dimensions_no_delete BEFORE DELETE ON three_d_part_dimensions FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE TABLE three_d_measurements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id   uuid NOT NULL UNIQUE,
  part_id         uuid NOT NULL REFERENCES three_d_parts (id),
  -- The part as it was when the piece was started.
  part_name       text NOT NULL,
  template        text NOT NULL,
  params          jsonb NOT NULL,
  order_number    text NOT NULL DEFAULT '' CHECK (length(order_number) <= 500),
  piece_label     text NOT NULL DEFAULT '' CHECK (length(piece_label) <= 200),
  notes           text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  -- Kept as the readings are written, in the same transaction (threeD.routes.ts: recount).
  result          text NOT NULL DEFAULT 'Incomplete' CHECK (result IN ('Pass', 'Fail', 'Incomplete')),
  total_count     integer NOT NULL DEFAULT 0 CHECK (total_count >= 0),
  measured_count  integer NOT NULL DEFAULT 0 CHECK (measured_count >= 0),
  failed_count    integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  version         integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by_id   uuid NOT NULL REFERENCES users (id),
  created_by_name text NOT NULL,
  completed_at    timestamptz,
  completed_by_id uuid REFERENCES users (id),
  updated_at      timestamptz,
  deleted_at      timestamptz,
  deleted_by_id   uuid REFERENCES users (id)
);
CREATE INDEX three_d_measurements_created_idx ON three_d_measurements (created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX three_d_measurements_part_idx ON three_d_measurements (part_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX three_d_measurements_result_idx ON three_d_measurements (result, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX three_d_measurements_created_by_idx ON three_d_measurements (created_by_id);
CREATE INDEX three_d_measurements_completed_by_idx ON three_d_measurements (completed_by_id) WHERE completed_by_id IS NOT NULL;
CREATE INDEX three_d_measurements_deleted_by_idx ON three_d_measurements (deleted_by_id) WHERE deleted_by_id IS NOT NULL;
CREATE TRIGGER three_d_measurements_no_delete BEFORE DELETE ON three_d_measurements FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE TABLE three_d_readings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  measurement_id   uuid NOT NULL REFERENCES three_d_measurements (id),
  dimension_id     uuid NOT NULL REFERENCES three_d_part_dimensions (id),
  name             text NOT NULL,
  sequence         integer NOT NULL,
  feature          text,
  nominal          numeric(14, 4),
  tol_plus         numeric(14, 4) NOT NULL DEFAULT 0,
  tol_minus        numeric(14, 4) NOT NULL DEFAULT 0,
  unit             text NOT NULL DEFAULT 'mm',
  actual           numeric(14, 4),
  status           text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pass', 'Fail', 'Warning', 'Pending')),
  measured_at      timestamptz,
  measured_by_id   uuid REFERENCES users (id),
  measured_by_name text,
  UNIQUE (measurement_id, dimension_id)
);
CREATE INDEX three_d_readings_measurement_idx ON three_d_readings (measurement_id, sequence);
CREATE INDEX three_d_readings_dimension_idx ON three_d_readings (dimension_id);
CREATE INDEX three_d_readings_measured_by_idx ON three_d_readings (measured_by_id) WHERE measured_by_id IS NOT NULL;
CREATE TRIGGER three_d_readings_no_delete BEFORE DELETE ON three_d_readings FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

-- As with other new modules, administrators start with it; they give the screen,
-- measuring and the setup under Users → Roles / a person's permissions.
INSERT INTO permissions (id) VALUES ('view-3d'), ('record-3d'), ('manage-3d-setup') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role, permission)
SELECT 'admin'::user_role, p FROM unnest(ARRAY['view-3d', 'record-3d', 'manage-3d-setup']) AS p
ON CONFLICT DO NOTHING;

-- §31 — Outsource inspection: quality inspects work done at outside suppliers
-- (manufacturing, sand blasting, painting, galvanization), project by project.
--
--   outsource_projects     a project at an outside supplier: its name, start, the responsible inspector,
--                          the items and weight expected, the processes it goes through
--   outsource_items        its items (a drawing and its version, a total quantity), each Open, Hold or Closed
--   outsource_inspections  a visit to an item: the process inspected, how many pieces, and how many of them
--                          were accepted, rejected, put on hold or accepted with a concession (and who gave it);
--                          the counts add up to the pieces inspected
--   outsource_files        the files and photos of a visit, in the image store under documents/outsource/
--
-- The figures over the children (an item's visits and pieces, a project's items and
-- visits) are kept on the parents as the children are written, by statement triggers
-- that work the affected parents out again whole (as 0067, 0088 and 0093 do), so the
-- assistant's views read them without a subquery per row. Rows are never hard-deleted.

CREATE TABLE outsource_projects (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id       uuid UNIQUE,
  name                text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
  supplier            text NOT NULL DEFAULT '' CHECK (length(supplier) <= 200),
  start_date          date,
  inspector_id        uuid REFERENCES users (id),
  inspector_name      text NOT NULL DEFAULT '' CHECK (length(inspector_name) <= 200),
  planned_items       integer CHECK (planned_items IS NULL OR planned_items >= 0),
  estimated_weight_kg numeric(14, 3) CHECK (estimated_weight_kg IS NULL OR estimated_weight_kg >= 0),
  processes           text[] NOT NULL DEFAULT '{}'
                      CHECK (processes <@ ARRAY['manufacturing', 'sand-blasting', 'painting', 'galvanization']::text[]),
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  notes               text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  -- Kept by the triggers below from its live items.
  items               integer NOT NULL DEFAULT 0,
  items_open          integer NOT NULL DEFAULT 0,
  items_hold          integer NOT NULL DEFAULT 0,
  items_closed        integer NOT NULL DEFAULT 0,
  inspections         integer NOT NULL DEFAULT 0,
  qty_inspected       bigint NOT NULL DEFAULT 0,
  qty_accepted        bigint NOT NULL DEFAULT 0,
  qty_rejected        bigint NOT NULL DEFAULT 0,
  qty_hold            bigint NOT NULL DEFAULT 0,
  qty_concession      bigint NOT NULL DEFAULT 0,
  last_inspected_on   date,
  version             integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at          timestamptz NOT NULL DEFAULT now(),
  created_by_id       uuid NOT NULL REFERENCES users (id),
  created_by_name     text NOT NULL,
  updated_at          timestamptz,
  updated_by_id       uuid REFERENCES users (id),
  updated_by_name     text,
  deleted_at          timestamptz,
  deleted_by_id       uuid REFERENCES users (id)
);
CREATE UNIQUE INDEX outsource_projects_name_idx ON outsource_projects (lower(btrim(name))) WHERE deleted_at IS NULL;
CREATE INDEX outsource_projects_created_idx ON outsource_projects (created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX outsource_projects_status_idx ON outsource_projects (status, start_date DESC) WHERE deleted_at IS NULL;
CREATE INDEX outsource_projects_start_idx ON outsource_projects (start_date) WHERE deleted_at IS NULL;
CREATE INDEX outsource_projects_inspector_idx ON outsource_projects (inspector_id) WHERE inspector_id IS NOT NULL;
CREATE INDEX outsource_projects_created_by_idx ON outsource_projects (created_by_id);
CREATE INDEX outsource_projects_updated_by_idx ON outsource_projects (updated_by_id) WHERE updated_by_id IS NOT NULL;
CREATE INDEX outsource_projects_deleted_by_idx ON outsource_projects (deleted_by_id) WHERE deleted_by_id IS NOT NULL;
CREATE TRIGGER outsource_projects_no_delete BEFORE DELETE ON outsource_projects FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE TABLE outsource_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id     uuid UNIQUE,
  project_id        uuid NOT NULL REFERENCES outsource_projects (id),
  -- Nothing is required: an item may be known only by its drawing, or only by its name.
  name              text NOT NULL DEFAULT '' CHECK (length(name) <= 200),
  drawing_no        text NOT NULL DEFAULT '' CHECK (length(drawing_no) <= 200),
  drawing_rev       text NOT NULL DEFAULT '' CHECK (length(drawing_rev) <= 40),
  total_qty         integer CHECK (total_qty IS NULL OR total_qty >= 0),
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'hold', 'closed')),
  notes             text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  -- Kept by the triggers below from its live inspections.
  inspections       integer NOT NULL DEFAULT 0,
  qty_inspected     bigint NOT NULL DEFAULT 0,
  qty_accepted      bigint NOT NULL DEFAULT 0,
  qty_rejected      bigint NOT NULL DEFAULT 0,
  qty_hold          bigint NOT NULL DEFAULT 0,
  qty_concession    bigint NOT NULL DEFAULT 0,
  last_inspected_on date,
  last_process      text,
  version           integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by_id     uuid NOT NULL REFERENCES users (id),
  created_by_name   text NOT NULL,
  updated_at        timestamptz,
  updated_by_id     uuid REFERENCES users (id),
  updated_by_name   text,
  deleted_at        timestamptz,
  deleted_by_id     uuid REFERENCES users (id)
);
CREATE INDEX outsource_items_project_idx ON outsource_items (project_id, status, created_at) WHERE deleted_at IS NULL;
CREATE INDEX outsource_items_project_all_idx ON outsource_items (project_id);
CREATE INDEX outsource_items_created_idx ON outsource_items (created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX outsource_items_drawing_idx ON outsource_items (lower(btrim(drawing_no))) WHERE deleted_at IS NULL;
CREATE INDEX outsource_items_created_by_idx ON outsource_items (created_by_id);
CREATE INDEX outsource_items_updated_by_idx ON outsource_items (updated_by_id) WHERE updated_by_id IS NOT NULL;
CREATE INDEX outsource_items_deleted_by_idx ON outsource_items (deleted_by_id) WHERE deleted_by_id IS NOT NULL;
CREATE TRIGGER outsource_items_no_delete BEFORE DELETE ON outsource_items FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE TABLE outsource_inspections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id   uuid UNIQUE,
  item_id         uuid NOT NULL REFERENCES outsource_items (id),
  project_id      uuid NOT NULL REFERENCES outsource_projects (id),
  inspected_on    date NOT NULL,
  process         text NOT NULL CHECK (process IN ('manufacturing', 'sand-blasting', 'painting', 'galvanization')),
  qty_inspected   integer NOT NULL CHECK (qty_inspected > 0),
  qty_accepted    integer NOT NULL DEFAULT 0 CHECK (qty_accepted >= 0),
  qty_rejected    integer NOT NULL DEFAULT 0 CHECK (qty_rejected >= 0),
  qty_hold        integer NOT NULL DEFAULT 0 CHECK (qty_hold >= 0),
  qty_concession  integer NOT NULL DEFAULT 0 CHECK (qty_concession >= 0),
  concession_by   text NOT NULL DEFAULT '' CHECK (length(concession_by) <= 200),
  notes           text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  -- Kept by the triggers below from its live files.
  files           integer NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by_id   uuid NOT NULL REFERENCES users (id),
  created_by_name text NOT NULL,
  updated_at      timestamptz,
  updated_by_id   uuid REFERENCES users (id),
  updated_by_name text,
  deleted_at      timestamptz,
  deleted_by_id   uuid REFERENCES users (id),
  -- The decision covers every piece inspected, once.
  CONSTRAINT outsource_inspections_counts_add_up CHECK (qty_accepted + qty_rejected + qty_hold + qty_concession = qty_inspected),
  -- A concession names who gave it.
  CONSTRAINT outsource_inspections_concession_by CHECK (qty_concession = 0 OR btrim(concession_by) <> '')
);
CREATE INDEX outsource_inspections_item_idx ON outsource_inspections (item_id, inspected_on DESC, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX outsource_inspections_item_all_idx ON outsource_inspections (item_id);
CREATE INDEX outsource_inspections_project_idx ON outsource_inspections (project_id, inspected_on DESC) WHERE deleted_at IS NULL;
CREATE INDEX outsource_inspections_project_all_idx ON outsource_inspections (project_id);
CREATE INDEX outsource_inspections_day_idx ON outsource_inspections (inspected_on DESC) WHERE deleted_at IS NULL;
CREATE INDEX outsource_inspections_created_idx ON outsource_inspections (created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX outsource_inspections_created_by_idx ON outsource_inspections (created_by_id);
CREATE INDEX outsource_inspections_updated_by_idx ON outsource_inspections (updated_by_id) WHERE updated_by_id IS NOT NULL;
CREATE INDEX outsource_inspections_deleted_by_idx ON outsource_inspections (deleted_by_id) WHERE deleted_by_id IS NOT NULL;
CREATE TRIGGER outsource_inspections_no_delete BEFORE DELETE ON outsource_inspections FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE TABLE outsource_files (
  id               uuid PRIMARY KEY,
  inspection_id    uuid NOT NULL REFERENCES outsource_inspections (id),
  storage_key      text NOT NULL UNIQUE,
  driver           image_driver NOT NULL,
  file_name        text NOT NULL CHECK (length(file_name) <= 255),
  content_type     text NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  byte_size        integer NOT NULL CHECK (byte_size > 0),
  sha256           text NOT NULL,
  uploaded_by_id   uuid NOT NULL REFERENCES users (id),
  uploaded_by_name text NOT NULL,
  uploaded_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  deleted_by_name  text NOT NULL DEFAULT ''
);
CREATE INDEX outsource_files_inspection_idx ON outsource_files (inspection_id, uploaded_at) WHERE deleted_at IS NULL;
CREATE INDEX outsource_files_inspection_all_idx ON outsource_files (inspection_id);
CREATE INDEX outsource_files_uploaded_by_idx ON outsource_files (uploaded_by_id);
CREATE TRIGGER outsource_files_no_delete BEFORE DELETE ON outsource_files FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

-- ---- The figures, kept as the record is written ------------------------------------------------

-- A visit's files.
CREATE FUNCTION outsource_inspections_refresh(ids uuid[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN; END IF;
  -- One save at a time per visit: the next works its figure out after this one is committed.
  PERFORM 1 FROM outsource_inspections WHERE id = ANY (ids) ORDER BY id FOR UPDATE;
  UPDATE outsource_inspections i SET files = x.files
  FROM (
    SELECT v.id, (SELECT count(*)::int FROM outsource_files f WHERE f.inspection_id = v.id AND f.deleted_at IS NULL) AS files
      FROM unnest(ids) AS v(id)
  ) x
  WHERE i.id = x.id AND i.files IS DISTINCT FROM x.files;
END
$$;

-- An item's visits and pieces.
CREATE FUNCTION outsource_items_refresh(ids uuid[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN; END IF;
  PERFORM 1 FROM outsource_items WHERE id = ANY (ids) ORDER BY id FOR UPDATE;
  UPDATE outsource_items t SET inspections = x.inspections, qty_inspected = x.qty_inspected, qty_accepted = x.qty_accepted,
         qty_rejected = x.qty_rejected, qty_hold = x.qty_hold, qty_concession = x.qty_concession,
         last_inspected_on = x.last_inspected_on, last_process = x.last_process
  FROM (
    SELECT v.id, a.inspections, a.qty_inspected, a.qty_accepted, a.qty_rejected, a.qty_hold, a.qty_concession, a.last_inspected_on, l.process AS last_process
      FROM unnest(ids) AS v(id)
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS inspections,
               COALESCE(sum(i.qty_inspected), 0)::bigint AS qty_inspected,
               COALESCE(sum(i.qty_accepted), 0)::bigint AS qty_accepted,
               COALESCE(sum(i.qty_rejected), 0)::bigint AS qty_rejected,
               COALESCE(sum(i.qty_hold), 0)::bigint AS qty_hold,
               COALESCE(sum(i.qty_concession), 0)::bigint AS qty_concession,
               max(i.inspected_on) AS last_inspected_on
          FROM outsource_inspections i WHERE i.item_id = v.id AND i.deleted_at IS NULL
      ) a
      LEFT JOIN LATERAL (
        SELECT i.process FROM outsource_inspections i WHERE i.item_id = v.id AND i.deleted_at IS NULL
         ORDER BY i.inspected_on DESC, i.created_at DESC, i.id DESC LIMIT 1
      ) l ON true
  ) x
  WHERE t.id = x.id
    AND (t.inspections, t.qty_inspected, t.qty_accepted, t.qty_rejected, t.qty_hold, t.qty_concession, t.last_inspected_on, t.last_process)
        IS DISTINCT FROM (x.inspections, x.qty_inspected, x.qty_accepted, x.qty_rejected, x.qty_hold, x.qty_concession, x.last_inspected_on, x.last_process);
END
$$;

-- A project's items, by status, and their figures summed.
CREATE FUNCTION outsource_projects_refresh(ids uuid[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN; END IF;
  PERFORM 1 FROM outsource_projects WHERE id = ANY (ids) ORDER BY id FOR UPDATE;
  UPDATE outsource_projects p SET items = x.items, items_open = x.items_open, items_hold = x.items_hold, items_closed = x.items_closed,
         inspections = x.inspections, qty_inspected = x.qty_inspected, qty_accepted = x.qty_accepted, qty_rejected = x.qty_rejected,
         qty_hold = x.qty_hold, qty_concession = x.qty_concession, last_inspected_on = x.last_inspected_on
  FROM (
    SELECT v.id,
           count(t.id)::int AS items,
           count(t.id) FILTER (WHERE t.status = 'open')::int AS items_open,
           count(t.id) FILTER (WHERE t.status = 'hold')::int AS items_hold,
           count(t.id) FILTER (WHERE t.status = 'closed')::int AS items_closed,
           COALESCE(sum(t.inspections), 0)::int AS inspections,
           COALESCE(sum(t.qty_inspected), 0)::bigint AS qty_inspected,
           COALESCE(sum(t.qty_accepted), 0)::bigint AS qty_accepted,
           COALESCE(sum(t.qty_rejected), 0)::bigint AS qty_rejected,
           COALESCE(sum(t.qty_hold), 0)::bigint AS qty_hold,
           COALESCE(sum(t.qty_concession), 0)::bigint AS qty_concession,
           max(t.last_inspected_on) AS last_inspected_on
      FROM unnest(ids) AS v(id)
      LEFT JOIN outsource_items t ON t.project_id = v.id AND t.deleted_at IS NULL
     GROUP BY v.id
  ) x
  WHERE p.id = x.id
    AND (p.items, p.items_open, p.items_hold, p.items_closed, p.inspections, p.qty_inspected, p.qty_accepted, p.qty_rejected, p.qty_hold, p.qty_concession, p.last_inspected_on)
        IS DISTINCT FROM (x.items, x.items_open, x.items_hold, x.items_closed, x.inspections, x.qty_inspected, x.qty_accepted, x.qty_rejected, x.qty_hold, x.qty_concession, x.last_inspected_on);
END
$$;

CREATE FUNCTION outsource_files_after_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT inspection_id) INTO ids FROM new_rows;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT inspection_id) INTO ids FROM old_rows;
  ELSE
    SELECT array_agg(DISTINCT inspection_id) INTO ids FROM (SELECT inspection_id FROM new_rows UNION SELECT inspection_id FROM old_rows) x;
  END IF;
  PERFORM outsource_inspections_refresh(ids);
  RETURN NULL;
END
$$;
CREATE TRIGGER outsource_files_rollups_ins AFTER INSERT ON outsource_files REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_files_after_change();
CREATE TRIGGER outsource_files_rollups_upd AFTER UPDATE ON outsource_files REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_files_after_change();
CREATE TRIGGER outsource_files_rollups_del AFTER DELETE ON outsource_files REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_files_after_change();

CREATE FUNCTION outsource_inspections_after_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT item_id) INTO ids FROM new_rows;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT item_id) INTO ids FROM old_rows;
  ELSE
    SELECT array_agg(DISTINCT item_id) INTO ids FROM (SELECT item_id FROM new_rows UNION SELECT item_id FROM old_rows) x;
  END IF;
  PERFORM outsource_items_refresh(ids);
  RETURN NULL;
END
$$;
CREATE TRIGGER outsource_inspections_rollups_ins AFTER INSERT ON outsource_inspections REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_inspections_after_change();
CREATE TRIGGER outsource_inspections_rollups_upd AFTER UPDATE ON outsource_inspections REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_inspections_after_change();
CREATE TRIGGER outsource_inspections_rollups_del AFTER DELETE ON outsource_inspections REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_inspections_after_change();

CREATE FUNCTION outsource_items_after_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT project_id) INTO ids FROM new_rows;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT project_id) INTO ids FROM old_rows;
  ELSE
    SELECT array_agg(DISTINCT project_id) INTO ids FROM (SELECT project_id FROM new_rows UNION SELECT project_id FROM old_rows) x;
  END IF;
  PERFORM outsource_projects_refresh(ids);
  RETURN NULL;
END
$$;
CREATE TRIGGER outsource_items_rollups_ins AFTER INSERT ON outsource_items REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_items_after_change();
CREATE TRIGGER outsource_items_rollups_upd AFTER UPDATE ON outsource_items REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_items_after_change();
CREATE TRIGGER outsource_items_rollups_del AFTER DELETE ON outsource_items REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION outsource_items_after_change();

REVOKE EXECUTE ON FUNCTION outsource_inspections_refresh(uuid[]), outsource_items_refresh(uuid[]), outsource_projects_refresh(uuid[]),
  outsource_files_after_change(), outsource_inspections_after_change(), outsource_items_after_change() FROM PUBLIC;

-- ---- Who may ----------------------------------------------------------------------------------

-- The screen and recording for quality's inspectors and supervisors; deleting for administrators.
INSERT INTO permissions (id) VALUES ('view-outsource'), ('record-outsource'), ('manage-outsource') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role, permission) VALUES
  ('admin', 'view-outsource'), ('admin', 'record-outsource'), ('admin', 'manage-outsource'),
  ('supervisor', 'view-outsource'), ('supervisor', 'record-outsource'),
  ('inspector', 'view-outsource'), ('inspector', 'record-outsource')
ON CONFLICT DO NOTHING;

-- ---- The assistant's views ------------------------------------------------------------------------

CREATE OR REPLACE VIEW ai.outsource_projects AS
SELECT p.id                          AS project_id,
       p.name                        AS project,
       p.supplier,
       p.start_date,
       p.inspector_name              AS inspector,
       p.planned_items,
       p.estimated_weight_kg::float8 AS estimated_weight_kg,
       p.processes,
       p.status,
       p.items,
       p.items_open,
       p.items_hold,
       p.items_closed,
       p.inspections,
       p.qty_inspected,
       p.qty_accepted,
       p.qty_rejected,
       p.qty_hold,
       p.qty_concession,
       p.last_inspected_on,
       p.notes,
       p.created_at                  AS recorded_at,
       p.updated_at
  FROM outsource_projects p
 WHERE p.deleted_at IS NULL;

COMMENT ON VIEW ai.outsource_projects IS 'Outsource inspection (QA → Outsource): the projects whose work is done at outside suppliers (manufacturing, sand blasting, painting, galvanization) and that quality inspects there, one row per project, with its items and visits counted (kept as they are written: read the figures here, never count ai.outsource_items or ai.outsource_inspections again for them). Items: ai.outsource_items; visits: ai.outsource_inspections.';
COMMENT ON COLUMN ai.outsource_projects.project_id IS 'The project''s id = ai.outsource_items.project_id = ai.outsource_inspections.project_id.';
COMMENT ON COLUMN ai.outsource_projects.project IS 'The project''s name (unique, case-insensitive), e.g. Imdad Primage.';
COMMENT ON COLUMN ai.outsource_projects.supplier IS 'The outside supplier or workshop doing the work, when written; empty otherwise.';
COMMENT ON COLUMN ai.outsource_projects.start_date IS 'The day the project started (indexed); null when not given.';
COMMENT ON COLUMN ai.outsource_projects.inspector IS 'The quality inspector responsible for it.';
COMMENT ON COLUMN ai.outsource_projects.planned_items IS 'How many items the project was expected to have, as written when it was set up (optional); the items recorded so far are items.';
COMMENT ON COLUMN ai.outsource_projects.estimated_weight_kg IS 'Its estimated weight in kg (optional).';
COMMENT ON COLUMN ai.outsource_projects.processes IS 'The processes the project goes through, a text[] of manufacturing | sand-blasting | painting | galvanization: WHERE ''painting'' = ANY(processes).';
COMMENT ON COLUMN ai.outsource_projects.status IS 'open | closed.';
COMMENT ON COLUMN ai.outsource_projects.items IS 'Its items recorded (live).';
COMMENT ON COLUMN ai.outsource_projects.items_open IS 'Its items still open.';
COMMENT ON COLUMN ai.outsource_projects.items_hold IS 'Its items on hold.';
COMMENT ON COLUMN ai.outsource_projects.items_closed IS 'Its items closed (finished).';
COMMENT ON COLUMN ai.outsource_projects.inspections IS 'Visits (inspections) recorded over all its items.';
COMMENT ON COLUMN ai.outsource_projects.qty_inspected IS 'Pieces inspected over all its visits (a piece seen on two visits counts twice).';
COMMENT ON COLUMN ai.outsource_projects.qty_accepted IS 'Of those, accepted.';
COMMENT ON COLUMN ai.outsource_projects.qty_rejected IS 'Of those, rejected.';
COMMENT ON COLUMN ai.outsource_projects.qty_hold IS 'Of those, put on hold.';
COMMENT ON COLUMN ai.outsource_projects.qty_concession IS 'Of those, accepted with a concession.';
COMMENT ON COLUMN ai.outsource_projects.last_inspected_on IS 'Its latest visit''s day; null when never inspected.';
COMMENT ON COLUMN ai.outsource_projects.notes IS 'Free notes.';
COMMENT ON COLUMN ai.outsource_projects.recorded_at IS 'When it was entered in the app (indexed).';
COMMENT ON COLUMN ai.outsource_projects.updated_at IS 'When it was last changed; null when never.';

CREATE OR REPLACE VIEW ai.outsource_items AS
SELECT t.id                 AS item_id,
       t.project_id,
       p.name               AS project,
       t.name               AS item,
       t.drawing_no,
       t.drawing_rev,
       t.total_qty,
       t.status,
       t.inspections,
       t.qty_inspected,
       t.qty_accepted,
       t.qty_rejected,
       t.qty_hold,
       t.qty_concession,
       t.last_inspected_on,
       t.last_process,
       t.notes,
       t.created_at         AS recorded_at,
       t.updated_at
  FROM outsource_items t
  JOIN outsource_projects p ON p.id = t.project_id AND p.deleted_at IS NULL
 WHERE t.deleted_at IS NULL;

COMMENT ON VIEW ai.outsource_items IS 'The items of the outsource projects (one row per item: a drawing and its version, a total quantity) with their visits and pieces counted, kept as the visits are written: read them here. Open items are still being worked on; closed ones are finished. Join ai.outsource_projects on project_id; the visits: ai.outsource_inspections on item_id.';
COMMENT ON COLUMN ai.outsource_items.item_id IS 'The item''s id = ai.outsource_inspections.item_id.';
COMMENT ON COLUMN ai.outsource_items.project_id IS 'Its project = ai.outsource_projects.project_id.';
COMMENT ON COLUMN ai.outsource_items.project IS 'Its project''s name.';
COMMENT ON COLUMN ai.outsource_items.item IS 'The item''s name as written; may be empty (nothing on an item is required).';
COMMENT ON COLUMN ai.outsource_items.drawing_no IS 'Its drawing number; may be empty.';
COMMENT ON COLUMN ai.outsource_items.drawing_rev IS 'Its drawing''s version (revision); may be empty.';
COMMENT ON COLUMN ai.outsource_items.total_qty IS 'The item''s total quantity in pieces, when known; null when not (often).';
COMMENT ON COLUMN ai.outsource_items.status IS 'open | hold | closed (finished: it leaves the working list).';
COMMENT ON COLUMN ai.outsource_items.inspections IS 'Visits (inspections) recorded on it.';
COMMENT ON COLUMN ai.outsource_items.qty_inspected IS 'Pieces inspected over its visits (a piece seen on two visits counts twice).';
COMMENT ON COLUMN ai.outsource_items.qty_accepted IS 'Of those, accepted.';
COMMENT ON COLUMN ai.outsource_items.qty_rejected IS 'Of those, rejected.';
COMMENT ON COLUMN ai.outsource_items.qty_hold IS 'Of those, put on hold.';
COMMENT ON COLUMN ai.outsource_items.qty_concession IS 'Of those, accepted with a concession.';
COMMENT ON COLUMN ai.outsource_items.last_inspected_on IS 'Its latest visit''s day; null when never inspected.';
COMMENT ON COLUMN ai.outsource_items.last_process IS 'The process inspected on its latest visit (manufacturing | sand-blasting | painting | galvanization); null when never inspected.';
COMMENT ON COLUMN ai.outsource_items.notes IS 'Free notes.';
COMMENT ON COLUMN ai.outsource_items.recorded_at IS 'When it was entered in the app (indexed).';
COMMENT ON COLUMN ai.outsource_items.updated_at IS 'When it was last changed; null when never.';

CREATE OR REPLACE VIEW ai.outsource_inspections AS
SELECT i.id                 AS inspection_id,
       i.item_id,
       i.project_id,
       p.name               AS project,
       t.name               AS item,
       t.drawing_no,
       t.drawing_rev,
       i.inspected_on,
       i.process,
       i.qty_inspected,
       i.qty_accepted,
       i.qty_rejected,
       i.qty_hold,
       i.qty_concession,
       i.concession_by,
       i.notes,
       i.files,
       i.created_by_name    AS inspector,
       i.created_at         AS recorded_at,
       i.updated_at
  FROM outsource_inspections i
  JOIN outsource_items t ON t.id = i.item_id AND t.deleted_at IS NULL
  JOIN outsource_projects p ON p.id = i.project_id AND p.deleted_at IS NULL
 WHERE i.deleted_at IS NULL;

COMMENT ON VIEW ai.outsource_inspections IS 'Each visit to an outsource item (one row per inspection): the process inspected that time, the pieces inspected and the decision on them — accepted, rejected, hold, concession — whose counts add up to qty_inspected. An item is often visited several times before it is closed. Filter the period on inspected_on (indexed); join ai.outsource_items on item_id, ai.outsource_projects on project_id.';
COMMENT ON COLUMN ai.outsource_inspections.inspection_id IS 'The visit''s id.';
COMMENT ON COLUMN ai.outsource_inspections.item_id IS 'Its item = ai.outsource_items.item_id.';
COMMENT ON COLUMN ai.outsource_inspections.project_id IS 'Its project = ai.outsource_projects.project_id.';
COMMENT ON COLUMN ai.outsource_inspections.project IS 'Its project''s name.';
COMMENT ON COLUMN ai.outsource_inspections.item IS 'Its item''s name; may be empty.';
COMMENT ON COLUMN ai.outsource_inspections.drawing_no IS 'Its item''s drawing number; may be empty.';
COMMENT ON COLUMN ai.outsource_inspections.drawing_rev IS 'Its item''s drawing version; may be empty.';
COMMENT ON COLUMN ai.outsource_inspections.inspected_on IS 'The day of the visit (indexed; the factory''s calendar day, Africa/Cairo).';
COMMENT ON COLUMN ai.outsource_inspections.process IS 'The process inspected this time: manufacturing | sand-blasting | painting | galvanization.';
COMMENT ON COLUMN ai.outsource_inspections.qty_inspected IS 'Pieces inspected on this visit (more than 0).';
COMMENT ON COLUMN ai.outsource_inspections.qty_accepted IS 'Of those, accepted.';
COMMENT ON COLUMN ai.outsource_inspections.qty_rejected IS 'Of those, rejected.';
COMMENT ON COLUMN ai.outsource_inspections.qty_hold IS 'Of those, put on hold.';
COMMENT ON COLUMN ai.outsource_inspections.qty_concession IS 'Of those, accepted with a concession (concession_by names who gave it).';
COMMENT ON COLUMN ai.outsource_inspections.concession_by IS 'Who gave the concession; empty when there is none.';
COMMENT ON COLUMN ai.outsource_inspections.notes IS 'The inspector''s notes.';
COMMENT ON COLUMN ai.outsource_inspections.files IS 'Files and photos attached to the visit (kept as they are attached).';
COMMENT ON COLUMN ai.outsource_inspections.inspector IS 'Who recorded the visit.';
COMMENT ON COLUMN ai.outsource_inspections.recorded_at IS 'When it was entered in the app (indexed).';
COMMENT ON COLUMN ai.outsource_inspections.updated_at IS 'When it was last corrected; null when never.';

-- The materials domain holds them, with the suppliers' evaluation (0093).
DO $$
DECLARE
  role text := current_database() || '_ai_materials';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role) THEN
    EXECUTE format('GRANT SELECT ON ai.outsource_projects, ai.outsource_items, ai.outsource_inspections TO %I', role);
  END IF;
END $$;

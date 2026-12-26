-- Forms: the forms issued. Each is kept as it was printed (its pages), with the records it was filled from, the
-- changes made before printing, who issued it and when. An issued form is never changed or removed.
CREATE TABLE issued_forms (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number         bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  submission_id  uuid NOT NULL UNIQUE,
  codes          text[] NOT NULL CHECK (cardinality(codes) > 0),
  day            date NOT NULL,
  order_number   text NOT NULL,
  items          text[] NOT NULL,
  machine        text NOT NULL,
  factory        text NOT NULL,
  pages          jsonb NOT NULL CHECK (jsonb_typeof(pages) = 'array'),
  edits          jsonb NOT NULL CHECK (jsonb_typeof(edits) = 'array'),
  -- The records as they were, the inspection sessions named in them included.
  records        jsonb NOT NULL CHECK (jsonb_typeof(records) = 'array'),
  issued_at      timestamptz NOT NULL DEFAULT now(),
  issued_by_id   uuid NOT NULL REFERENCES users (id),
  issued_by_name text NOT NULL
);
CREATE INDEX issued_forms_day_idx ON issued_forms (day);
CREATE TRIGGER issued_forms_no_delete BEFORE DELETE ON issued_forms FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE FUNCTION forbid_issued_form_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'An issued form is not changed: issue another.';
END $$;
CREATE TRIGGER issued_forms_no_update BEFORE UPDATE ON issued_forms FOR EACH ROW EXECUTE FUNCTION forbid_issued_form_change();

-- Administrators only, as the owner decided.
INSERT INTO permissions (id) VALUES ('issue-forms');
INSERT INTO role_permissions (role, permission) VALUES ('admin', 'issue-forms');

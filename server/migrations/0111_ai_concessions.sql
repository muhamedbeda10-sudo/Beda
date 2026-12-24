-- The assistant reads the concessions (QA → Concessions, 0081): ai.concessions, in a domain of its own.
--
-- Unlike the other domains nobody ticks this one: it follows the page's own permission, view-concessions, read on
-- every request (server/src/ai/access.ts). It is therefore never stored on ai_access: the list of domains its check
-- allows (ai_access_domains) stays as it is.

-- *_at of the view, for the period and the newest first.
CREATE INDEX concessions_created_idx ON concessions (created_at DESC, id DESC) WHERE deleted_at IS NULL;

CREATE OR REPLACE VIEW ai.concessions AS
SELECT c.id                AS concession_id,
       c.date              AS concession_date,
       c.order_number,
       c.customer,
       c.item_code,
       c.item,
       c.description,
       c.quantity,
       c.category_name     AS category,
       c.concession_by,
       c.factories,
       m.machines,
       m.machine_keys,
       (SELECT count(*)::int FROM concession_images i WHERE i.concession_id = c.id AND i.removed_at IS NULL) AS photos,
       c.created_by_name   AS recorded_by,
       c.created_at        AS recorded_at,
       c.updated_by_name   AS updated_by,
       c.updated_at
  FROM concessions c
  LEFT JOIN LATERAL (
    SELECT array_agg(COALESCE(NULLIF(x.display_name, ''), x.code) ORDER BY x.position) AS machines,
           array_agg(ai.machine_key(x.code) ORDER BY x.position) AS machine_keys
      FROM concession_machines x WHERE x.concession_id = c.id AND x.removed_at IS NULL
  ) m ON true
 WHERE c.deleted_at IS NULL;

COMMENT ON VIEW ai.concessions IS 'Concessions (QA → Concessions): a deviation from the drawing or the standard that was accepted as it is, one row per concession, with who gave it, for which order and item, and on which machines. Independent of the concession counts of outsource visits (ai.outsource_inspections) and of the defects'' dispositions (ai.defects). Filter the period on concession_date (indexed).';
COMMENT ON COLUMN ai.concessions.concession_id IS 'The concession''s id.';
COMMENT ON COLUMN ai.concessions.concession_date IS 'The day of the concession, as written on it (indexed): filter the period here.';
COMMENT ON COLUMN ai.concessions.order_number IS 'The order number it is for (= ai.order_lines.order_number, compare lower(btrim(…)); one order has several lines, so do not join to count). Empty on the concessions recorded before orders were asked for.';
COMMENT ON COLUMN ai.concessions.customer IS 'The customer, as it stood when recorded.';
COMMENT ON COLUMN ai.concessions.item_code IS 'The item''s code, as it stood when recorded; may be empty.';
COMMENT ON COLUMN ai.concessions.item IS 'The item''s name, as it stood when recorded.';
COMMENT ON COLUMN ai.concessions.description IS 'What was accepted, in the words of whoever recorded it (Arabic or English).';
COMMENT ON COLUMN ai.concessions.quantity IS 'The quantity it covers, as TEXT typed freely ("250 pcs", "all stock"). Never sum it as it is: list it, or say how many could be read as a number and how many could not.';
COMMENT ON COLUMN ai.concessions.category IS 'Its category: Material Change, Dimension Concession, Visual Concession, or one the users added.';
COMMENT ON COLUMN ai.concessions.concession_by IS 'Who gave (granted) the concession, typed by hand: the same person may be spelled in more than one way.';
COMMENT ON COLUMN ai.concessions.factories IS 'The factories it covers, a text[]: WHERE ''LM1'' = ANY(factories). A concession for two factories counts in both.';
COMMENT ON COLUMN ai.concessions.machines IS 'The machines it covers, by name, a text[].';
COMMENT ON COLUMN ai.concessions.machine_keys IS 'The same machines by key, in the same order, a text[]: WHERE ai.machine_key(''24'') = ANY(machine_keys). A concession for two machines counts for both.';
COMMENT ON COLUMN ai.concessions.photos IS 'Photos and screenshots attached to it (seen on the Concessions page).';
COMMENT ON COLUMN ai.concessions.recorded_by IS 'Who entered it in the app (not who gave it: concession_by).';
COMMENT ON COLUMN ai.concessions.recorded_at IS 'When it was entered in the app (indexed).';
COMMENT ON COLUMN ai.concessions.updated_by IS 'Who last corrected it; null when never.';
COMMENT ON COLUMN ai.concessions.updated_at IS 'When it was last corrected; null when never.';

-- The audit trail carries what a concession said before and after each correction: with a domain of their own it no
-- longer shows them. Everything else of the view stays as it was (0036).
CREATE OR REPLACE VIEW ai.audit_log WITH (security_barrier = true) AS
SELECT a.id                                   AS audit_id,
       a.at,
       (a.at AT TIME ZONE current_setting('TimeZone'))::date AS day,
       a.user_id,
       a.user_name,
       a.action::text                         AS action,
       a.entity,
       a.entity_id,
       a.field,
       a.old_value,
       a.new_value,
       a.order_number,
       a.item,
       a.work_center_code                     AS machine_code,
       CASE WHEN a.work_center_code IS NULL THEN NULL
            ELSE COALESCE(NULLIF(btrim(m.display_name), ''), 'Machine ' || a.work_center_code) END AS machine,
       a.session_id,
       a.sample_id
  FROM audit_log a
  LEFT JOIN machines m ON lower(m.code) = lower(a.work_center_code) AND m.deleted_at IS NULL
 WHERE a.deleted_at IS NULL
   AND a.entity NOT IN ('AiAssistant', 'AiAccess', 'AiReport', 'Automation', 'Notice', 'ChatGroup', 'Concession')
   AND NOT (a.entity = 'AppSettings' AND a.entity_id LIKE 'ai%');

-- ---- The domain role, and the retirement of the six-bit combinations ----------------------------------
-- As 0075: one role without LOGIN holding exactly the domain's view. The combinations the API signs in as are its
-- own to make at start, so the sixty-three six-bit ones are taken back and dropped here.

DO $$
DECLARE
  db   text := current_database();
  role text := current_database() || '_ai_concessions';
  old  text;
  i    int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role) THEN
    BEGIN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS', role);
    EXCEPTION WHEN duplicate_object THEN
      NULL; -- another instance created it a moment ago
    END;
  END IF;
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA ai FROM %I', role);
  EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ai FROM %I', role);
  EXECUTE format('REVOKE ALL ON SCHEMA ai FROM %I', role);
  EXECUTE format('GRANT SELECT ON ai.concessions TO %I', role);

  FOR i IN 1..63 LOOP
    old := db || '_ai_r_' || (i::bit(6))::text;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = old) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA ai FROM %I', old);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA ai_saved FROM %I', old);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ai FROM %I', old);
      EXECUTE format('REVOKE ALL ON SCHEMA ai FROM %I', old);
      EXECUTE format('REVOKE ALL ON SCHEMA ai_saved FROM %I', old);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA ai REVOKE ALL ON TABLES FROM %I', old);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA ai REVOKE ALL ON FUNCTIONS FROM %I', old);
      BEGIN
        EXECUTE format('DROP ROLE %I', old);
      EXCEPTION WHEN dependent_objects_still_exist THEN
        EXECUTE format('ALTER ROLE %I NOLOGIN', old);
        RAISE NOTICE 'Role % is still referenced; it was left without LOGIN.', old;
      END;
    END IF;
  END LOOP;
END $$;

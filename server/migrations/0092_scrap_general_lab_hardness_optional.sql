-- ============================================================================
-- Two small changes asked by the floor:
--
--   • Scrap → "General": a factory's scrap that is not one machine's (a mixed
--     bin, sweepings). It is chosen as the work center in any factory and kept
--     with no machine: machine_id NULL, code GENERAL, name General. Nothing
--     else may leave the machine out.
--   • Lab → the hardness test is optional. hardness_tested says whether the
--     report has one; without it the report leaves the section out and keeps
--     none of its values. Tests already recorded have one when anything of it
--     was entered.
-- ============================================================================

ALTER TABLE scrap_records ALTER COLUMN machine_id DROP NOT NULL;
ALTER TABLE scrap_records ADD CONSTRAINT scrap_records_general_machine
  CHECK (machine_id IS NOT NULL OR (machine_code = 'GENERAL' AND machine_name = 'General'));
-- History's filter "Work center: General" (machine_id IS NULL), on the list's own order.
CREATE INDEX scrap_records_general_idx ON scrap_records (date DESC, created_at DESC, id DESC) WHERE deleted_at IS NULL AND machine_id IS NULL;

COMMENT ON COLUMN ai.scrap_records.machine_id IS 'The machine in ai.machines (by id); NULL for the factory''s General scrap (not one machine''s: machine = ''General'', machine_code = ''GENERAL'').';
COMMENT ON COLUMN ai.scrap_records.machine IS 'The machine''s name as recorded (the work center); ''General'' for a factory''s scrap that is not one machine''s.';

ALTER TABLE lab_tests ADD COLUMN hardness_tested boolean NOT NULL DEFAULT true;
UPDATE lab_tests SET hardness_tested = false, hardness_scale = '', indenter = '' WHERE hardness IS NULL AND btrim(hardness_scale) = '' AND btrim(indenter) = '';
ALTER TABLE lab_tests ADD CONSTRAINT lab_tests_hardness_untested
  CHECK (hardness_tested OR (hardness IS NULL AND hardness_scale = '' AND indenter = ''));

COMMENT ON COLUMN ai.lab_tests.hardness IS 'Rockwell hardness value measured, on hardness_scale; NULL when the test had no hardness test (the hardness test is optional).';

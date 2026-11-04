-- §28 — the supplier questionnaires are editable: setup saves a new version of the
-- pre-assessment's or the audit's questions (on screen, or from an Excel sheet),
-- each question with its weight and each section with its own. A new evaluation
-- asks the latest version; one already started keeps the version it was started
-- with (questionnaire_id; null: the built-in form of shared/suppliers). A
-- version is never changed once saved.
--
-- Each version's questions also go to supplier_questions (their ids carry the
-- version: v2.p1.3, v2.1.3), so the assistant reads every answer with its
-- wording and weight; ai.supplier_assessment_answers gains weight and
-- questionnaire_version at its end.
CREATE TABLE supplier_questionnaires (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            text NOT NULL CHECK (kind IN ('pre', 'audit')),
  version         integer NOT NULL CHECK (version >= 2),
  sections        jsonb NOT NULL CHECK (jsonb_typeof(sections) = 'array'),
  questions       jsonb NOT NULL CHECK (jsonb_typeof(questions) = 'array'),
  source          text NOT NULL CHECK (source IN ('edited', 'excel')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by_id   uuid NOT NULL REFERENCES users (id),
  created_by_name text NOT NULL,
  UNIQUE (kind, version)
);
CREATE INDEX supplier_questionnaires_created_by_idx ON supplier_questionnaires (created_by_id);
CREATE TRIGGER supplier_questionnaires_no_delete BEFORE DELETE ON supplier_questionnaires FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

ALTER TABLE supplier_assessments ADD COLUMN questionnaire_id uuid REFERENCES supplier_questionnaires (id);
CREATE INDEX supplier_assessments_questionnaire_idx ON supplier_assessments (questionnaire_id) WHERE questionnaire_id IS NOT NULL;

ALTER TABLE supplier_questions
  ADD COLUMN weight numeric NOT NULL DEFAULT 1 CHECK (weight > 0),
  ADD COLUMN questionnaire_version integer NOT NULL DEFAULT 1;

CREATE OR REPLACE VIEW ai.supplier_assessment_answers AS
 SELECT a.id AS assessment_id,
    a.supplier_id,
    s.name AS supplier,
    a.kind,
    a.status AS assessment_status,
    q.question_id,
    q.section,
    q.section_name,
    q."position",
    q.question,
    q.question_ar,
    COALESCE(x.value ->> 'response'::text, x.value ->> 'answer'::text) AS response,
    x.value ->> 'details'::text AS details,
    x.value ->> 'evaluation'::text AS evaluation,
    x.value ->> 'remarks'::text AS remarks,
    COALESCE((a.evidence ->> q.question_id)::integer, 0) AS evidence_files,
    a.completed_at,
    a.created_at AS recorded_at,
    q.weight::double precision AS weight,
    q.questionnaire_version
   FROM supplier_assessments a
     JOIN suppliers s ON s.id = a.supplier_id AND s.deleted_at IS NULL
     CROSS JOIN LATERAL jsonb_each(a.answers) x(key, value)
     JOIN supplier_questions q ON q.kind = a.kind AND q.question_id = x.key
  WHERE a.deleted_at IS NULL;

COMMENT ON COLUMN ai.supplier_assessment_answers.weight IS 'The question''s weight in its evaluation''s score (1 unless setup gave it another): a question weighing 2 counts as two.';
COMMENT ON COLUMN ai.supplier_assessment_answers.questionnaire_version IS 'The version of the questions its evaluation asked: 1 is the built-in form; setup saves later versions (their question ids start v2., v3.…).';

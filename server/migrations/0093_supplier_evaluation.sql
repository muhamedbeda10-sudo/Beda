-- ============================================================================
-- §28 — Supplier evaluation: the suppliers, their pre-assessment questionnaire
-- (F-QHSE-0.13-05, answered by the supplier through a link and evaluated by
-- quality), the audit checklist filled on site (F-QHSE-13-03) and the
-- periodic rating (quality, price, delivery, terms). shared/suppliers works
-- out every score and grade; the server saves what it works out.
--
--   • suppliers — one supplier: its name, what it supplies, its details as the
--     questionnaire's "Supplier Information" sheet has them (jsonb, the keys of
--     shared/suppliers SUPPLIER_INFO_FIELDS), and where it stands: its latest
--     pre-assessment, audit and rating and its status, kept by statement
--     triggers (suppliers_refresh) as the evaluations are written.
--   • supplier_assessments — one questionnaire (kind pre) or checklist (kind
--     audit): the answers by question id (jsonb), its header, the score and
--     grade. A pre-assessment's portal link is kept as its hash only. Its
--     evidence files by question (`evidence`) are kept by statement triggers.
--   • supplier_files — the evidence: the certificates and procedures the
--     supplier sent, the photos taken on site (PDF, JPEG, PNG, WebP), in the
--     image store under documents/suppliers/.
--   • supplier_ratings — the periodic rating of each supplier.
--   • supplier_questions — the questions' wording, for the assistant (the
--     forms read shared/suppliers; a test holds the two the same).
-- The assistant reads ai.supplier_evaluations, ai.supplier_assessments,
-- ai.supplier_assessment_answers and ai.supplier_ratings, in the materials
-- domain. (ai.suppliers stays the coil register's suppliers.)
-- ============================================================================

CREATE TABLE suppliers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
  supplies         text NOT NULL DEFAULT '' CHECK (length(supplies) <= 300),
  info             jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(info) = 'object'),
  notes            text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  -- Kept by suppliers_refresh() from its evaluations.
  pre_assessment_id uuid,
  audit_id         uuid,
  rating_id        uuid,
  status           text NOT NULL DEFAULT 'not-assessed'
                   CHECK (status IN ('not-assessed', 'pre-assessment', 'awaiting-audit', 'audit', 'approved', 'rejected')),
  assessments      integer NOT NULL DEFAULT 0,
  ratings          integer NOT NULL DEFAULT 0,
  submission_id    uuid NOT NULL UNIQUE,
  request_hash     text NOT NULL,
  version          integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by_id    uuid NOT NULL REFERENCES users (id),
  created_by_name  text NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by_id    uuid NOT NULL REFERENCES users (id),
  updated_by_name  text NOT NULL,
  deleted_at       timestamptz,
  deleted_by_id    uuid REFERENCES users (id)
);
CREATE UNIQUE INDEX suppliers_name_idx ON suppliers (lower(btrim(name))) WHERE deleted_at IS NULL;
CREATE INDEX suppliers_status_idx ON suppliers (status) WHERE deleted_at IS NULL;
CREATE INDEX suppliers_created_idx ON suppliers (created_at);
CREATE INDEX suppliers_updated_idx ON suppliers (updated_at);
CREATE INDEX suppliers_created_by_idx ON suppliers (created_by_id);
CREATE INDEX suppliers_updated_by_idx ON suppliers (updated_by_id);
CREATE INDEX suppliers_deleted_by_idx ON suppliers (deleted_by_id) WHERE deleted_by_id IS NOT NULL;
CREATE TRIGGER suppliers_no_delete BEFORE DELETE ON suppliers FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE TABLE supplier_assessments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id        uuid NOT NULL REFERENCES suppliers (id),
  kind               text NOT NULL CHECK (kind IN ('pre', 'audit')),
  form               text NOT NULL,
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'completed')),
  answers            jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object'),
  header             jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(header) = 'object'),
  -- What the supplier gave on the portal ("Supplier Information"), taken into suppliers.info when it sends.
  supplier_info      jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(supplier_info) = 'object'),
  remarks            text NOT NULL DEFAULT '' CHECK (length(remarks) <= 4000),
  assessed_on        date,
  -- Worked out at each save (shared/suppliers preAssessmentScore, auditScore).
  supplier_score     numeric(6,4),
  score              numeric(6,4),
  grade              text CHECK (grade IN ('A', 'B', 'C')),
  accepted           boolean,
  answered           integer NOT NULL DEFAULT 0,
  total              integer NOT NULL DEFAULT 0,
  -- Kept by supplier_assessments_refresh() from its files: {question id: files}, and all of them.
  evidence           jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(evidence) = 'object'),
  files              integer NOT NULL DEFAULT 0,
  -- The portal (pre-assessment): the link's hash (sha256 of its token), how long it is open, when it was first opened.
  portal_token_hash  text UNIQUE,
  portal_expires_at  timestamptz,
  portal_opened_at   timestamptz,
  submitted_at       timestamptz,
  submitted_by       text NOT NULL DEFAULT '',
  completed_at       timestamptz,
  completed_by_id    uuid REFERENCES users (id),
  completed_by_name  text NOT NULL DEFAULT '',
  submission_id      uuid NOT NULL UNIQUE,
  request_hash       text NOT NULL,
  version            integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at         timestamptz NOT NULL DEFAULT now(),
  created_by_id      uuid NOT NULL REFERENCES users (id),
  created_by_name    text NOT NULL,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_by_id      uuid NOT NULL REFERENCES users (id),
  updated_by_name    text NOT NULL,
  deleted_at         timestamptz,
  deleted_by_id      uuid REFERENCES users (id),
  CHECK (status <> 'completed' OR (completed_at IS NOT NULL AND grade IS NOT NULL AND accepted IS NOT NULL))
);
-- One evaluation of each kind under way at a time for a supplier.
CREATE UNIQUE INDEX supplier_assessments_open_idx ON supplier_assessments (supplier_id, kind) WHERE deleted_at IS NULL AND status <> 'completed';
CREATE INDEX supplier_assessments_supplier_idx ON supplier_assessments (supplier_id, kind, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX supplier_assessments_supplier_all_idx ON supplier_assessments (supplier_id);
CREATE INDEX supplier_assessments_created_idx ON supplier_assessments (created_at);
CREATE INDEX supplier_assessments_completed_idx ON supplier_assessments (completed_at) WHERE deleted_at IS NULL AND completed_at IS NOT NULL;
CREATE INDEX supplier_assessments_assessed_idx ON supplier_assessments (assessed_on) WHERE deleted_at IS NULL;
CREATE INDEX supplier_assessments_grade_idx ON supplier_assessments (kind, grade) WHERE deleted_at IS NULL;
CREATE INDEX supplier_assessments_created_by_idx ON supplier_assessments (created_by_id);
CREATE INDEX supplier_assessments_updated_by_idx ON supplier_assessments (updated_by_id);
CREATE INDEX supplier_assessments_completed_by_idx ON supplier_assessments (completed_by_id) WHERE completed_by_id IS NOT NULL;
CREATE INDEX supplier_assessments_deleted_by_idx ON supplier_assessments (deleted_by_id) WHERE deleted_by_id IS NOT NULL;
CREATE TRIGGER supplier_assessments_no_delete BEFORE DELETE ON supplier_assessments FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE TABLE supplier_files (
  id                uuid PRIMARY KEY,
  supplier_id       uuid NOT NULL REFERENCES suppliers (id),
  assessment_id     uuid REFERENCES supplier_assessments (id),
  question_id       text NOT NULL DEFAULT '' CHECK (length(question_id) <= 20),
  storage_key       text NOT NULL UNIQUE,
  driver            image_driver NOT NULL,
  file_name         text NOT NULL CHECK (length(file_name) <= 255),
  content_type      text NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  byte_size         integer NOT NULL CHECK (byte_size > 0),
  sha256            text NOT NULL,
  -- 'portal': sent by the supplier through its link (no account: uploaded_by_id is null).
  via               text NOT NULL CHECK (via IN ('app', 'portal')),
  uploaded_by_id    uuid REFERENCES users (id),
  uploaded_by_name  text NOT NULL,
  uploaded_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  deleted_by_name   text NOT NULL DEFAULT '',
  CHECK (via = 'portal' OR uploaded_by_id IS NOT NULL)
);
CREATE INDEX supplier_files_assessment_idx ON supplier_files (assessment_id, question_id) WHERE deleted_at IS NULL;
CREATE INDEX supplier_files_assessment_all_idx ON supplier_files (assessment_id);
CREATE INDEX supplier_files_supplier_idx ON supplier_files (supplier_id);
CREATE INDEX supplier_files_uploaded_by_idx ON supplier_files (uploaded_by_id) WHERE uploaded_by_id IS NOT NULL;
CREATE TRIGGER supplier_files_no_delete BEFORE DELETE ON supplier_files FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

CREATE TABLE supplier_ratings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id      uuid NOT NULL REFERENCES suppliers (id),
  period           text NOT NULL CHECK (btrim(period) <> '' AND length(period) <= 40),
  rated_on         date NOT NULL,
  quality          numeric(5,2) CHECK (quality BETWEEN 0 AND 100),
  price            numeric(5,2) CHECK (price BETWEEN 0 AND 100),
  delivery         numeric(5,2) CHECK (delivery BETWEEN 0 AND 100),
  terms            numeric(5,2) CHECK (terms BETWEEN 0 AND 100),
  -- Worked out at the save (shared/suppliers ratingScore): the average of the criteria rated.
  score            numeric(5,2) NOT NULL CHECK (score BETWEEN 0 AND 100),
  grade            text NOT NULL CHECK (grade IN ('A', 'B', 'C')),
  rated_by         text NOT NULL DEFAULT '' CHECK (length(rated_by) <= 200),
  notes            text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  source           text NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'import')),
  submission_id    uuid NOT NULL UNIQUE,
  request_hash     text NOT NULL,
  version          integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by_id    uuid NOT NULL REFERENCES users (id),
  created_by_name  text NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by_id    uuid NOT NULL REFERENCES users (id),
  updated_by_name  text NOT NULL,
  deleted_at       timestamptz,
  deleted_by_id    uuid REFERENCES users (id),
  CHECK (quality IS NOT NULL OR price IS NOT NULL OR delivery IS NOT NULL OR terms IS NOT NULL)
);
-- A supplier is rated once a period.
CREATE UNIQUE INDEX supplier_ratings_period_idx ON supplier_ratings (supplier_id, lower(btrim(period))) WHERE deleted_at IS NULL;
CREATE INDEX supplier_ratings_supplier_idx ON supplier_ratings (supplier_id, rated_on DESC, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX supplier_ratings_supplier_all_idx ON supplier_ratings (supplier_id);
CREATE INDEX supplier_ratings_rated_idx ON supplier_ratings (rated_on) WHERE deleted_at IS NULL;
CREATE INDEX supplier_ratings_created_idx ON supplier_ratings (created_at);
CREATE INDEX supplier_ratings_grade_idx ON supplier_ratings (grade, rated_on) WHERE deleted_at IS NULL;
CREATE INDEX supplier_ratings_created_by_idx ON supplier_ratings (created_by_id);
CREATE INDEX supplier_ratings_updated_by_idx ON supplier_ratings (updated_by_id);
CREATE INDEX supplier_ratings_deleted_by_idx ON supplier_ratings (deleted_by_id) WHERE deleted_by_id IS NOT NULL;
CREATE TRIGGER supplier_ratings_no_delete BEFORE DELETE ON supplier_ratings FOR EACH ROW EXECUTE FUNCTION forbid_hard_delete();

ALTER TABLE suppliers ADD CONSTRAINT suppliers_pre_fk FOREIGN KEY (pre_assessment_id) REFERENCES supplier_assessments (id);
ALTER TABLE suppliers ADD CONSTRAINT suppliers_audit_fk FOREIGN KEY (audit_id) REFERENCES supplier_assessments (id);
ALTER TABLE suppliers ADD CONSTRAINT suppliers_rating_fk FOREIGN KEY (rating_id) REFERENCES supplier_ratings (id);
CREATE INDEX suppliers_pre_idx ON suppliers (pre_assessment_id) WHERE pre_assessment_id IS NOT NULL;
CREATE INDEX suppliers_audit_idx ON suppliers (audit_id) WHERE audit_id IS NOT NULL;
CREATE INDEX suppliers_rating_idx ON suppliers (rating_id) WHERE rating_id IS NOT NULL;

-- ---- The questions' wording, for the assistant ---------------------------------------------------

CREATE TABLE supplier_questions (
  kind         text NOT NULL CHECK (kind IN ('pre', 'audit')),
  question_id  text NOT NULL,
  section      integer NOT NULL,
  section_name text NOT NULL,
  position     integer NOT NULL,
  question     text NOT NULL,
  question_ar  text NOT NULL,
  PRIMARY KEY (kind, question_id)
);
INSERT INTO supplier_questions (kind, question_id, section, section_name, position, question, question_ar) VALUES
  ('pre', 'p1.1', 1, 'Quality, Health & Safety, Environmental Management System', 1, 'Does your company hold certification(s) against any recognized quality standards by an accredited body e.g. ISO 9001?', 'هل الشركة حاصلة على شهادة الأيزو 9001 من جهة معتمدة؟'),
  ('pre', 'p1.2', 1, 'Quality, Health & Safety, Environmental Management System', 2, 'Does your company have a formalized and documented Quality Management System?', 'هل تمتلك الشركة نظام إدارة جودة موثق؟'),
  ('pre', 'p1.3', 1, 'Quality, Health & Safety, Environmental Management System', 3, 'Does your company have a procedure for handling customer complaints?', 'هل تمتلك الشركة إجراء خاص بكيفية التعامل مع شكاوى العملاء؟'),
  ('pre', 'p1.4', 1, 'Quality, Health & Safety, Environmental Management System', 4, 'Does your company hold certification(s) against any recognized health & safety standards by an accredited body e.g. ISO 45001?', 'هل الشركة حاصلة على شهادة الأيزو 45001 من جهة معتمدة؟'),
  ('pre', 'p1.5', 1, 'Quality, Health & Safety, Environmental Management System', 5, 'Does your company have a formalized and documented Health & Safety policy?', 'هل تمتلك الشركة سياسة خاصة بالسلامة والصحة المهنية؟'),
  ('pre', 'p1.6', 1, 'Quality, Health & Safety, Environmental Management System', 6, 'Does your company comply with local laws and regulations that are related to the health & safety?', 'هل تلتزم الشركة بجميع الاشتراطات القانونية الخاصة بالسلامة والصحة المهنية؟'),
  ('pre', 'p1.7', 1, 'Quality, Health & Safety, Environmental Management System', 7, 'Does your company have a clean record regarding any breach of health & safety legislation in the past three years?', 'هل لدى الشركة سجل نظيف بخصوص مخالفات السلامة والصحة المهنية خلال الثلاث سنوات الماضية؟'),
  ('pre', 'p1.8', 1, 'Quality, Health & Safety, Environmental Management System', 8, 'Does your company have a documented procedure for incident reporting and investigation? (near misses, accidents)', 'هل يوجد لدى الشركة إجراء خاص بالتحقيق في الحوادث؟'),
  ('pre', 'p1.9', 1, 'Quality, Health & Safety, Environmental Management System', 9, 'Has your company prepared/trained its employees with safe operating procedures or specific safety instructions relevant to their operations?', 'هل تقوم الشركة بإعداد إجراءات أمان للعمل وهل تقوم بتدريب العمالة عليها؟'),
  ('pre', 'p1.10', 1, 'Quality, Health & Safety, Environmental Management System', 10, 'Does your company provide employees with Personal Protective Equipment (PPE) wherever needed at no cost to the employee?', 'هل تقوم الشركة بتوفير مهمات الوقاية الشخصية اللازمة لحماية العاملين بدون تحميلهم أي تكلفة؟'),
  ('pre', 'p1.11', 1, 'Quality, Health & Safety, Environmental Management System', 11, 'Does your company hold certification(s) against any recognized environmental standards by an accredited body e.g. ISO 14001?', 'هل الشركة حاصلة على شهادة الأيزو 14001 من جهة معتمدة؟'),
  ('pre', 'p1.12', 1, 'Quality, Health & Safety, Environmental Management System', 12, 'Does your company have a formalized and documented Environmental Management System (EMS)?', 'هل يوجد لدى الشركة نظام موثق لإدارة شئون البيئة؟'),
  ('pre', 'p1.13', 1, 'Quality, Health & Safety, Environmental Management System', 13, 'Does your company comply with local laws and regulations that are related to the environment?', 'هل تلتزم الشركة بجميع الاشتراطات القانونية الخاصة بشئون البيئة؟'),
  ('pre', 'p1.14', 1, 'Quality, Health & Safety, Environmental Management System', 14, 'Does your company have a clean record regarding environmental legislation?', 'هل لدى الشركة سجل نظيف بخصوص مخالفات البيئة خلال الثلاث سنوات الماضية؟'),
  ('pre', 'p1.15', 1, 'Quality, Health & Safety, Environmental Management System', 15, 'Does your company have policies relating to the working environment and working conditions with the commitment to become environmentally responsible?', 'هل يوجد لدى الشركة سياسات خاصة بالتحكم في بيئة وظروف العمل مع التزام الشركة تجاه تحسين البيئة؟'),
  ('pre', 'p1.16', 1, 'Quality, Health & Safety, Environmental Management System', 16, 'Does your company have policies and procedures regarding waste management? (supporting information)', 'هل يوجد لدى الشركة إجراء خاص بإدارة المخلفات؟ (برجاء إرفاق المستندات الداعمة)'),
  ('pre', 'p1.17', 1, 'Quality, Health & Safety, Environmental Management System', 17, 'Does your company have policies and procedures related to energy saving practices? (supporting information)', 'هل يوجد لدى الشركة إجراءات وسياسات خاصة بالحفاظ على الطاقة؟ (برجاء إرفاق المستندات الداعمة)'),
  ('pre', 'p2.1', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 18, 'Do you comply with local labor laws and regulations?', 'هل تلتزم الشركة بقانون العمل المحلي؟'),
  ('pre', 'p2.2', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 19, 'Are employees free to exercise freedom of association and collective bargaining?', 'هل تعطي الشركة للعاملين حرية المشاركة في الاتحادات العمالية؟'),
  ('pre', 'p2.3', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 20, 'Does your company have any initiatives regarding climate change? If so give examples.', 'هل يوجد لدى الشركة مبادرات خاصة بالتحكم في التغير المناخي؟ برجاء إعطاء أمثلة.'),
  ('pre', 'p2.4', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 21, 'Does your company engage in community service? If so, please provide examples and references.', 'هل تقوم الشركة بالمشاركة في الخدمات المجتمعية؟ برجاء إعطاء أمثلة.'),
  ('pre', 'p2.5', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 22, 'Does your company strictly avoid the use of prison labor or any workers subject to the control of the penal system or otherwise under compulsion to work?', 'هل تلتزم الشركة بشكل صارم بتجنب العمالة المقيدة أو عمالة السخرة أو إكراه العمال على العمل؟'),
  ('pre', 'p2.6', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 23, 'Does your company encourage employee volunteerism? If so give examples.', 'هل تقوم الشركة بتشجيع العاملين على القيام بأعمال تطوعية لخدمة المجتمع؟ برجاء إعطاء أمثلة.'),
  ('pre', 'p2.7', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 24, 'Does your company offer workers compensation?', 'هل تقوم الشركة بتعويض العاملين في حالات الإصابات أو الأمراض المهنية؟'),
  ('pre', 'p2.8', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 25, 'Does your company offer health insurance to all your employees?', 'هل تقوم الشركة بتقديم تأمين طبي لجميع العاملين فيها؟'),
  ('pre', 'p2.9', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 26, 'Does your company offer life insurance cover?', 'هل تقوم الشركة بتوفير تأمين على الحياة للعاملين؟'),
  ('pre', 'p2.10', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 27, 'Does your company have an anti-discrimination policy?', 'هل يوجد لدى الشركة سياسة خاصة بعدم التمييز؟'),
  ('pre', 'p2.11', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 28, 'Are there internal controls to ensure abolition of child labor?', 'هل يوجد لدى الشركة إجراءات لضمان عدم تشغيل عمالة الأطفال؟'),
  ('pre', 'p2.12', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 29, 'Do your employees work under a non-alcohol & drug free workplace?', 'هل يعمل موظفوك في مكان عمل خالٍ من الكحول والمخدرات؟'),
  ('pre', 'p2.13', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 30, 'Does your company pay above the minimum wages set by the local labor laws for all employees?', 'هل تقوم الشركة بدفع أجور تتخطى الحد الأدنى للأجور طبقاً للقوانين المحلية؟'),
  ('pre', 'p2.14', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 31, 'Does your company provide working hours which don’t exceed the maximum working hours set by the local laws?', 'هل تضمن الشركة عدم قيام العاملين بالعمل لعدد ساعات تتجاوز الحد القانوني؟'),
  ('pre', 'p2.15', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 32, 'Do you have an anti-bribery and corruption policy? If yes please provide it.', 'هل يوجد سياسة للحد من الرشاوى والفساد؟ في حالة الإجابة بنعم برجاء إرسال صورة منها.'),
  ('pre', 'p2.16', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 33, 'Do you have a reporting mechanism for anti-bribery related issues (whistleblowing)?', 'هل يوجد منظومة للإبلاغ عن حالات الرشاوى؟'),
  ('pre', 'p2.17', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 34, 'Has the company been free of any lawsuits in the past three years?', 'هل سجل الشركة القانوني خالٍ من القضايا خلال الثلاث سنوات الماضية؟'),
  ('pre', 'p2.18', 2, 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', 35, 'Do you provide yearly awareness to your employees of your business ethics code of conduct?', 'هل تقوم بإجراء توعية سنوية -على الأقل- للعاملين بخصوص مدونة السلوك الخاصة بأخلاقيات العمل؟'),
  ('audit', '1.1', 1, 'Organizational & Management Responsibilities', 1, 'Does a Quality unit (department) exist as a separate organizational entity, i.e. not reporting to the Production Manager and possess its own hierarchy? (Organogram)', 'هل توجد وحدة جودة مستقلة من الناحية التنظيمية وغير تابعة للإنتاج ولها هيكل تنظيمي؟ (الهيكل الوظيفي)'),
  ('audit', '1.2', 1, 'Organizational & Management Responsibilities', 2, 'Does the Quality unit alone have both the authority and responsibility to approve or reject in-coming materials, in-process materials, and finished materials? (Quality policy)', 'هل وحدة الجودة تملك المسئوليات والسلطات لقبول أو رفض المواد الموردة والمواد أثناء التصنيع والمواد النهائية؟ (سياسة الجودة)'),
  ('audit', '1.3', 1, 'Organizational & Management Responsibilities', 3, 'Does the Quality unit routinely perform In-process Control checks on various production activities to assure the conformity of each step and accordingly the end product? (Quality Manual)', 'هل تقوم وحدة الجودة بإجراءات نمطية للضبط والتأكد من أداء عمليات الإنتاج المختلفة للتأكد من مطابقة كل خطوة لضمان المنتج النهائي؟ (دليل الجودة)'),
  ('audit', '1.4', 1, 'Organizational & Management Responsibilities', 4, 'Does the Quality unit record the performed In-process Control checks?', 'هل وحدة الجودة تقوم بتسجيل نتائج عمليات الضبط والتأكد؟'),
  ('audit', '1.5', 1, 'Organizational & Management Responsibilities', 5, 'Does the Quality unit routinely review production records to ensure that procedures were followed and properly documented?', 'هل تقوم وحدة الجودة بمراجعة سجلات الإنتاج للتأكد من أن الإجراءات مطبقة وموثقة بدقة؟'),
  ('audit', '1.6', 1, 'Organizational & Management Responsibilities', 6, 'Is adequate laboratory space, equipment, and qualified personnel available for required testing?', 'هل مساحة المعمل والأجهزة ومؤهلات العاملين المتاحة لمتطلبات الاختبار كافية؟'),
  ('audit', '1.7', 1, 'Organizational & Management Responsibilities', 7, 'Are all Quality procedures documented? (Example)', 'هل كل الإجراءات مكتوبة؟'),
  ('audit', '1.8', 1, 'Organizational & Management Responsibilities', 8, 'Are all written Quality procedures current and approved?', 'هل كل إجراءات الجودة المكتوبة سارية ومعتمدة؟'),
  ('audit', '1.9', 1, 'Organizational & Management Responsibilities', 9, 'Are qualifications of Quality personnel maintained by training?', 'هل مؤهلات أفراد الجودة تنمى بواسطة التدريب؟'),
  ('audit', '2.1', 2, 'Employee Orientation, Quality Awareness, and Job Training', 10, 'Is all training documented in writing that indicates the date of the training, the type of training, and the signature of both the employee and the trainer?', 'هل يتم تسجيل بيانات التدريب مثل تاريخ التدريب ونوع التدريب وتوقيعات المتدرب والمدرب؟'),
  ('audit', '2.2', 2, 'Employee Orientation, Quality Awareness, and Job Training', 11, 'Are training records readily retrievable in a manner that enables one to determine what training an employee has received, which employees have been trained on a particular procedure, or have attended a particular training program?', 'هل تسجيلات التدريب يمكن استرجاعها بسهولة لمعرفة التدريب الذي حصل عليه كل متدرب والمتدربين الذين حصلوا على دورة تدريبية معينة؟'),
  ('audit', '2.3', 2, 'Employee Orientation, Quality Awareness, and Job Training', 12, 'Are employees required to report to supervisory personnel any health or physical condition that may have an adverse effect on end product safety and purity? (SOP)', 'هل العاملين مطالبين بإبلاغ المشرف عن أي أمراض يمكن أن يكون لها تأثير على سلامة المنتج النهائي؟ (تعليمات العمل)'),
  ('audit', '2.4', 2, 'Employee Orientation, Quality Awareness, and Job Training', 13, 'Are temporary employees given the same training as permanent employees?', 'هل العمال المؤقتين يحصلون على نفس التدريب مثل العمال الدائمين؟'),
  ('audit', '3.1', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 14, 'Is access to the facility restricted? Describe how entry is monitored/restricted. (SOP)', 'هل يوجد قيود على دخول المنشأة؟ برجاء وصف إجراءات الأمن الخاصة بالدخول'),
  ('audit', '3.2', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 15, 'Is there sufficient space in the facility for the type of work and typical volume of production? (Layout)', 'هل يوجد مساحات كافية في موقع العمل تتناسب مع طبيعة الأعمال وحجمها؟'),
  ('audit', '3.3', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 16, 'Does the layout and organization of the facility prevent mix-ups between different materials?', 'هل تم تخطيط موقع العمل بشكل يمنع اختلاط الخامات والمنتجات المختلفة؟'),
  ('audit', '3.4', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 17, 'Are temporary employees given the same medical examination as permanent employees?', 'هل العمال المؤقتين يحصلون على نفس الكشف الطبي مثل العمال الدائمين؟'),
  ('audit', '3.5', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 18, 'Are safety measures taken in the work area to prevent incidents?', 'هل يتم اتباع تعليمات السلامة لمنع الحوادث داخل مناطق العمل؟'),
  ('audit', '3.6', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 19, 'Does the company provide a proper work environment for the workers (lighting, ventilation, …)?', 'هل تقوم الشركة بتوفير بيئة عمل ملائمة للعاملين (إضاءة، تهوية، ...)؟'),
  ('audit', '3.7', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 20, 'Does the company provide proper facilities for its workers (toilets, locker rooms, …)?', 'هل تقوم الشركة بتوفير مناطق خدمات مناسبة للعاملين (حمامات، غرف تغيير ملابس، ...)؟'),
  ('audit', '3.8', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 21, 'Do the company’s workers commit to the use of proper PPE?', 'هل يلتزم العاملين بالشركة باستخدام مهمات الوقاية الشخصية المناسبة؟'),
  ('audit', '3.9', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 22, 'Does the company apply environmental measurements? And do the measurements match the national law limits?', 'هل تقوم الشركة بعمل قياسات بيئية؟ وهل تتطابق القياسات مع الحدود المنصوص عليها في القانون؟'),
  ('audit', '3.10', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 23, 'Does the facility follow lean manufacturing practices related to layout (5S, visual control, …)?', 'هل تقوم الشركة باتباع تطبيقات Lean Manufacturing (5S, Visual Control)؟'),
  ('audit', '3.11', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 24, 'Is this facility maintained in a clean and sanitary condition?', 'هل يتم صيانة ونظافة موقع العمل بشكل ملائم وصحي؟'),
  ('audit', '3.12', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 25, 'Does this facility have written procedures that describe in sufficient detail the cleaning schedule, methods, equipment and material?', 'هل يوجد إجراءات مكتوبة خاصة بالحفاظ على موقع العمل ونظافته؟'),
  ('audit', '3.13', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 26, 'Is all the required equipment available on site?', 'هل جميع الماكينات المطلوبة متوفرة بالموقع؟'),
  ('audit', '3.14', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 27, 'Is equipment cleaned promptly after use? (SOP)', 'هل يتم تنظيف الماكينات جيداً بعد الاستخدام؟ (تعليمات العمل)'),
  ('audit', '3.15', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 28, 'Are written procedures available for each piece of equipment used in the manufacturing, processing or holding of components, in-process material or finished product?', 'هل يوجد إجراءات مكتوبة متوفرة لكل الماكينات المستخدمة في التصنيع والتشغيل؟'),
  ('audit', '3.16', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 29, 'Is equipment inspected immediately prior to use to assure cleaning and clearance from previous product?', 'هل تفحص الماكينات فوراً وقبل الاستخدام للتأكد من تنظيفها وإخلائها من المنتج السابق؟'),
  ('audit', '3.17', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 30, 'Does the facility perform checking and calibration of measurement equipment?', 'هل تقوم المنشأة بإجراء عمليات تحقق ومعايرة لأجهزة القياس؟'),
  ('audit', '3.18', 3, 'Facility Design, Maintenance, Safety, Security, & Environment', 31, 'Are records of calibration checks and inspections maintained in a readily retrievable manner?', 'هل جميع تسجيلات القياس والمعايرة يتم المحافظة عليها لسهولة استرجاعها؟'),
  ('audit', '4.1', 4, 'Material', 32, 'Does the company have an "Approved Supplier List" for in-coming materials? (Procedure)', 'هل توجد قائمة موردين معتمدين للمواد الموردة؟ (الإجراء)'),
  ('audit', '4.2', 4, 'Material', 33, 'Does the company have current written procedures for acceptance/rejection of in-coming materials?', 'هل توجد إجراءات مكتوبة لقبول أو رفض المواد الموردة؟'),
  ('audit', '4.3', 4, 'Material', 34, 'Are incoming material and components quarantined until approved for use? (SOP)', 'هل المواد الموردة والمكونات تكون تحت التحفظ حتى يتم الإفراج عنها للاستخدام؟ (تعليمات العمل)'),
  ('audit', '4.4', 4, 'Material', 35, 'Are all materials handled in a proper way to maintain their quality? (SOP)', 'هل يتم التعامل مع المواد بشكل مناسب للمحافظة على جودتها؟ (تعليمات العمل)'),
  ('audit', '4.5', 4, 'Material', 36, 'Are rejected materials quarantined and clearly marked to prevent their use? (SOP)', 'هل المواد المرفوضة متحفظ عليها ومميزة بعلامة واضحة لمنع استخدامها؟ (تعليمات العمل)'),
  ('audit', '4.6', 4, 'Material', 37, 'Are actual yields versus received materials calculated at appropriate phases of the operation and at the end of the process?', 'هل يتم حساب المعدلات الحقيقية للإنتاج طبقاً للمواد المستلمة المخصصة لمراحل الإنتاج وفي نهاية الإنتاج؟'),
  ('audit', '4.7', 4, 'Material', 38, 'Are calculations performed by one person? Is there independent verification by a second person?', 'هل يتم إجراء حسابات عمليات التشغيل بواسطة فرد؟ هل يوجد شخص آخر مستقل لإجراء التحقق من الحسابات؟'),
  ('audit', '4.8', 4, 'Material', 39, 'Is finished product stored in an appropriate manner?', 'هل يتم تخزين المنتج النهائي بشكل مناسب؟'),
  ('audit', '4.9', 4, 'Material', 40, 'Are rejected materials labeled, calculated and segregated at each step of production?', 'هل المواد المرفوضة مميزة ومحسوبة ومفصولة في كل خطوة من خطوات الإنتاج؟'),
  ('audit', '5.1', 5, 'Sustainability measures', 41, 'Do you comply with local labor laws and regulations?', 'هل تلتزم الشركة بقانون العمل المحلي؟'),
  ('audit', '5.2', 5, 'Sustainability measures', 42, 'Are employees free to exercise freedom of association and collective bargaining?', 'هل تعطي الشركة للعاملين حرية المشاركة في الاتحادات العمالية؟'),
  ('audit', '5.3', 5, 'Sustainability measures', 43, 'Does your company have any initiatives regarding climate change? If so give examples.', 'هل يوجد لدى الشركة مبادرات خاصة بالتحكم في التغير المناخي؟ برجاء إعطاء أمثلة.'),
  ('audit', '5.4', 5, 'Sustainability measures', 44, 'Does your company engage in community service? If so, please provide examples and references.', 'هل تقوم الشركة بالمشاركة في الخدمات المجتمعية؟ برجاء إعطاء أمثلة.'),
  ('audit', '5.5', 5, 'Sustainability measures', 45, 'Does your company strictly avoid the use of prison labor or any workers subject to the control of the penal system or otherwise under compulsion to work?', 'هل تلتزم الشركة بشكل صارم بتجنب العمالة المقيدة أو عمالة السخرة أو إكراه العمال على العمل؟'),
  ('audit', '5.6', 5, 'Sustainability measures', 46, 'Does your company encourage employee volunteerism? If so give examples.', 'هل تقوم الشركة بتشجيع العاملين على القيام بأعمال تطوعية لخدمة المجتمع؟ برجاء إعطاء أمثلة'),
  ('audit', '5.7', 5, 'Sustainability measures', 47, 'Does your company offer workers compensation?', 'هل تقوم الشركة بتعويض العاملين في حالات الإصابات أو الأمراض المهنية؟'),
  ('audit', '5.8', 5, 'Sustainability measures', 48, 'Does your company offer health insurance to all your employees?', 'هل تقوم الشركة بتقديم تأمين طبي لجميع العاملين فيها؟'),
  ('audit', '5.9', 5, 'Sustainability measures', 49, 'Does your company comply with the legal regulations related to child labor?', 'هل تقوم الشركة بالالتزام بالاشتراطات القانونية تجاه عمالة الأطفال؟'),
  ('audit', '5.10', 5, 'Sustainability measures', 50, 'Does the company comply with the national minimum wage level?', 'هل تلتزم الشركة بالحد الأدنى للأجور المحدد قانوناً؟');

-- ---- An assessment's evidence by question, kept as the files are written ------------------------

CREATE FUNCTION supplier_assessments_refresh(ids uuid[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN; END IF;
  UPDATE supplier_assessments a SET evidence = x.evidence, files = x.files
  FROM (
    SELECT i.id,
           COALESCE((SELECT jsonb_object_agg(q.question_id, q.n) FROM (
             SELECT f.question_id, count(*)::int AS n FROM supplier_files f
              WHERE f.assessment_id = i.id AND f.deleted_at IS NULL GROUP BY f.question_id) q), '{}'::jsonb) AS evidence,
           (SELECT count(*)::int FROM supplier_files f WHERE f.assessment_id = i.id AND f.deleted_at IS NULL) AS files
      FROM unnest(ids) AS i(id)
  ) x
  WHERE a.id = x.id AND (a.evidence IS DISTINCT FROM x.evidence OR a.files IS DISTINCT FROM x.files);
END
$$;

CREATE FUNCTION supplier_files_after_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT assessment_id) INTO ids FROM new_rows WHERE assessment_id IS NOT NULL;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT assessment_id) INTO ids FROM old_rows WHERE assessment_id IS NOT NULL;
  ELSE
    SELECT array_agg(DISTINCT assessment_id) INTO ids FROM (SELECT assessment_id FROM new_rows UNION SELECT assessment_id FROM old_rows) x WHERE assessment_id IS NOT NULL;
  END IF;
  PERFORM supplier_assessments_refresh(ids);
  RETURN NULL;
END
$$;
CREATE TRIGGER supplier_files_rollups_ins AFTER INSERT ON supplier_files REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION supplier_files_after_change();
CREATE TRIGGER supplier_files_rollups_upd AFTER UPDATE ON supplier_files REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION supplier_files_after_change();
CREATE TRIGGER supplier_files_rollups_del AFTER DELETE ON supplier_files REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION supplier_files_after_change();

-- ---- Where a supplier stands, kept as its evaluations are written ----------------------------------
-- The latest pre-assessment and audit (by when they were started) and the latest rating (by its day); the status
-- the same lines as shared/suppliers supplierStatus.

CREATE FUNCTION suppliers_refresh(ids uuid[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN; END IF;
  UPDATE suppliers s SET pre_assessment_id = x.pre_id, audit_id = x.audit_id, rating_id = x.rating_id, status = x.status,
                         assessments = x.assessments, ratings = x.ratings
  FROM (
    SELECT i.id, p.id AS pre_id, au.id AS audit_id, r.id AS rating_id,
           CASE WHEN p.id IS NULL THEN 'not-assessed'
                WHEN p.status <> 'completed' THEN 'pre-assessment'
                WHEN NOT p.accepted THEN 'rejected'
                WHEN au.id IS NULL THEN 'awaiting-audit'
                WHEN au.status <> 'completed' THEN 'audit'
                WHEN au.accepted THEN 'approved'
                ELSE 'rejected' END AS status,
           (SELECT count(*)::int FROM supplier_assessments a WHERE a.supplier_id = i.id AND a.deleted_at IS NULL) AS assessments,
           (SELECT count(*)::int FROM supplier_ratings k WHERE k.supplier_id = i.id AND k.deleted_at IS NULL) AS ratings
      FROM unnest(ids) AS i(id)
      LEFT JOIN LATERAL (SELECT a.id, a.status, a.accepted FROM supplier_assessments a WHERE a.supplier_id = i.id AND a.kind = 'pre' AND a.deleted_at IS NULL
                          ORDER BY a.created_at DESC, a.id DESC LIMIT 1) p ON true
      LEFT JOIN LATERAL (SELECT a.id, a.status, a.accepted FROM supplier_assessments a WHERE a.supplier_id = i.id AND a.kind = 'audit' AND a.deleted_at IS NULL
                          ORDER BY a.created_at DESC, a.id DESC LIMIT 1) au ON true
      LEFT JOIN LATERAL (SELECT k.id FROM supplier_ratings k WHERE k.supplier_id = i.id AND k.deleted_at IS NULL
                          ORDER BY k.rated_on DESC, k.created_at DESC, k.id DESC LIMIT 1) r ON true
  ) x
  WHERE s.id = x.id AND (s.pre_assessment_id IS DISTINCT FROM x.pre_id OR s.audit_id IS DISTINCT FROM x.audit_id OR s.rating_id IS DISTINCT FROM x.rating_id
    OR s.status IS DISTINCT FROM x.status OR s.assessments IS DISTINCT FROM x.assessments OR s.ratings IS DISTINCT FROM x.ratings);
END
$$;

CREATE FUNCTION supplier_evaluations_after_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT supplier_id) INTO ids FROM new_rows;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT supplier_id) INTO ids FROM old_rows;
  ELSE
    SELECT array_agg(DISTINCT supplier_id) INTO ids FROM (SELECT supplier_id FROM new_rows UNION SELECT supplier_id FROM old_rows) x;
  END IF;
  PERFORM suppliers_refresh(ids);
  RETURN NULL;
END
$$;
CREATE TRIGGER supplier_assessments_rollups_ins AFTER INSERT ON supplier_assessments REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION supplier_evaluations_after_change();
CREATE TRIGGER supplier_assessments_rollups_upd AFTER UPDATE ON supplier_assessments REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION supplier_evaluations_after_change();
CREATE TRIGGER supplier_assessments_rollups_del AFTER DELETE ON supplier_assessments REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION supplier_evaluations_after_change();
CREATE TRIGGER supplier_ratings_rollups_ins AFTER INSERT ON supplier_ratings REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION supplier_evaluations_after_change();
CREATE TRIGGER supplier_ratings_rollups_upd AFTER UPDATE ON supplier_ratings REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION supplier_evaluations_after_change();
CREATE TRIGGER supplier_ratings_rollups_del AFTER DELETE ON supplier_ratings REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION supplier_evaluations_after_change();
REVOKE EXECUTE ON FUNCTION supplier_assessments_refresh(uuid[]), supplier_files_after_change(), suppliers_refresh(uuid[]), supplier_evaluations_after_change() FROM PUBLIC;

-- ---- Who may ------------------------------------------------------------------------------------------

INSERT INTO permissions (id) VALUES ('view-suppliers'), ('record-supplier-evaluation'), ('manage-suppliers-setup');
INSERT INTO role_permissions (role, permission) VALUES
  ('admin', 'view-suppliers'), ('admin', 'record-supplier-evaluation'), ('admin', 'manage-suppliers-setup'),
  ('supervisor', 'view-suppliers'), ('supervisor', 'record-supplier-evaluation');

-- ---- The bell: a supplier sent its pre-assessment ----------------------------------------------------

ALTER TABLE user_notifications DROP CONSTRAINT user_notifications_kind;
ALTER TABLE user_notifications ADD CONSTRAINT user_notifications_kind CHECK (kind IN (
  'automation-case', 'automation-digest', 'automation-report', 'automation-stopped',
  'follow-up-assigned', 'follow-up-overdue', 'follow-up-updated',
  'task-assigned', 'task-updated', 'task-done', 'task-reopened',
  'ai-answer', 'report-shared', 'planning-alert', 'receiving', 'supplier'));

-- ---- The assistant's views -------------------------------------------------------------------------

CREATE OR REPLACE VIEW ai.supplier_evaluations AS
SELECT s.id                               AS supplier_id,
       s.name                             AS supplier,
       s.supplies,
       s.info ->> 'fieldOfBusiness'       AS field_of_business,
       s.info ->> 'city'                  AS city,
       s.info ->> 'country'               AS country,
       s.info ->> 'contactName'           AS contact_name,
       s.info ->> 'contactPhone'          AS contact_phone,
       s.info ->> 'contactEmail'          AS contact_email,
       s.status,
       s.status = 'approved'              AS approved,
       p.id                               AS pre_assessment_id,
       p.status                           AS pre_status,
       p.score::float8                    AS pre_score,
       p.grade                            AS pre_grade,
       p.completed_at                     AS pre_completed_at,
       au.id                              AS audit_id,
       au.status                          AS audit_status,
       au.score::float8                   AS audit_score,
       au.grade                           AS audit_grade,
       au.assessed_on                     AS audited_on,
       au.completed_at                    AS audit_completed_at,
       r.period                           AS rating_period,
       r.rated_on,
       r.score::float8                    AS rating_score,
       r.grade                            AS rating_grade,
       s.assessments,
       s.ratings,
       s.notes,
       s.created_at                       AS recorded_at,
       s.updated_at
  FROM suppliers s
  LEFT JOIN supplier_assessments p ON p.id = s.pre_assessment_id
  LEFT JOIN supplier_assessments au ON au.id = s.audit_id
  LEFT JOIN supplier_ratings r ON r.id = s.rating_id
 WHERE s.deleted_at IS NULL;

COMMENT ON VIEW ai.supplier_evaluations IS 'The suppliers the factory evaluates (the Suppliers part of QA), one row per supplier: its details and where it stands — its latest pre-assessment questionnaire (F-QHSE-0.13-05), its latest audit (F-QHSE-13-03, the visit) and its latest periodic rating (quality, price, delivery, terms), each with its score and grade A/B/C (C = not approved). Every evaluation: ai.supplier_assessments, ai.supplier_ratings. Not the same list as ai.suppliers (the coil register''s supplier names); match on lower(supplier) when needed.';
COMMENT ON COLUMN ai.supplier_evaluations.supplier_id IS 'The supplier''s id = ai.supplier_assessments.supplier_id = ai.supplier_ratings.supplier_id.';
COMMENT ON COLUMN ai.supplier_evaluations.supplier IS 'The supplier''s name (unique, case-insensitive).';
COMMENT ON COLUMN ai.supplier_evaluations.supplies IS 'What it supplies (coils, bolts, paint…), as quality wrote it.';
COMMENT ON COLUMN ai.supplier_evaluations.field_of_business IS 'Its field of business, as its questionnaire gave it.';
COMMENT ON COLUMN ai.supplier_evaluations.city IS 'Its city.';
COMMENT ON COLUMN ai.supplier_evaluations.country IS 'Its country.';
COMMENT ON COLUMN ai.supplier_evaluations.contact_name IS 'Its contact person.';
COMMENT ON COLUMN ai.supplier_evaluations.contact_phone IS 'The contact''s phone.';
COMMENT ON COLUMN ai.supplier_evaluations.contact_email IS 'The contact''s e-mail.';
COMMENT ON COLUMN ai.supplier_evaluations.status IS 'Where it stands (indexed): not-assessed | pre-assessment (its questionnaire is with it or being evaluated) | awaiting-audit (pre-assessment accepted) | audit (in progress) | approved (audit accepted) | rejected (its latest pre-assessment or audit graded C). Kept as the evaluations are written.';
COMMENT ON COLUMN ai.supplier_evaluations.approved IS 'status = approved: pre-assessment and audit both passed.';
COMMENT ON COLUMN ai.supplier_evaluations.pre_assessment_id IS 'Its latest pre-assessment = ai.supplier_assessments.assessment_id; null when none.';
COMMENT ON COLUMN ai.supplier_evaluations.pre_status IS 'open (with the supplier) | submitted (sent, quality evaluating) | completed.';
COMMENT ON COLUMN ai.supplier_evaluations.pre_score IS 'Its latest pre-assessment''s score, 0–1 (quality''s accepted answers, each section weighing 50 %); null until completed.';
COMMENT ON COLUMN ai.supplier_evaluations.pre_grade IS 'A (from 75 %) | B (from 60 %) | C (not approved); null until completed.';
COMMENT ON COLUMN ai.supplier_evaluations.pre_completed_at IS 'When quality completed its evaluation.';
COMMENT ON COLUMN ai.supplier_evaluations.audit_id IS 'Its latest audit = ai.supplier_assessments.assessment_id; null when never audited.';
COMMENT ON COLUMN ai.supplier_evaluations.audit_status IS 'open | completed.';
COMMENT ON COLUMN ai.supplier_evaluations.audit_score IS 'Its latest audit''s overall evaluation, 0–1: (Yes + N/A) over the 50 items; null until completed.';
COMMENT ON COLUMN ai.supplier_evaluations.audit_grade IS 'A Excellent (from 80 %) | B Good (from 60 %) | C Poor (not approved); null until completed.';
COMMENT ON COLUMN ai.supplier_evaluations.audited_on IS 'The day of the visit.';
COMMENT ON COLUMN ai.supplier_evaluations.audit_completed_at IS 'When the audit was completed.';
COMMENT ON COLUMN ai.supplier_evaluations.rating_period IS 'The period of its latest periodic rating (2026, 2026-H1…).';
COMMENT ON COLUMN ai.supplier_evaluations.rated_on IS 'The day of its latest rating.';
COMMENT ON COLUMN ai.supplier_evaluations.rating_score IS 'Its latest rating, 0–100: the average of quality, price, delivery and terms.';
COMMENT ON COLUMN ai.supplier_evaluations.rating_grade IS 'A (from 80) | B (from 60) | C.';
COMMENT ON COLUMN ai.supplier_evaluations.assessments IS 'Pre-assessments and audits on record (kept as they are written).';
COMMENT ON COLUMN ai.supplier_evaluations.ratings IS 'Periodic ratings on record (kept as they are written).';
COMMENT ON COLUMN ai.supplier_evaluations.notes IS 'Free notes.';
COMMENT ON COLUMN ai.supplier_evaluations.recorded_at IS 'When it was added (indexed).';
COMMENT ON COLUMN ai.supplier_evaluations.updated_at IS 'When its record was last changed (indexed).';

CREATE OR REPLACE VIEW ai.supplier_assessments AS
SELECT a.id                               AS assessment_id,
       a.supplier_id,
       s.name                             AS supplier,
       a.kind,
       a.form,
       a.status,
       a.supplier_score::float8           AS supplier_self_score,
       a.score::float8                    AS score,
       a.grade,
       a.accepted,
       a.answered,
       a.total                            AS questions,
       a.files                            AS evidence_files,
       a.assessed_on,
       a.header ->> 'auditor'             AS auditor,
       a.header ->> 'scope'               AS scope,
       a.portal_expires_at                AS link_expires_at,
       a.submitted_at,
       a.submitted_by,
       a.completed_at,
       a.completed_by_name                AS completed_by,
       a.remarks,
       a.created_by_name                  AS started_by,
       a.created_at                       AS recorded_at,
       a.updated_at
  FROM supplier_assessments a
  JOIN suppliers s ON s.id = a.supplier_id AND s.deleted_at IS NULL
 WHERE a.deleted_at IS NULL;

COMMENT ON VIEW ai.supplier_assessments IS 'Every evaluation of a supplier: kind pre = the pre-assessment questionnaire (F-QHSE-0.13-05: the supplier answers 35 questions through a link with its evidence, quality accepts or rejects each answer), kind audit = the audit checklist filled on site (F-QHSE-13-03: 50 items Yes / N/A / No, with photos). Score 0–1 and grade A/B/C (C = not approved) once completed. Each answer: ai.supplier_assessment_answers. Filter the period on completed_at or assessed_on.';
COMMENT ON COLUMN ai.supplier_assessments.assessment_id IS 'The evaluation''s id = ai.supplier_assessment_answers.assessment_id.';
COMMENT ON COLUMN ai.supplier_assessments.supplier_id IS 'Its supplier = ai.supplier_evaluations.supplier_id.';
COMMENT ON COLUMN ai.supplier_assessments.supplier IS 'Its supplier''s name.';
COMMENT ON COLUMN ai.supplier_assessments.kind IS 'pre (pre-assessment questionnaire) | audit (the visit''s checklist).';
COMMENT ON COLUMN ai.supplier_assessments.form IS 'The form''s number: F-QHSE-0.13-05 or F-QHSE-13-03.';
COMMENT ON COLUMN ai.supplier_assessments.status IS 'open (a pre-assessment with the supplier, or an audit being filled) | submitted (the supplier sent its answers; quality evaluating) | completed (scored and graded).';
COMMENT ON COLUMN ai.supplier_assessments.supplier_self_score IS 'Pre-assessment: the supplier''s own answers, 0–1 (Yes or Not Applicable over the questions, each section weighing 50 %).';
COMMENT ON COLUMN ai.supplier_assessments.score IS 'The evaluation''s score, 0–1: pre — quality''s accepted answers (each section 50 %); audit — (Yes + N/A) over the 50 items. Null until completed.';
COMMENT ON COLUMN ai.supplier_assessments.grade IS 'A | B | C (indexed with kind). Pre: A from 75 %, B from 60 %. Audit: A Excellent from 80 %, B Good from 60 %, C Poor. C is not approved. Null until completed.';
COMMENT ON COLUMN ai.supplier_assessments.accepted IS 'The supplier passed this evaluation (grade A or B); null until completed.';
COMMENT ON COLUMN ai.supplier_assessments.answered IS 'Questions answered so far.';
COMMENT ON COLUMN ai.supplier_assessments.questions IS 'Questions on the form (35 pre, 50 audit).';
COMMENT ON COLUMN ai.supplier_assessments.evidence_files IS 'Evidence attached: certificates, procedures, photos (kept as they are written).';
COMMENT ON COLUMN ai.supplier_assessments.assessed_on IS 'The day of the audit visit, or of the pre-assessment''s evaluation (indexed).';
COMMENT ON COLUMN ai.supplier_assessments.auditor IS 'Audit: who audited.';
COMMENT ON COLUMN ai.supplier_assessments.scope IS 'Audit: its scope.';
COMMENT ON COLUMN ai.supplier_assessments.link_expires_at IS 'Pre-assessment: when the supplier''s link stops working.';
COMMENT ON COLUMN ai.supplier_assessments.submitted_at IS 'When the supplier sent its answers (or quality entered them for it).';
COMMENT ON COLUMN ai.supplier_assessments.submitted_by IS 'Who sent them: the supplier''s portal, or the person who entered them.';
COMMENT ON COLUMN ai.supplier_assessments.completed_at IS 'When it was completed and graded (indexed).';
COMMENT ON COLUMN ai.supplier_assessments.completed_by IS 'Who completed it.';
COMMENT ON COLUMN ai.supplier_assessments.remarks IS 'General remarks.';
COMMENT ON COLUMN ai.supplier_assessments.started_by IS 'Who started it (sent the link, or opened the checklist).';
COMMENT ON COLUMN ai.supplier_assessments.recorded_at IS 'When it was started (indexed).';
COMMENT ON COLUMN ai.supplier_assessments.updated_at IS 'When it was last changed.';

CREATE OR REPLACE VIEW ai.supplier_assessment_answers AS
SELECT a.id                               AS assessment_id,
       a.supplier_id,
       s.name                             AS supplier,
       a.kind,
       a.status                           AS assessment_status,
       q.question_id,
       q.section,
       q.section_name,
       q.position,
       q.question,
       q.question_ar,
       COALESCE(x.value ->> 'response', x.value ->> 'answer') AS response,
       x.value ->> 'details'              AS details,
       x.value ->> 'evaluation'           AS evaluation,
       x.value ->> 'remarks'              AS remarks,
       COALESCE((a.evidence ->> q.question_id)::int, 0) AS evidence_files,
       a.completed_at,
       a.created_at                       AS recorded_at
  FROM supplier_assessments a
  JOIN suppliers s ON s.id = a.supplier_id AND s.deleted_at IS NULL
 CROSS JOIN LATERAL jsonb_each(a.answers) AS x(key, value)
  JOIN supplier_questions q ON q.kind = a.kind AND q.question_id = x.key
 WHERE a.deleted_at IS NULL;

COMMENT ON VIEW ai.supplier_assessment_answers IS 'Each answer of a supplier evaluation, with its question: pre-assessment — the supplier''s response (yes | no | na), its details, quality''s evaluation (accepted | rejected) and remarks; audit — the answer (yes | na | no) and remarks. Questions never answered have no row. Join ai.supplier_assessments on assessment_id; the weak points of a supplier: WHERE evaluation = ''rejected'' OR response = ''no''.';
COMMENT ON COLUMN ai.supplier_assessment_answers.assessment_id IS 'Its evaluation = ai.supplier_assessments.assessment_id.';
COMMENT ON COLUMN ai.supplier_assessment_answers.supplier_id IS 'Its supplier = ai.supplier_evaluations.supplier_id.';
COMMENT ON COLUMN ai.supplier_assessment_answers.supplier IS 'Its supplier''s name.';
COMMENT ON COLUMN ai.supplier_assessment_answers.kind IS 'pre | audit.';
COMMENT ON COLUMN ai.supplier_assessment_answers.assessment_status IS 'Its evaluation''s status: open | submitted | completed.';
COMMENT ON COLUMN ai.supplier_assessment_answers.question_id IS 'The question''s number: p1.1…p2.18 (pre-assessment, by section), 1.1…5.10 (audit, as the checklist numbers them).';
COMMENT ON COLUMN ai.supplier_assessment_answers.section IS 'Its section''s number.';
COMMENT ON COLUMN ai.supplier_assessment_answers.section_name IS 'Its section (Quality, Health & Safety, Environmental…; Material; Sustainability measures…).';
COMMENT ON COLUMN ai.supplier_assessment_answers.position IS 'Its place on the form, from 1.';
COMMENT ON COLUMN ai.supplier_assessment_answers.question IS 'The question, in English.';
COMMENT ON COLUMN ai.supplier_assessment_answers.question_ar IS 'The question, in Arabic.';
COMMENT ON COLUMN ai.supplier_assessment_answers.response IS 'The answer: pre — the supplier''s yes | no | na (not applicable); audit — yes | na | no. Null when only remarks were written.';
COMMENT ON COLUMN ai.supplier_assessment_answers.details IS 'Pre-assessment: the details the supplier gave (certificate numbers, examples, breaches…).';
COMMENT ON COLUMN ai.supplier_assessment_answers.evaluation IS 'Pre-assessment: quality''s evaluation of the answer, accepted | rejected; null until evaluated.';
COMMENT ON COLUMN ai.supplier_assessment_answers.remarks IS 'Quality''s (or the auditor''s) remarks on it.';
COMMENT ON COLUMN ai.supplier_assessment_answers.evidence_files IS 'Evidence files attached to this question.';
COMMENT ON COLUMN ai.supplier_assessment_answers.completed_at IS 'When its evaluation was completed.';
COMMENT ON COLUMN ai.supplier_assessment_answers.recorded_at IS 'When its evaluation was started (indexed).';

CREATE OR REPLACE VIEW ai.supplier_ratings AS
SELECT r.id                               AS rating_id,
       r.supplier_id,
       s.name                             AS supplier,
       r.period,
       r.rated_on,
       r.quality::float8                  AS quality,
       r.price::float8                    AS price,
       r.delivery::float8                 AS delivery,
       r.terms::float8                    AS terms,
       r.score::float8                    AS score,
       r.grade,
       r.rated_by,
       r.notes,
       r.source,
       r.created_at                       AS recorded_at,
       r.updated_at
  FROM supplier_ratings r
  JOIN suppliers s ON s.id = r.supplier_id AND s.deleted_at IS NULL
 WHERE r.deleted_at IS NULL;

COMMENT ON VIEW ai.supplier_ratings IS 'The periodic rating of every supplier (the purchasing manager''s sheet): quality, price, delivery date and terms and conditions, each 0–100, their average and its grade A/B/C. One per supplier and period. Filter on rated_on; the latest per supplier is also on ai.supplier_evaluations.';
COMMENT ON COLUMN ai.supplier_ratings.rating_id IS 'The rating''s id.';
COMMENT ON COLUMN ai.supplier_ratings.supplier_id IS 'Its supplier = ai.supplier_evaluations.supplier_id.';
COMMENT ON COLUMN ai.supplier_ratings.supplier IS 'Its supplier''s name.';
COMMENT ON COLUMN ai.supplier_ratings.period IS 'The period rated (2026, 2026-H1, 2026-Q3…).';
COMMENT ON COLUMN ai.supplier_ratings.rated_on IS 'The day it was rated (indexed).';
COMMENT ON COLUMN ai.supplier_ratings.quality IS 'Quality, 0–100; null when not rated.';
COMMENT ON COLUMN ai.supplier_ratings.price IS 'Price, 0–100; null when not rated.';
COMMENT ON COLUMN ai.supplier_ratings.delivery IS 'Delivery on the agreed date, 0–100; null when not rated.';
COMMENT ON COLUMN ai.supplier_ratings.terms IS 'Terms and conditions, 0–100; null when not rated.';
COMMENT ON COLUMN ai.supplier_ratings.score IS 'The average of the criteria rated, 0–100.';
COMMENT ON COLUMN ai.supplier_ratings.grade IS 'A (from 80) | B (from 60) | C (indexed).';
COMMENT ON COLUMN ai.supplier_ratings.rated_by IS 'Who rated it.';
COMMENT ON COLUMN ai.supplier_ratings.notes IS 'Free notes.';
COMMENT ON COLUMN ai.supplier_ratings.source IS 'app | import (from the ratings workbook).';
COMMENT ON COLUMN ai.supplier_ratings.recorded_at IS 'When it was entered (indexed).';
COMMENT ON COLUMN ai.supplier_ratings.updated_at IS 'When it was last changed.';

-- The materials domain holds them, with the coil register, receiving and calibration (0033, 0086, 0088, 0091).
DO $$
DECLARE
  role text := current_database() || '_ai_materials';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role) THEN
    EXECUTE format('GRANT SELECT ON ai.supplier_evaluations, ai.supplier_assessments, ai.supplier_assessment_answers, ai.supplier_ratings TO %I', role);
  END IF;
END $$;

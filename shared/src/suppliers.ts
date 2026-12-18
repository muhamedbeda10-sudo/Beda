// ============================================================================
// §28 — Supplier evaluation: three steps, each with its form and its grade.
//
//   1. Pre-assessment (F-QHSE-0.13-05, P-QHSE-0.13-05) — a new supplier, or
//      one never assessed, answers a questionnaire through a link (the
//      supplier portal): its details (the "Supplier Information" sheet) and
//      35 questions in two sections, Yes / No / Not Applicable, with the
//      details and the evidence (certificates, procedures, policies) the
//      question asks for. It cannot be sent without them. Quality then
//      evaluates each answer, Accepted or Rejected; the grade is the
//      workbook's "IM New Supplier Selection" sheet: each section's accepted
//      answers over its questions, weighed 50 % each; A from 75 %, B from
//      60 %, else C — and C is not approved.
//   2. Audit (F-QHSE-13-03) — the visit to an approved supplier: 50 items in
//      five sections answered Yes / N/A / No on site, with photos of the
//      evidence taken there. Overall = (Yes + N/A) / items; A (Excellent)
//      from 80 %, B (Good) from 60 %, else C (Poor), not approved.
//   3. The periodic rating — every supplier rated on quality, price,
//      delivery and terms and conditions (the purchasing manager's sheet),
//      each 0–100; the score is their average, graded as the audit is.
//
// What is worked out here is worked out once: the server saves the score and
// grade it computes with these functions, and the screens, the portal and the
// assistant read the same.
// ============================================================================

export const SUPPLIER_PERMISSIONS = {
  view: 'view-suppliers',
  record: 'record-supplier-evaluation',
  setup: 'manage-suppliers-setup',
} as const

export type SupplierGrade = 'A' | 'B' | 'C'
export const SUPPLIER_GRADES: readonly SupplierGrade[] = ['A', 'B', 'C']

export const PRE_ASSESSMENT_FORM = 'F-QHSE-0.13-05'
export const AUDIT_FORM = 'F-QHSE-13-03'

/** A grade's word, as the audit's sheet writes it. */
export const GRADE_LABELS: Record<SupplierGrade, string> = { A: 'Excellent', B: 'Good', C: 'Poor' }

// ---- The supplier's details (the "Supplier Information" sheet) ---------------------------

export type SupplierInfoKey =
  | 'fieldOfBusiness' | 'address' | 'city' | 'country' | 'postCode' | 'website' | 'established' | 'employees' | 'registeredName' | 'taxReference'
  | 'contactName' | 'contactTitle' | 'contactPhone' | 'contactFax' | 'contactEmail'
  | 'fillerName' | 'fillerTitle' | 'fillerPhone' | 'fillerFax' | 'fillerEmail'

export type SupplierInfo = Partial<Record<SupplierInfoKey, string>>

export interface SupplierInfoField {
  key: SupplierInfoKey
  section: 'company' | 'contact' | 'filler'
  en: string
  ar: string
  type?: 'email' | 'tel' | 'url'
}

export const SUPPLIER_INFO_SECTIONS: readonly { id: SupplierInfoField['section']; en: string; ar: string }[] = [
  { id: 'company', en: 'A) Supplier details', ar: 'أ) بيانات المورد' },
  { id: 'contact', en: 'B) Contact information', ar: 'ب) بيانات الاتصال' },
  { id: 'filler', en: 'C) Responsible for filling the questionnaire', ar: 'ج) المسؤول عن ملء الاستبيان' },
]

export const SUPPLIER_INFO_FIELDS: readonly SupplierInfoField[] = [
  { key: 'fieldOfBusiness', section: 'company', en: 'Field of business', ar: 'مجال العمل' },
  { key: 'address', section: 'company', en: 'Address', ar: 'العنوان' },
  { key: 'city', section: 'company', en: 'City', ar: 'المدينة' },
  { key: 'country', section: 'company', en: 'Country', ar: 'الدولة' },
  { key: 'postCode', section: 'company', en: 'Post / zip code', ar: 'الرمز البريدي' },
  { key: 'website', section: 'company', en: 'Business website (if any)', ar: 'الموقع الإلكتروني (إن وجد)', type: 'url' },
  { key: 'established', section: 'company', en: 'Date established', ar: 'تاريخ التأسيس' },
  { key: 'employees', section: 'company', en: 'No. of employees', ar: 'عدد العاملين' },
  { key: 'registeredName', section: 'company', en: 'Registered name', ar: 'الاسم المسجل' },
  { key: 'taxReference', section: 'company', en: 'Tax reference', ar: 'الرقم الضريبي' },
  { key: 'contactName', section: 'contact', en: 'Contact name', ar: 'اسم مسؤول الاتصال' },
  { key: 'contactTitle', section: 'contact', en: 'Contact title', ar: 'وظيفة مسؤول الاتصال' },
  { key: 'contactPhone', section: 'contact', en: 'Contact phone', ar: 'تليفون مسؤول الاتصال', type: 'tel' },
  { key: 'contactFax', section: 'contact', en: 'Contact fax', ar: 'فاكس مسؤول الاتصال', type: 'tel' },
  { key: 'contactEmail', section: 'contact', en: 'Contact e-mail', ar: 'البريد الإلكتروني لمسؤول الاتصال', type: 'email' },
  { key: 'fillerName', section: 'filler', en: 'Filled by — name', ar: 'اسم من قام بالملء' },
  { key: 'fillerTitle', section: 'filler', en: 'Filled by — title', ar: 'وظيفة من قام بالملء' },
  { key: 'fillerPhone', section: 'filler', en: 'Filled by — phone', ar: 'تليفون من قام بالملء', type: 'tel' },
  { key: 'fillerFax', section: 'filler', en: 'Filled by — fax', ar: 'فاكس من قام بالملء', type: 'tel' },
  { key: 'fillerEmail', section: 'filler', en: 'Filled by — e-mail', ar: 'البريد الإلكتروني لمن قام بالملء', type: 'email' },
]
export const SUPPLIER_INFO_KEYS = SUPPLIER_INFO_FIELDS.map((f) => f.key)
export const SUPPLIER_INFO_MAX = 300

/** Only the known fields, trimmed and cut to length; empty ones left out. */
export function cleanSupplierInfo(info: unknown): SupplierInfo {
  const out: SupplierInfo = {}
  if (!info || typeof info !== 'object') return out
  for (const key of SUPPLIER_INFO_KEYS) {
    const v = (info as Record<string, unknown>)[key]
    if (typeof v === 'string' && v.trim()) out[key] = v.trim().slice(0, SUPPLIER_INFO_MAX)
  }
  return out
}

// ---- 1. The pre-assessment questionnaire ----------------------------------------------------

export type PreResponse = 'yes' | 'no' | 'na'
export const PRE_RESPONSES: readonly PreResponse[] = ['yes', 'no', 'na']
export const PRE_RESPONSE_LABELS: Record<PreResponse, { en: string; ar: string }> = {
  yes: { en: 'Yes', ar: 'نعم' },
  no: { en: 'No', ar: 'لا' },
  na: { en: 'Not applicable', ar: 'لا ينطبق' },
}
export type PreEvaluation = 'accepted' | 'rejected'
export const PRE_EVALUATIONS: readonly PreEvaluation[] = ['accepted', 'rejected']

/** What an answer must carry: with `when` answered, the details asked for, the evidence asked for, or both. */
export interface PreRequirement {
  when: PreResponse
  details?: { en: string; ar: string }
  file?: { en: string; ar: string }
}

export interface PreQuestion {
  id: string
  section: number
  /** Its place in its section, from 1. */
  no: number
  en: string
  ar: string
  need?: PreRequirement
  /** Its weight within its section (1 when not given): a question weighing 2 counts as two. */
  weight?: number
}

export const PRE_SECTIONS: readonly { id: number; en: string; ar: string; weight: number }[] = [
  { id: 1, en: 'Quality, Health & Safety, Environmental Management System', ar: 'نظام إدارة الجودة والسلامة والصحة المهنية والبيئة', weight: 0.5 },
  { id: 2, en: 'Business Ethics & Sustainability (Social Involvement, Human & Labor Rights, Anti-Bribery and Corruption)', ar: 'أخلاقيات العمل والاستدامة (المشاركة المجتمعية، حقوق الإنسان والعمال، مكافحة الرشوة والفساد)', weight: 0.5 },
]

const CERT_NO = { en: 'The certificate(s) reference number', ar: 'رقم الشهادة' }
const CERT_COPY = { en: 'A copy of the certificate(s)', ar: 'صورة من الشهادة' }
const EXAMPLES = { en: 'Examples', ar: 'أمثلة' }

type Q = Omit<PreQuestion, 'id' | 'section' | 'no'>
const S1: Q[] = [
  { en: 'Does your company hold certification(s) against any recognized quality standards by an accredited body e.g. ISO 9001?', ar: 'هل الشركة حاصلة على شهادة الأيزو 9001 من جهة معتمدة؟', need: { when: 'yes', details: CERT_NO, file: CERT_COPY } },
  { en: 'Does your company have a formalized and documented Quality Management System?', ar: 'هل تمتلك الشركة نظام إدارة جودة موثق؟' },
  { en: 'Does your company have a procedure for handling customer complaints?', ar: 'هل تمتلك الشركة إجراء خاص بكيفية التعامل مع شكاوى العملاء؟', need: { when: 'yes', file: { en: 'A copy of the procedure', ar: 'صورة من الإجراء' } } },
  { en: 'Does your company hold certification(s) against any recognized health & safety standards by an accredited body e.g. ISO 45001?', ar: 'هل الشركة حاصلة على شهادة الأيزو 45001 من جهة معتمدة؟', need: { when: 'yes', details: CERT_NO, file: CERT_COPY } },
  { en: 'Does your company have a formalized and documented Health & Safety policy?', ar: 'هل تمتلك الشركة سياسة خاصة بالسلامة والصحة المهنية؟', need: { when: 'yes', file: { en: 'A copy of the policy', ar: 'صورة من السياسة' } } },
  { en: 'Does your company comply with local laws and regulations that are related to the health & safety?', ar: 'هل تلتزم الشركة بجميع الاشتراطات القانونية الخاصة بالسلامة والصحة المهنية؟' },
  { en: 'Does your company have a clean record regarding any breach of health & safety legislation in the past three years?', ar: 'هل لدى الشركة سجل نظيف بخصوص مخالفات السلامة والصحة المهنية خلال الثلاث سنوات الماضية؟', need: { when: 'no', details: { en: 'The breach incidents’ details', ar: 'بيان بالمخالفات القانونية' } } },
  { en: 'Does your company have a documented procedure for incident reporting and investigation? (near misses, accidents)', ar: 'هل يوجد لدى الشركة إجراء خاص بالتحقيق في الحوادث؟', need: { when: 'yes', details: { en: 'The total near misses, lost time, injuries and fatalities for the past three years', ar: 'إجمالي عدد الحوادث والحوادث الوشيكة والوقت المهدر ونوع الإصابات خلال الثلاث سنوات الماضية' } } },
  { en: 'Has your company prepared/trained its employees with safe operating procedures or specific safety instructions relevant to their operations?', ar: 'هل تقوم الشركة بإعداد إجراءات أمان للعمل وهل تقوم بتدريب العمالة عليها؟' },
  { en: 'Does your company provide employees with Personal Protective Equipment (PPE) wherever needed at no cost to the employee?', ar: 'هل تقوم الشركة بتوفير مهمات الوقاية الشخصية اللازمة لحماية العاملين بدون تحميلهم أي تكلفة؟' },
  { en: 'Does your company hold certification(s) against any recognized environmental standards by an accredited body e.g. ISO 14001?', ar: 'هل الشركة حاصلة على شهادة الأيزو 14001 من جهة معتمدة؟', need: { when: 'yes', details: CERT_NO, file: { en: 'A copy of the certificate(s) and of your Environmental Policy', ar: 'صورة من الشهادة ومن سياسة البيئة للشركة' } } },
  { en: 'Does your company have a formalized and documented Environmental Management System (EMS)?', ar: 'هل يوجد لدى الشركة نظام موثق لإدارة شئون البيئة؟' },
  { en: 'Does your company comply with local laws and regulations that are related to the environment?', ar: 'هل تلتزم الشركة بجميع الاشتراطات القانونية الخاصة بشئون البيئة؟' },
  { en: 'Does your company have a clean record regarding environmental legislation?', ar: 'هل لدى الشركة سجل نظيف بخصوص مخالفات البيئة خلال الثلاث سنوات الماضية؟', need: { when: 'no', details: { en: 'The breach incidents’ details for the past three years', ar: 'بيان بالمخالفات القانونية خلال الثلاث سنوات الماضية' } } },
  { en: 'Does your company have policies relating to the working environment and working conditions with the commitment to become environmentally responsible?', ar: 'هل يوجد لدى الشركة سياسات خاصة بالتحكم في بيئة وظروف العمل مع التزام الشركة تجاه تحسين البيئة؟' },
  { en: 'Does your company have policies and procedures regarding waste management? (supporting information)', ar: 'هل يوجد لدى الشركة إجراء خاص بإدارة المخلفات؟ (برجاء إرفاق المستندات الداعمة)', need: { when: 'yes', file: { en: 'The supporting documents', ar: 'المستندات الداعمة' } } },
  { en: 'Does your company have policies and procedures related to energy saving practices? (supporting information)', ar: 'هل يوجد لدى الشركة إجراءات وسياسات خاصة بالحفاظ على الطاقة؟ (برجاء إرفاق المستندات الداعمة)', need: { when: 'yes', file: { en: 'The supporting documents', ar: 'المستندات الداعمة' } } },
]
const S2: Q[] = [
  { en: 'Do you comply with local labor laws and regulations?', ar: 'هل تلتزم الشركة بقانون العمل المحلي؟' },
  { en: 'Are employees free to exercise freedom of association and collective bargaining?', ar: 'هل تعطي الشركة للعاملين حرية المشاركة في الاتحادات العمالية؟' },
  { en: 'Does your company have any initiatives regarding climate change? If so give examples.', ar: 'هل يوجد لدى الشركة مبادرات خاصة بالتحكم في التغير المناخي؟ برجاء إعطاء أمثلة.', need: { when: 'yes', details: EXAMPLES } },
  { en: 'Does your company engage in community service? If so, please provide examples and references.', ar: 'هل تقوم الشركة بالمشاركة في الخدمات المجتمعية؟ برجاء إعطاء أمثلة.', need: { when: 'yes', details: { en: 'Examples and references', ar: 'أمثلة ومراجع' } } },
  { en: 'Does your company strictly avoid the use of prison labor or any workers subject to the control of the penal system or otherwise under compulsion to work?', ar: 'هل تلتزم الشركة بشكل صارم بتجنب العمالة المقيدة أو عمالة السخرة أو إكراه العمال على العمل؟' },
  { en: 'Does your company encourage employee volunteerism? If so give examples.', ar: 'هل تقوم الشركة بتشجيع العاملين على القيام بأعمال تطوعية لخدمة المجتمع؟ برجاء إعطاء أمثلة.', need: { when: 'yes', details: EXAMPLES } },
  { en: 'Does your company offer workers compensation?', ar: 'هل تقوم الشركة بتعويض العاملين في حالات الإصابات أو الأمراض المهنية؟' },
  { en: 'Does your company offer health insurance to all your employees?', ar: 'هل تقوم الشركة بتقديم تأمين طبي لجميع العاملين فيها؟' },
  { en: 'Does your company offer life insurance cover?', ar: 'هل تقوم الشركة بتوفير تأمين على الحياة للعاملين؟' },
  { en: 'Does your company have an anti-discrimination policy?', ar: 'هل يوجد لدى الشركة سياسة خاصة بعدم التمييز؟' },
  { en: 'Are there internal controls to ensure abolition of child labor?', ar: 'هل يوجد لدى الشركة إجراءات لضمان عدم تشغيل عمالة الأطفال؟' },
  { en: 'Do your employees work under a non-alcohol & drug free workplace?', ar: 'هل يعمل موظفوك في مكان عمل خالٍ من الكحول والمخدرات؟' },
  { en: 'Does your company pay above the minimum wages set by the local labor laws for all employees?', ar: 'هل تقوم الشركة بدفع أجور تتخطى الحد الأدنى للأجور طبقاً للقوانين المحلية؟' },
  { en: 'Does your company provide working hours which don’t exceed the maximum working hours set by the local laws?', ar: 'هل تضمن الشركة عدم قيام العاملين بالعمل لعدد ساعات تتجاوز الحد القانوني؟' },
  { en: 'Do you have an anti-bribery and corruption policy? If yes please provide it.', ar: 'هل يوجد سياسة للحد من الرشاوى والفساد؟ في حالة الإجابة بنعم برجاء إرسال صورة منها.', need: { when: 'yes', file: { en: 'A copy of the policy', ar: 'صورة من السياسة' } } },
  { en: 'Do you have a reporting mechanism for anti-bribery related issues (whistleblowing)?', ar: 'هل يوجد منظومة للإبلاغ عن حالات الرشاوى؟' },
  { en: 'Has the company been free of any lawsuits in the past three years?', ar: 'هل سجل الشركة القانوني خالٍ من القضايا خلال الثلاث سنوات الماضية؟' },
  { en: 'Do you provide yearly awareness to your employees of your business ethics code of conduct?', ar: 'هل تقوم بإجراء توعية سنوية -على الأقل- للعاملين بخصوص مدونة السلوك الخاصة بأخلاقيات العمل؟' },
]

export const PRE_QUESTIONS: readonly PreQuestion[] = [
  ...S1.map((q, i): PreQuestion => ({ ...q, id: `p1.${i + 1}`, section: 1, no: i + 1 })),
  ...S2.map((q, i): PreQuestion => ({ ...q, id: `p2.${i + 1}`, section: 2, no: i + 1 })),
]

/** One answer: the supplier's response and details, then quality's evaluation and remarks. */
export interface PreAnswer {
  response: PreResponse | null
  details: string
  evaluation: PreEvaluation | null
  remarks: string
}
export type PreAnswers = Record<string, PreAnswer>
export const ANSWER_TEXT_MAX = 4000

export const PRE_PASS = { A: 0.75, B: 0.6 } as const
export const AUDIT_PASS = { A: 0.8, B: 0.6 } as const

export const gradeOf = (score: number, pass: { A: number; B: number }): SupplierGrade => (score >= pass.A - 1e-9 ? 'A' : score >= pass.B - 1e-9 ? 'B' : 'C')
/** A and B are approved; C is not. */
export const gradeAccepted = (grade: SupplierGrade) => grade !== 'C'

const round4 = (n: number) => Math.round(n * 10000) / 10000

export interface PreSectionScore {
  section: number
  total: number
  /** The supplier's own: Yes or Not Applicable. */
  supplierCount: number
  supplierResult: number
  /** Quality's: Accepted. */
  accepted: number
  rejected: number
  result: number
}
export interface PreScore {
  sections: PreSectionScore[]
  /** The supplier's self assessment, weighed as the evaluation is. */
  supplierScore: number
  /** Quality's evaluation: the grade's figure. */
  score: number
  grade: SupplierGrade
  accepted: boolean
  /** Questions with a response, and with an evaluation. */
  answered: number
  evaluated: number
  total: number
}

/**
 * The workbook's "IM New Supplier Selection" sheet: each section's accepted answers over its questions (weighed by
 * the questions' weights), then the sections weighed by theirs. With every question weighing 1 and the two sections
 * 50 % each — the built-in form — it is the sheet's figure exactly.
 */
export function preAssessmentScore(answers: PreAnswers, qn: PreQuestionnaire = BUILTIN_PRE): PreScore {
  let supplierSum = 0, scoreSum = 0, weights = 0, answered = 0, evaluated = 0
  const sections = qn.sections.map((s): PreSectionScore => {
    const qs = qn.questions.filter((q) => q.section === s.id)
    let supplierCount = 0, accepted = 0, rejected = 0, all = 0, supplierW = 0, acceptedW = 0
    for (const q of qs) {
      const a = answers[q.id]
      const w = weightOf(q)
      all += w
      if (a?.response) answered++
      if (a?.response === 'yes' || a?.response === 'na') { supplierCount++; supplierW += w }
      if (a?.evaluation) evaluated++
      if (a?.evaluation === 'accepted') { accepted++; acceptedW += w }
      if (a?.evaluation === 'rejected') rejected++
    }
    const supplierResult = all > 0 ? supplierW / all : 0
    const result = all > 0 ? acceptedW / all : 0
    if (qs.length) { supplierSum += s.weight * supplierResult; scoreSum += s.weight * result; weights += s.weight }
    return { section: s.id, total: qs.length, supplierCount, supplierResult: round4(supplierResult), accepted, rejected, result: round4(result) }
  })
  const supplierScore = weights > 0 ? supplierSum / weights : 0
  const score = weights > 0 ? scoreSum / weights : 0
  const grade = gradeOf(round4(score), PRE_PASS)
  return { sections, supplierScore: round4(supplierScore), score: round4(score), grade, accepted: gradeAccepted(grade), answered, evaluated, total: qn.questions.length }
}

export interface PreMissing {
  questionId: string
  what: 'response' | 'details' | 'file'
}

/** What the supplier still owes before sending: a response to each question, and the details and evidence its answer calls for. */
export function preMissing(answers: PreAnswers, filesByQuestion: Record<string, number>, qn: PreQuestionnaire = BUILTIN_PRE): PreMissing[] {
  const out: PreMissing[] = []
  for (const q of qn.questions) {
    const a = answers[q.id]
    if (!a?.response) { out.push({ questionId: q.id, what: 'response' }); continue }
    if (q.need && a.response === q.need.when) {
      if (q.need.details && !a.details.trim()) out.push({ questionId: q.id, what: 'details' })
      if (q.need.file && !(filesByQuestion[q.id] > 0)) out.push({ questionId: q.id, what: 'file' })
    }
  }
  return out
}

/** Quality's evaluation still owed: each question Accepted or Rejected. */
export const preUnevaluated = (answers: PreAnswers, qn: PreQuestionnaire = BUILTIN_PRE) => qn.questions.filter((q) => !answers[q.id]?.evaluation).map((q) => q.id)

/** Only known questions, known values, text cut to length. */
export function cleanPreAnswers(raw: unknown, qn: PreQuestionnaire = BUILTIN_PRE): PreAnswers {
  const out: PreAnswers = {}
  if (!raw || typeof raw !== 'object') return out
  for (const q of qn.questions) {
    const a = (raw as Record<string, unknown>)[q.id] as Partial<Record<keyof PreAnswer, unknown>> | undefined
    if (!a || typeof a !== 'object') continue
    const response = PRE_RESPONSES.includes(a.response as PreResponse) ? (a.response as PreResponse) : null
    const evaluation = PRE_EVALUATIONS.includes(a.evaluation as PreEvaluation) ? (a.evaluation as PreEvaluation) : null
    const details = typeof a.details === 'string' ? a.details.trim().slice(0, ANSWER_TEXT_MAX) : ''
    const remarks = typeof a.remarks === 'string' ? a.remarks.trim().slice(0, ANSWER_TEXT_MAX) : ''
    if (response || evaluation || details || remarks) out[q.id] = { response, details, evaluation, remarks }
  }
  return out
}

// ---- 2. The audit checklist ---------------------------------------------------------------

export type AuditAnswerValue = 'yes' | 'na' | 'no'
export const AUDIT_ANSWERS: readonly AuditAnswerValue[] = ['yes', 'na', 'no']
export const AUDIT_ANSWER_LABELS: Record<AuditAnswerValue, string> = { yes: 'Yes', na: 'N/A', no: 'No' }

export interface AuditQuestion {
  id: string
  section: number
  en: string
  ar: string
  /** Its weight (1 when not given): a question weighing 2 counts as two. */
  weight?: number
}
export interface AuditAnswer {
  answer: AuditAnswerValue | null
  remarks: string
}
export type AuditAnswers = Record<string, AuditAnswer>

export const AUDIT_SECTIONS: readonly { id: number; en: string; ar: string }[] = [
  { id: 1, en: 'Organizational & Management Responsibilities', ar: 'المسؤوليات التنظيمية والإدارية' },
  { id: 2, en: 'Employee Orientation, Quality Awareness, and Job Training', ar: 'توجيه العاملين والوعي بالجودة والتدريب' },
  { id: 3, en: 'Facility Design, Maintenance, Safety, Security, & Environment', ar: 'تصميم المنشأة والصيانة والسلامة والأمن والبيئة' },
  { id: 4, en: 'Material', ar: 'المواد' },
  { id: 5, en: 'Sustainability measures', ar: 'معايير الاستدامة' },
]

const A: [string, string][][] = [
  [
    ['Does a Quality unit (department) exist as a separate organizational entity, i.e. not reporting to the Production Manager and possess its own hierarchy? (Organogram)', 'هل توجد وحدة جودة مستقلة من الناحية التنظيمية وغير تابعة للإنتاج ولها هيكل تنظيمي؟ (الهيكل الوظيفي)'],
    ['Does the Quality unit alone have both the authority and responsibility to approve or reject in-coming materials, in-process materials, and finished materials? (Quality policy)', 'هل وحدة الجودة تملك المسئوليات والسلطات لقبول أو رفض المواد الموردة والمواد أثناء التصنيع والمواد النهائية؟ (سياسة الجودة)'],
    ['Does the Quality unit routinely perform In-process Control checks on various production activities to assure the conformity of each step and accordingly the end product? (Quality Manual)', 'هل تقوم وحدة الجودة بإجراءات نمطية للضبط والتأكد من أداء عمليات الإنتاج المختلفة للتأكد من مطابقة كل خطوة لضمان المنتج النهائي؟ (دليل الجودة)'],
    ['Does the Quality unit record the performed In-process Control checks?', 'هل وحدة الجودة تقوم بتسجيل نتائج عمليات الضبط والتأكد؟'],
    ['Does the Quality unit routinely review production records to ensure that procedures were followed and properly documented?', 'هل تقوم وحدة الجودة بمراجعة سجلات الإنتاج للتأكد من أن الإجراءات مطبقة وموثقة بدقة؟'],
    ['Is adequate laboratory space, equipment, and qualified personnel available for required testing?', 'هل مساحة المعمل والأجهزة ومؤهلات العاملين المتاحة لمتطلبات الاختبار كافية؟'],
    ['Are all Quality procedures documented? (Example)', 'هل كل الإجراءات مكتوبة؟'],
    ['Are all written Quality procedures current and approved?', 'هل كل إجراءات الجودة المكتوبة سارية ومعتمدة؟'],
    ['Are qualifications of Quality personnel maintained by training?', 'هل مؤهلات أفراد الجودة تنمى بواسطة التدريب؟'],
  ],
  [
    ['Is all training documented in writing that indicates the date of the training, the type of training, and the signature of both the employee and the trainer?', 'هل يتم تسجيل بيانات التدريب مثل تاريخ التدريب ونوع التدريب وتوقيعات المتدرب والمدرب؟'],
    ['Are training records readily retrievable in a manner that enables one to determine what training an employee has received, which employees have been trained on a particular procedure, or have attended a particular training program?', 'هل تسجيلات التدريب يمكن استرجاعها بسهولة لمعرفة التدريب الذي حصل عليه كل متدرب والمتدربين الذين حصلوا على دورة تدريبية معينة؟'],
    ['Are employees required to report to supervisory personnel any health or physical condition that may have an adverse effect on end product safety and purity? (SOP)', 'هل العاملين مطالبين بإبلاغ المشرف عن أي أمراض يمكن أن يكون لها تأثير على سلامة المنتج النهائي؟ (تعليمات العمل)'],
    ['Are temporary employees given the same training as permanent employees?', 'هل العمال المؤقتين يحصلون على نفس التدريب مثل العمال الدائمين؟'],
  ],
  [
    ['Is access to the facility restricted? Describe how entry is monitored/restricted. (SOP)', 'هل يوجد قيود على دخول المنشأة؟ برجاء وصف إجراءات الأمن الخاصة بالدخول'],
    ['Is there sufficient space in the facility for the type of work and typical volume of production? (Layout)', 'هل يوجد مساحات كافية في موقع العمل تتناسب مع طبيعة الأعمال وحجمها؟'],
    ['Does the layout and organization of the facility prevent mix-ups between different materials?', 'هل تم تخطيط موقع العمل بشكل يمنع اختلاط الخامات والمنتجات المختلفة؟'],
    ['Are temporary employees given the same medical examination as permanent employees?', 'هل العمال المؤقتين يحصلون على نفس الكشف الطبي مثل العمال الدائمين؟'],
    ['Are safety measures taken in the work area to prevent incidents?', 'هل يتم اتباع تعليمات السلامة لمنع الحوادث داخل مناطق العمل؟'],
    ['Does the company provide a proper work environment for the workers (lighting, ventilation, …)?', 'هل تقوم الشركة بتوفير بيئة عمل ملائمة للعاملين (إضاءة، تهوية، ...)؟'],
    ['Does the company provide proper facilities for its workers (toilets, locker rooms, …)?', 'هل تقوم الشركة بتوفير مناطق خدمات مناسبة للعاملين (حمامات، غرف تغيير ملابس، ...)؟'],
    ['Do the company’s workers commit to the use of proper PPE?', 'هل يلتزم العاملين بالشركة باستخدام مهمات الوقاية الشخصية المناسبة؟'],
    ['Does the company apply environmental measurements? And do the measurements match the national law limits?', 'هل تقوم الشركة بعمل قياسات بيئية؟ وهل تتطابق القياسات مع الحدود المنصوص عليها في القانون؟'],
    ['Does the facility follow lean manufacturing practices related to layout (5S, visual control, …)?', 'هل تقوم الشركة باتباع تطبيقات Lean Manufacturing (5S, Visual Control)؟'],
    ['Is this facility maintained in a clean and sanitary condition?', 'هل يتم صيانة ونظافة موقع العمل بشكل ملائم وصحي؟'],
    ['Does this facility have written procedures that describe in sufficient detail the cleaning schedule, methods, equipment and material?', 'هل يوجد إجراءات مكتوبة خاصة بالحفاظ على موقع العمل ونظافته؟'],
    ['Is all the required equipment available on site?', 'هل جميع الماكينات المطلوبة متوفرة بالموقع؟'],
    ['Is equipment cleaned promptly after use? (SOP)', 'هل يتم تنظيف الماكينات جيداً بعد الاستخدام؟ (تعليمات العمل)'],
    ['Are written procedures available for each piece of equipment used in the manufacturing, processing or holding of components, in-process material or finished product?', 'هل يوجد إجراءات مكتوبة متوفرة لكل الماكينات المستخدمة في التصنيع والتشغيل؟'],
    ['Is equipment inspected immediately prior to use to assure cleaning and clearance from previous product?', 'هل تفحص الماكينات فوراً وقبل الاستخدام للتأكد من تنظيفها وإخلائها من المنتج السابق؟'],
    ['Does the facility perform checking and calibration of measurement equipment?', 'هل تقوم المنشأة بإجراء عمليات تحقق ومعايرة لأجهزة القياس؟'],
    ['Are records of calibration checks and inspections maintained in a readily retrievable manner?', 'هل جميع تسجيلات القياس والمعايرة يتم المحافظة عليها لسهولة استرجاعها؟'],
  ],
  [
    ['Does the company have an "Approved Supplier List" for in-coming materials? (Procedure)', 'هل توجد قائمة موردين معتمدين للمواد الموردة؟ (الإجراء)'],
    ['Does the company have current written procedures for acceptance/rejection of in-coming materials?', 'هل توجد إجراءات مكتوبة لقبول أو رفض المواد الموردة؟'],
    ['Are incoming material and components quarantined until approved for use? (SOP)', 'هل المواد الموردة والمكونات تكون تحت التحفظ حتى يتم الإفراج عنها للاستخدام؟ (تعليمات العمل)'],
    ['Are all materials handled in a proper way to maintain their quality? (SOP)', 'هل يتم التعامل مع المواد بشكل مناسب للمحافظة على جودتها؟ (تعليمات العمل)'],
    ['Are rejected materials quarantined and clearly marked to prevent their use? (SOP)', 'هل المواد المرفوضة متحفظ عليها ومميزة بعلامة واضحة لمنع استخدامها؟ (تعليمات العمل)'],
    ['Are actual yields versus received materials calculated at appropriate phases of the operation and at the end of the process?', 'هل يتم حساب المعدلات الحقيقية للإنتاج طبقاً للمواد المستلمة المخصصة لمراحل الإنتاج وفي نهاية الإنتاج؟'],
    ['Are calculations performed by one person? Is there independent verification by a second person?', 'هل يتم إجراء حسابات عمليات التشغيل بواسطة فرد؟ هل يوجد شخص آخر مستقل لإجراء التحقق من الحسابات؟'],
    ['Is finished product stored in an appropriate manner?', 'هل يتم تخزين المنتج النهائي بشكل مناسب؟'],
    ['Are rejected materials labeled, calculated and segregated at each step of production?', 'هل المواد المرفوضة مميزة ومحسوبة ومفصولة في كل خطوة من خطوات الإنتاج؟'],
  ],
  [
    ['Do you comply with local labor laws and regulations?', 'هل تلتزم الشركة بقانون العمل المحلي؟'],
    ['Are employees free to exercise freedom of association and collective bargaining?', 'هل تعطي الشركة للعاملين حرية المشاركة في الاتحادات العمالية؟'],
    ['Does your company have any initiatives regarding climate change? If so give examples.', 'هل يوجد لدى الشركة مبادرات خاصة بالتحكم في التغير المناخي؟ برجاء إعطاء أمثلة.'],
    ['Does your company engage in community service? If so, please provide examples and references.', 'هل تقوم الشركة بالمشاركة في الخدمات المجتمعية؟ برجاء إعطاء أمثلة.'],
    ['Does your company strictly avoid the use of prison labor or any workers subject to the control of the penal system or otherwise under compulsion to work?', 'هل تلتزم الشركة بشكل صارم بتجنب العمالة المقيدة أو عمالة السخرة أو إكراه العمال على العمل؟'],
    ['Does your company encourage employee volunteerism? If so give examples.', 'هل تقوم الشركة بتشجيع العاملين على القيام بأعمال تطوعية لخدمة المجتمع؟ برجاء إعطاء أمثلة'],
    ['Does your company offer workers compensation?', 'هل تقوم الشركة بتعويض العاملين في حالات الإصابات أو الأمراض المهنية؟'],
    ['Does your company offer health insurance to all your employees?', 'هل تقوم الشركة بتقديم تأمين طبي لجميع العاملين فيها؟'],
    ['Does your company comply with the legal regulations related to child labor?', 'هل تقوم الشركة بالالتزام بالاشتراطات القانونية تجاه عمالة الأطفال؟'],
    ['Does the company comply with the national minimum wage level?', 'هل تلتزم الشركة بالحد الأدنى للأجور المحدد قانوناً؟'],
  ],
]

export const AUDIT_QUESTIONS: readonly AuditQuestion[] = A.flatMap((items, s) => items.map(([en, ar], i): AuditQuestion => ({ id: `${s + 1}.${i + 1}`, section: s + 1, en, ar })))

// ---- The questionnaires: the questions each evaluation asks, editable -------------------------
//
// The pre-assessment's and the audit's questions are no longer fixed: setup saves a new version
// of either (edited on screen, or read from an Excel sheet), each question with its weight, each
// section with its own. A new evaluation asks the latest version; one already started keeps the
// version it was started with, so its answers, score and grade never change under it. With no
// version saved, an evaluation asks the built-in form (BUILTIN_PRE, BUILTIN_AUDIT): the forms as
// printed, every question weighing 1, the pre-assessment's two sections 50 % each.

export interface QuestionnaireSection {
  id: number
  en: string
  ar: string
  /** The section's weight in the score (pre-assessment); relative — the weights need not add up to 1. */
  weight: number
}
export interface PreQuestionnaire {
  kind: 'pre'
  /** null: the built-in form. */
  id: string | null
  version: number
  sections: QuestionnaireSection[]
  questions: PreQuestion[]
}
export interface AuditQuestionnaire {
  kind: 'audit'
  id: string | null
  version: number
  sections: QuestionnaireSection[]
  questions: AuditQuestion[]
}
export type Questionnaire = PreQuestionnaire | AuditQuestionnaire

export const BUILTIN_PRE: PreQuestionnaire = { kind: 'pre', id: null, version: 1, sections: PRE_SECTIONS.map((x) => ({ ...x })), questions: [...PRE_QUESTIONS] }
export const BUILTIN_AUDIT: AuditQuestionnaire = { kind: 'audit', id: null, version: 1, sections: AUDIT_SECTIONS.map((x) => ({ ...x, weight: 1 })), questions: [...AUDIT_QUESTIONS] }
export const builtinQuestionnaire = (kind: AssessmentKind): Questionnaire => (kind === 'pre' ? BUILTIN_PRE : BUILTIN_AUDIT)

/** A question's weight: 1 when it has none. */
export const weightOf = (q: { weight?: number }) => (typeof q.weight === 'number' && Number.isFinite(q.weight) && q.weight > 0 ? q.weight : 1)

export const QUESTIONNAIRE_MAX_SECTIONS = 20
export const QUESTIONNAIRE_MAX_QUESTIONS = 300
export const QUESTION_TEXT_MAX = 1000
export const QUESTION_WEIGHT_MAX = 100

/** A questionnaire as setup writes it: no ids (the server numbers the questions of the version it saves). */
export interface QuestionnaireDraft {
  kind: AssessmentKind
  sections: { en: string; ar: string; weight: number }[]
  questions: { section: number; en: string; ar: string; weight: number; need?: PreRequirement }[]
}
/** POST /suppliers/questionnaires */
export type SaveQuestionnaireRequest = QuestionnaireDraft
/** GET /suppliers/questionnaires/current: what a new evaluation asks, and the versions saved. */
export interface CurrentQuestionnaires {
  pre: PreQuestionnaire
  audit: AuditQuestionnaire
  versions: { id: string; kind: AssessmentKind; version: number; questions: number; source: 'edited' | 'excel'; createdAt: string; createdByName: string }[]
}

/** A questionnaire as its draft (to edit it, or to start the next version from it). */
export function questionnaireDraft(qn: Questionnaire): QuestionnaireDraft {
  const index = new Map(qn.sections.map((x, i) => [x.id, i + 1]))
  return {
    kind: qn.kind,
    sections: qn.sections.map((x) => ({ en: x.en, ar: x.ar, weight: x.weight })),
    questions: (qn.questions as (PreQuestion | AuditQuestion)[]).map((q) => ({
      section: index.get(q.section) ?? 1, en: q.en, ar: q.ar, weight: weightOf(q), ...('need' in q && q.need ? { need: q.need } : {}),
    })),
  }
}

/** What is wrong with a draft, in words; none when it can be saved. */
export function questionnaireProblems(d: QuestionnaireDraft): string[] {
  const out: string[] = []
  if (!d.sections.length) out.push('Add at least one section.')
  if (d.sections.length > QUESTIONNAIRE_MAX_SECTIONS) out.push(`At most ${QUESTIONNAIRE_MAX_SECTIONS} sections.`)
  if (!d.questions.length) out.push('Add at least one question.')
  if (d.questions.length > QUESTIONNAIRE_MAX_QUESTIONS) out.push(`At most ${QUESTIONNAIRE_MAX_QUESTIONS} questions.`)
  d.sections.forEach((x, i) => {
    if (!x.en.trim()) out.push(`Section ${i + 1} needs a name.`)
    if (!(Number.isFinite(x.weight) && x.weight > 0 && x.weight <= QUESTION_WEIGHT_MAX)) out.push(`Section ${i + 1}: its weight is a number above 0, up to ${QUESTION_WEIGHT_MAX}.`)
    if (!d.questions.some((q) => q.section === i + 1)) out.push(`Section ${i + 1} (${x.en || '—'}) has no question.`)
  })
  d.questions.forEach((q, i) => {
    if (!q.en.trim() && !q.ar.trim()) out.push(`Question ${i + 1} has no wording.`)
    if (q.en.length > QUESTION_TEXT_MAX || q.ar.length > QUESTION_TEXT_MAX) out.push(`Question ${i + 1} is longer than ${QUESTION_TEXT_MAX} characters.`)
    if (!(Number.isInteger(q.section) && q.section >= 1 && q.section <= d.sections.length)) out.push(`Question ${i + 1}: choose its section.`)
    if (!(Number.isFinite(q.weight) && q.weight > 0 && q.weight <= QUESTION_WEIGHT_MAX)) out.push(`Question ${i + 1}: its weight is a number above 0, up to ${QUESTION_WEIGHT_MAX}.`)
    if (q.need && (d.kind !== 'pre' || !PRE_RESPONSES.includes(q.need.when) || (!q.need.details && !q.need.file))) out.push(`Question ${i + 1}: what it asks for is not complete.`)
  })
  return out
}

/** The questionnaire a draft becomes when saved as version `version` (its id given by the server). */
export function questionnaireFromDraft(d: QuestionnaireDraft, id: string | null, version: number): Questionnaire {
  const no = new Map<number, number>()
  const sections = d.sections.map((x, i) => ({ id: i + 1, en: x.en.trim(), ar: x.ar.trim(), weight: x.weight }))
  const prefix = version > 1 ? `v${version}.` : ''
  const questions = d.questions.map((q) => {
    const n = (no.get(q.section) ?? 0) + 1
    no.set(q.section, n)
    const base = { id: d.kind === 'pre' ? `${prefix}p${q.section}.${n}` : `${prefix}${q.section}.${n}`, section: q.section, en: q.en.trim(), ar: q.ar.trim(), weight: q.weight }
    return d.kind === 'pre' && q.need ? { ...base, no: n, need: q.need } : d.kind === 'pre' ? { ...base, no: n } : base
  })
  return d.kind === 'pre'
    ? { kind: 'pre', id, version, sections, questions: questions as PreQuestion[] }
    : { kind: 'audit', id, version, sections, questions: questions as AuditQuestion[] }
}

// ---- The questionnaire as an Excel sheet: downloaded to edit, uploaded as the next version ----

const SHEET_COLUMNS = {
  section: ['Section', 'القسم'],
  sectionAr: ['Section (Arabic)', 'القسم (عربي)'],
  sectionWeight: ['Section weight', 'وزن القسم'],
  question: ['Question', 'السؤال'],
  questionAr: ['Question (Arabic)', 'السؤال (عربي)'],
  weight: ['Weight', 'الوزن'],
  needWhen: ['Asks for more when (Yes / No / N/A)', 'مطلوب عند'],
  details: ['Details asked', 'التفاصيل المطلوبة'],
  detailsAr: ['Details asked (Arabic)', 'التفاصيل المطلوبة (عربي)'],
  file: ['Evidence asked', 'المستند المطلوب'],
  fileAr: ['Evidence asked (Arabic)', 'المستند المطلوب (عربي)'],
} as const
type SheetColumn = keyof typeof SHEET_COLUMNS
const columnsOf = (kind: AssessmentKind): SheetColumn[] => (kind === 'pre'
  ? ['section', 'sectionAr', 'sectionWeight', 'question', 'questionAr', 'weight', 'needWhen', 'details', 'detailsAr', 'file', 'fileAr']
  : ['section', 'sectionAr', 'question', 'questionAr', 'weight'])
const WHEN_WORDS: Record<PreResponse, string> = { yes: 'Yes', no: 'No', na: 'N/A' }

/** The questionnaire as rows of a sheet, its header first: what "Download as Excel" writes. */
export function questionnaireSheet(qn: Questionnaire): (string | number)[][] {
  const cols = columnsOf(qn.kind)
  const rows: (string | number)[][] = [cols.map((c) => SHEET_COLUMNS[c][0])]
  for (const q of qn.questions as (PreQuestion | AuditQuestion)[]) {
    const s = qn.sections.find((x) => x.id === q.section)
    const need = 'need' in q ? q.need : undefined
    const value: Record<SheetColumn, string | number> = {
      section: s?.en ?? '', sectionAr: s?.ar ?? '', sectionWeight: s?.weight ?? 1, question: q.en, questionAr: q.ar, weight: weightOf(q),
      needWhen: need ? WHEN_WORDS[need.when] : '', details: need?.details?.en ?? '', detailsAr: need?.details?.ar ?? '', file: need?.file?.en ?? '', fileAr: need?.file?.ar ?? '',
    }
    rows.push(cols.map((c) => value[c]))
  }
  return rows
}

const cellText = (v: unknown) => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim()
const headerKey = (v: string) => v.toLowerCase().replace(/[\s_]+/g, ' ').trim()
/** A weight as written: "2", "0.5", "50%" (a percentage, read as 50). */
function readWeight(raw: string): number | null {
  const t = raw.replace(',', '.').replace('%', '').trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
}

/**
 * A sheet read into a draft: the header row found by its column names (English or Arabic, as questionnaireSheet
 * writes them), then one question per row; a section is known by its name, in the order it first appears, and
 * takes the first weight written for it. What cannot be read is said in `problems`.
 */
export function parseQuestionnaireSheet(kind: AssessmentKind, rows: unknown[][]): { draft: QuestionnaireDraft; problems: string[] } {
  const draft: QuestionnaireDraft = { kind, sections: [], questions: [] }
  const problems: string[] = []
  const wanted = columnsOf(kind)
  const headerAt = rows.findIndex((r) => {
    const keys = r.map((c) => headerKey(cellText(c)))
    return SHEET_COLUMNS.question.some((h) => keys.includes(headerKey(h))) && SHEET_COLUMNS.section.some((h) => keys.includes(headerKey(h)))
  })
  if (headerAt < 0) return { draft, problems: ['No header row: the sheet needs the columns "Section" and "Question" (download the current questions for the layout).'] }
  const header = rows[headerAt].map((c) => headerKey(cellText(c)))
  const at = Object.fromEntries(wanted.map((c) => [c, header.findIndex((h) => SHEET_COLUMNS[c].some((name) => headerKey(name) === h))])) as Record<SheetColumn, number>
  const get = (r: unknown[], c: SheetColumn) => (at[c] >= 0 ? cellText(r[at[c]]) : '')
  const sectionIndex = new Map<string, number>()
  rows.slice(headerAt + 1).forEach((r, i) => {
    const line = headerAt + i + 2
    const en = get(r, 'question'), ar = get(r, 'questionAr')
    if (!en && !ar) return
    const sectionName = get(r, 'section') || get(r, 'sectionAr')
    if (!sectionName) { problems.push(`Row ${line}: no section.`); return }
    let section = sectionIndex.get(sectionName.toLowerCase())
    const sw = kind === 'pre' ? readWeight(get(r, 'sectionWeight')) : null
    if (section === undefined) {
      draft.sections.push({ en: get(r, 'section') || sectionName, ar: get(r, 'sectionAr'), weight: sw !== null && !Number.isNaN(sw) ? sw : 1 })
      section = draft.sections.length
      sectionIndex.set(sectionName.toLowerCase(), section)
    }
    if (sw !== null && Number.isNaN(sw)) problems.push(`Row ${line}: the section weight is not a number.`)
    const w = readWeight(get(r, 'weight'))
    if (w !== null && Number.isNaN(w)) problems.push(`Row ${line}: the weight is not a number.`)
    const q: QuestionnaireDraft['questions'][number] = { section, en: en.slice(0, QUESTION_TEXT_MAX), ar: ar.slice(0, QUESTION_TEXT_MAX), weight: w === null || Number.isNaN(w) ? 1 : w }
    if (kind === 'pre') {
      const whenText = get(r, 'needWhen').toLowerCase()
      const when = (Object.keys(WHEN_WORDS) as PreResponse[]).find((k) => [k, WHEN_WORDS[k].toLowerCase(), PRE_RESPONSE_LABELS[k].en.toLowerCase(), PRE_RESPONSE_LABELS[k].ar].includes(whenText))
      const details = get(r, 'details') || get(r, 'detailsAr') ? { en: get(r, 'details') || get(r, 'detailsAr'), ar: get(r, 'detailsAr') || get(r, 'details') } : undefined
      const file = get(r, 'file') || get(r, 'fileAr') ? { en: get(r, 'file') || get(r, 'fileAr'), ar: get(r, 'fileAr') || get(r, 'file') } : undefined
      if (details || file) {
        if (!when && whenText) problems.push(`Row ${line}: "${get(r, 'needWhen')}" is not Yes, No or N/A.`)
        q.need = { when: when ?? 'yes', ...(details ? { details } : {}), ...(file ? { file } : {}) }
      }
    }
    draft.questions.push(q)
  })
  return { draft, problems: [...problems, ...questionnaireProblems(draft)] }
}

export interface AuditSectionScore {
  section: number
  total: number
  yes: number
  na: number
  no: number
  /** (Yes + N/A) / items. */
  result: number
}
export interface AuditScore {
  sections: AuditSectionScore[]
  score: number
  grade: SupplierGrade
  accepted: boolean
  answered: number
  total: number
}

/** The checklist's "Overall Evaluation" table: (Yes + N/A) over the items, each item counted by its weight. */
export function auditScore(answers: AuditAnswers, qn: AuditQuestionnaire = BUILTIN_AUDIT): AuditScore {
  let passW = 0, allW = 0, answered = 0
  const sections = qn.sections.map((s): AuditSectionScore => {
    const qs = qn.questions.filter((q) => q.section === s.id)
    let yes = 0, na = 0, no = 0, secPass = 0, secAll = 0
    for (const q of qs) {
      const v = answers[q.id]?.answer
      const w = weightOf(q)
      secAll += w
      if (v === 'yes') yes++
      if (v === 'na') na++
      if (v === 'no') no++
      if (v === 'yes' || v === 'na') secPass += w
    }
    passW += secPass
    allW += secAll
    answered += yes + na + no
    return { section: s.id, total: qs.length, yes, na, no, result: round4(secAll > 0 ? secPass / secAll : 0) }
  })
  const score = round4(allW > 0 ? passW / allW : 0)
  const grade = gradeOf(score, AUDIT_PASS)
  return { sections, score, grade, accepted: gradeAccepted(grade), answered, total: qn.questions.length }
}

export function cleanAuditAnswers(raw: unknown, qn: AuditQuestionnaire = BUILTIN_AUDIT): AuditAnswers {
  const out: AuditAnswers = {}
  if (!raw || typeof raw !== 'object') return out
  for (const q of qn.questions) {
    const a = (raw as Record<string, unknown>)[q.id] as Partial<Record<keyof AuditAnswer, unknown>> | undefined
    if (!a || typeof a !== 'object') continue
    const answer = AUDIT_ANSWERS.includes(a.answer as AuditAnswerValue) ? (a.answer as AuditAnswerValue) : null
    const remarks = typeof a.remarks === 'string' ? a.remarks.trim().slice(0, ANSWER_TEXT_MAX) : ''
    if (answer || remarks) out[q.id] = { answer, remarks }
  }
  return out
}

/** The audit's header, as the checklist's top rows and its signatures have it. */
export interface AuditHeader {
  scope: string
  auditor: string
  auditorTitle: string
  contactName: string
  contactMobile: string
  address: string
  reviewedBy: string
  approvedBy: string
}
export const EMPTY_AUDIT_HEADER: AuditHeader = { scope: '', auditor: '', auditorTitle: '', contactName: '', contactMobile: '', address: '', reviewedBy: '', approvedBy: '' }

/** The pre-assessment's "Evaluated by" blocks. */
export interface PreHeader {
  evaluatorName: string
  evaluatorTitle: string
  secondEvaluatorName: string
  secondEvaluatorTitle: string
}
export const EMPTY_PRE_HEADER: PreHeader = { evaluatorName: '', evaluatorTitle: '', secondEvaluatorName: '', secondEvaluatorTitle: '' }

// ---- 3. The periodic rating -------------------------------------------------------------------

export type RatingCriterion = 'quality' | 'price' | 'delivery' | 'terms'
export const RATING_CRITERIA: readonly { key: RatingCriterion; en: string; ar: string }[] = [
  { key: 'quality', en: 'Quality', ar: 'الجودة' },
  { key: 'price', en: 'Price', ar: 'السعر' },
  { key: 'delivery', en: 'Delivery date', ar: 'موعد التسليم' },
  { key: 'terms', en: 'Terms and conditions', ar: 'الشروط والأحكام' },
]
export const RATING_PASS = AUDIT_PASS

export type RatingScores = Record<RatingCriterion, number | null>

/** The average of the criteria rated (0–100), and its grade; null with none rated. */
export function ratingScore(s: RatingScores): { score: number; grade: SupplierGrade } | null {
  const given = RATING_CRITERIA.map((c) => s[c.key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  if (!given.length) return null
  const score = Math.round((given.reduce((a, b) => a + b, 0) / given.length) * 100) / 100
  return { score, grade: gradeOf(score / 100, RATING_PASS) }
}

// ---- Where a supplier stands ----------------------------------------------------------------

export type SupplierStatus = 'not-assessed' | 'pre-assessment' | 'awaiting-audit' | 'audit' | 'approved' | 'rejected'
export const SUPPLIER_STATUSES: readonly SupplierStatus[] = ['not-assessed', 'pre-assessment', 'awaiting-audit', 'audit', 'approved', 'rejected']
export const SUPPLIER_STATUS_LABELS: Record<SupplierStatus, string> = {
  'not-assessed': 'Not assessed',
  'pre-assessment': 'Pre-assessment',
  'awaiting-audit': 'Awaiting audit',
  audit: 'Audit in progress',
  approved: 'Approved',
  rejected: 'Rejected',
}

export type AssessmentKind = 'pre' | 'audit'
export type AssessmentStatus = 'open' | 'submitted' | 'completed'

/** From its latest pre-assessment and audit — the same lines as migration 0093's suppliers_refresh. */
export function supplierStatus(
  pre: { status: AssessmentStatus; accepted: boolean | null } | null,
  audit: { status: AssessmentStatus; accepted: boolean | null } | null,
): SupplierStatus {
  if (!pre) return 'not-assessed'
  if (pre.status !== 'completed') return 'pre-assessment'
  if (!pre.accepted) return 'rejected'
  if (!audit) return 'awaiting-audit'
  if (audit.status !== 'completed') return 'audit'
  return audit.accepted ? 'approved' : 'rejected'
}

// ---- The portal's link -------------------------------------------------------------------------

export const PORTAL_PATH = '/supplier-portal'
export const PORTAL_DEFAULT_DAYS = 30
export const PORTAL_MAX_DAYS = 120
/** Evidence files a pre-assessment may carry, and an audit. */
export const MAX_ASSESSMENT_FILES = 120
/** The kinds of evidence accepted: PDF and photos. */
export const EVIDENCE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const
export type EvidenceType = (typeof EVIDENCE_TYPES)[number]

// ---- The API --------------------------------------------------------------------------------------

export interface SupplierSummaryAssessment {
  id: string
  status: AssessmentStatus
  score: number | null
  grade: SupplierGrade | null
  accepted: boolean | null
  completedAt: string | null
  /** Pre-assessment: the link's last day, while it is with the supplier. */
  portalExpiresAt: string | null
}
export interface SupplierRatingSummary {
  id: string
  period: string
  ratedOn: string
  score: number
  grade: SupplierGrade
}

export interface Supplier {
  id: string
  name: string
  supplies: string
  info: SupplierInfo
  notes: string
  status: SupplierStatus
  pre: SupplierSummaryAssessment | null
  audit: SupplierSummaryAssessment | null
  rating: SupplierRatingSummary | null
  version: number
  createdAt: string
  createdByName: string
  updatedAt: string
  updatedByName: string
}

export interface SupplierCounts {
  total: number
  'not-assessed': number
  'pre-assessment': number
  'awaiting-audit': number
  audit: number
  approved: number
  rejected: number
}

export interface SupplierList {
  suppliers: Supplier[]
  total: number
  hasMore: boolean
  counts: SupplierCounts
}

export interface SupplierListQuery {
  q?: string
  status?: SupplierStatus
  grade?: SupplierGrade
  /** Excel's column filters, as JSON (ColumnFilters), and the sort as "column:asc|desc". */
  cf?: string
  sort?: string
  offset?: number
  limit?: number
}

export interface SupplierData {
  name: string
  supplies: string
  info: SupplierInfo
  notes: string
}
export type SaveSupplierRequest = SupplierData & ({ submissionId: string } | { version: number })

export interface SupplierFile {
  id: string
  assessmentId: string | null
  questionId: string
  fileName: string
  contentType: EvidenceType
  byteSize: number
  via: 'app' | 'portal'
  uploadedByName: string
  uploadedAt: string
}

export interface Assessment {
  id: string
  supplierId: string
  supplierName: string
  kind: AssessmentKind
  form: string
  status: AssessmentStatus
  /** PreAnswers for a pre-assessment, AuditAnswers for an audit. */
  answers: PreAnswers | AuditAnswers
  header: Partial<PreHeader & AuditHeader>
  /** What the supplier gave on the portal, before it is taken into the supplier's record. */
  supplierInfo: SupplierInfo
  remarks: string
  assessedOn: string | null
  supplierScore: number | null
  score: number | null
  grade: SupplierGrade | null
  accepted: boolean | null
  answered: number
  total: number
  portalExpiresAt: string | null
  portalOpenedAt: string | null
  submittedAt: string | null
  submittedBy: string
  completedAt: string | null
  completedByName: string
  /** The questions it asks: a saved version (setup), or the built-in form when null. */
  questionnaireId: string | null
  files: SupplierFile[]
  version: number
  createdAt: string
  createdByName: string
  updatedAt: string
  updatedByName: string
}

export interface SupplierRating {
  id: string
  supplierId: string
  period: string
  ratedOn: string
  quality: number | null
  price: number | null
  delivery: number | null
  terms: number | null
  score: number
  grade: SupplierGrade
  ratedBy: string
  notes: string
  source: 'app' | 'import'
  version: number
  createdAt: string
  createdByName: string
}

/** A rating on the Periodic rating tab: with its supplier's name. */
export interface SupplierRatingRow extends SupplierRating {
  supplierName: string
  supplies: string
}
/** GET /suppliers/ratings */
export interface SupplierRatingList {
  ratings: SupplierRatingRow[]
  total: number
  hasMore: boolean
  /** The periods rated, newest first: what the period filter offers. */
  periods: string[]
}

export interface SupplierHistoryEntry {
  at: string
  userName: string
  action: string
  entity: string
  field: string | null
  oldValue: string | null
  newValue: string | null
  item: string | null
}

export interface SupplierDetail {
  supplier: Supplier
  assessments: Assessment[]
  ratings: SupplierRating[]
  history: SupplierHistoryEntry[]
}

/** POST /suppliers/:id/assessments — a new pre-assessment (with its portal link) or audit. */
export interface StartAssessmentRequest {
  kind: AssessmentKind
  submissionId: string
  /** Pre-assessment: days the link stays open. */
  portalDays?: number
}
/** The link is shown once, when it is made: only its hash is kept. */
export interface StartAssessmentResponse {
  assessment: Assessment
  portalToken: string | null
}

export interface SaveAssessmentRequest {
  version: number
  answers: PreAnswers | AuditAnswers
  header: Partial<PreHeader & AuditHeader>
  remarks: string
  assessedOn: string | null
  supplierInfo?: SupplierInfo
}

export interface RatingData {
  period: string
  ratedOn: string
  quality: number | null
  price: number | null
  delivery: number | null
  terms: number | null
  ratedBy: string
  notes: string
}
export type SaveRatingRequest = RatingData & ({ submissionId: string } | { version: number })

export interface RatingImportRow extends RatingData {
  supplier: string
}
export interface RatingImportResult {
  created: number
  updated: number
  newSuppliers: number
}
export const RATING_IMPORT_CHUNK = 500

// ---- The portal (no sign-in: the link is the key) ----------------------------------------------------

export interface PortalView {
  supplierName: string
  form: string
  status: AssessmentStatus
  expiresAt: string
  info: SupplierInfo
  answers: PreAnswers
  files: SupplierFile[]
  submittedAt: string | null
  /** The questions this pre-assessment asks (the version it was started with). */
  questionnaire: PreQuestionnaire
}
export interface PortalSaveRequest {
  info: SupplierInfo
  answers: PreAnswers
}

// ---- Reading the periodic ratings' workbook ----------------------------------------------------------

const HEADER_WORDS: Record<keyof Omit<RatingImportRow, 'ratedOn' | 'ratedBy' | 'notes'>, RegExp> = {
  supplier: /supplier|vendor|المورد|اسم المورد/i,
  quality: /quality|الجودة/i,
  price: /price|cost|السعر/i,
  delivery: /delivery|التسليم|التوريد/i,
  terms: /terms|conditions|الشروط/i,
  period: /period|year|الفترة|السنة/i,
}

/** A cell as a number: 85, "85%", "0,85"; null when it is not one (or below 0). `percent` when it was written with %. */
export function readScore(v: unknown): { n: number; percent: boolean } | null {
  if (v === null || v === undefined || v === '') return null
  const raw = String(v).trim()
  const n = typeof v === 'number' ? v : Number(raw.replace('%', '').replace(',', '.').trim())
  if (!Number.isFinite(n) || n < 0) return null
  return { n, percent: raw.endsWith('%') }
}

/**
 * The scale a sheet's marks are on, from the largest: fractions of one (Excel's percentages), out of 5, out of 10,
 * or out of 100. A mark written with % is out of 100 whatever the others are.
 */
export function ratingScale(max: number): 1 | 5 | 10 | 100 {
  return max <= 1 ? 1 : max <= 5 ? 5 : max <= 10 ? 10 : 100
}

/**
 * The rows of a ratings sheet: its header row is the first naming a supplier and at least one criterion; each
 * row below with a supplier's name is a rating. `period` and `ratedOn` fill what the sheet does not say.
 */
export function parseRatingSheet(rows: unknown[][], defaults: { period: string; ratedOn: string; ratedBy: string }): { rows: RatingImportRow[]; scale: 1 | 5 | 10 | 100 } {
  const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())
  const headerAt = rows.findIndex((r) => r.some((c) => HEADER_WORDS.supplier.test(text(c))) && RATING_CRITERIA.some((k) => r.some((c) => HEADER_WORDS[k.key].test(text(c)))))
  if (headerAt < 0) return { rows: [], scale: 100 }
  const header = rows[headerAt].map(text)
  const col = (key: keyof typeof HEADER_WORDS) => header.findIndex((h) => HEADER_WORDS[key].test(h))
  const at = { supplier: col('supplier'), quality: col('quality'), price: col('price'), delivery: col('delivery'), terms: col('terms'), period: col('period') }
  const body = rows.slice(headerAt + 1).filter((r) => text(r[at.supplier]))
  const marks = body.flatMap((r) => RATING_CRITERIA.map((c) => (at[c.key] >= 0 ? readScore(r[at[c.key]]) : null))).filter((m): m is { n: number; percent: boolean } => !!m && !m.percent)
  const scale = ratingScale(Math.max(0, ...marks.map((m) => m.n)))
  const out: RatingImportRow[] = []
  for (const r of body) {
    const pick = (i: number) => {
      const m = i >= 0 ? readScore(r[i]) : null
      if (!m) return null
      const pct = m.percent ? m.n : (m.n * 100) / scale
      return pct > 100 ? null : Math.round(pct * 100) / 100
    }
    const row: RatingImportRow = {
      supplier: text(r[at.supplier]).slice(0, 200),
      period: (at.period >= 0 && text(r[at.period]).slice(0, 40)) || defaults.period,
      ratedOn: defaults.ratedOn,
      quality: pick(at.quality),
      price: pick(at.price),
      delivery: pick(at.delivery),
      terms: pick(at.terms),
      ratedBy: defaults.ratedBy,
      notes: '',
    }
    if (ratingScore(row)) out.push(row)
  }
  return { rows: out, scale }
}

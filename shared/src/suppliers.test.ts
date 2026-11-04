import { describe, expect, it } from 'vitest'
import {
  AUDIT_QUESTIONS, PRE_QUESTIONS, auditScore, cleanPreAnswers, gradeOf, parseRatingSheet, preAssessmentScore, preMissing, preUnevaluated, ratingScore, readScore,
  supplierStatus, type AuditAnswers, type PreAnswers,
} from './suppliers'

const pre = (fn: (id: string, i: number) => Partial<PreAnswers[string]>): PreAnswers =>
  Object.fromEntries(PRE_QUESTIONS.map((q, i) => [q.id, { response: 'yes', details: '', evaluation: 'accepted', remarks: '', ...fn(q.id, i) }]))

describe('§28 the pre-assessment, as the workbook works it out', () => {
  it('has the workbook’s 17 + 18 questions', () => {
    expect(PRE_QUESTIONS.filter((q) => q.section === 1)).toHaveLength(17)
    expect(PRE_QUESTIONS.filter((q) => q.section === 2)).toHaveLength(18)
    expect(new Set(PRE_QUESTIONS.map((q) => q.id)).size).toBe(35)
  })

  it('weighs each section 50 %: accepted over its questions; A from 75 %, B from 60 %, else C (not approved)', () => {
    expect(preAssessmentScore(pre(() => ({}))).score).toBe(1)
    // Section 1: 9 of 17 accepted; section 2: 18 of 18 → 0.5·9/17 + 0.5 = 0.7647 → A
    const s = preAssessmentScore(pre((id) => (id.startsWith('p1.') && Number(id.slice(3)) > 9 ? { evaluation: 'rejected' } : {})))
    expect(s.sections[0]).toMatchObject({ total: 17, accepted: 9, rejected: 8 })
    expect(s.score).toBeCloseTo(0.5 * 9 / 17 + 0.5, 4)
    expect(s.grade).toBe('A')
    // Section 2: 4 of 18 → 0.5 + 0.5·4/18 = 0.6111 → B
    const b = preAssessmentScore(pre((id) => (id.startsWith('p2.') && Number(id.slice(3)) > 4 ? { evaluation: 'rejected' } : {})))
    expect(b.grade).toBe('B')
    expect(b.accepted).toBe(true)
    const c = preAssessmentScore(pre((id) => (id.startsWith('p2.') ? { evaluation: 'rejected' } : {})))
    expect(c.score).toBe(0.5)
    expect(c.grade).toBe('C')
    expect(c.accepted).toBe(false)
  })

  it('counts the supplier’s own Yes and Not Applicable apart from quality’s evaluation', () => {
    const s = preAssessmentScore(pre((_, i) => (i % 2 ? { response: 'na', evaluation: 'rejected' } : i % 3 ? {} : { response: 'no' })))
    expect(s.supplierScore).toBeGreaterThan(s.score)
    expect(s.answered).toBe(35)
  })

  it('will not let the supplier send without the details and evidence an answer calls for', () => {
    const answers = pre(() => ({ evaluation: null }))
    const missing = preMissing(answers, {})
    // ISO 9001: Yes → the number and a copy.
    expect(missing).toContainEqual({ questionId: 'p1.1', what: 'details' })
    expect(missing).toContainEqual({ questionId: 'p1.1', what: 'file' })
    // The clean record: Yes needs nothing.
    expect(missing.some((m) => m.questionId === 'p1.7')).toBe(false)
    answers['p1.7'] = { ...answers['p1.7'], response: 'no' }
    expect(preMissing(answers, {})).toContainEqual({ questionId: 'p1.7', what: 'details' })
    // Not applicable asks for nothing.
    answers['p1.1'] = { ...answers['p1.1'], response: 'na' }
    expect(preMissing(answers, {}).some((m) => m.questionId === 'p1.1')).toBe(false)
    delete answers['p2.2']
    expect(preMissing(answers, {})).toContainEqual({ questionId: 'p2.2', what: 'response' })
    // Everything given: nothing missing.
    const full = pre(() => ({ details: 'x' }))
    const files = Object.fromEntries(PRE_QUESTIONS.map((q) => [q.id, 1]))
    expect(preMissing(full, files)).toEqual([])
    expect(preUnevaluated(full)).toEqual([])
  })

  it('keeps only the known questions and values', () => {
    const clean = cleanPreAnswers({ 'p1.1': { response: 'maybe', details: ' x ', evaluation: 'accepted' }, nope: { response: 'yes' }, 'p1.2': 'yes' })
    expect(clean).toEqual({ 'p1.1': { response: null, details: 'x', evaluation: 'accepted', remarks: '' } })
  })
})

describe('§28 the audit checklist', () => {
  it('has the checklist’s 50 items in five sections', () => {
    expect(AUDIT_QUESTIONS).toHaveLength(50)
    expect([1, 2, 3, 4, 5].map((s) => AUDIT_QUESTIONS.filter((q) => q.section === s).length)).toEqual([9, 4, 18, 9, 10])
  })
  it('scores (Yes + N/A) over the items: A from 80 %, B from 60 %', () => {
    const all = (fn: (i: number) => 'yes' | 'na' | 'no' | null): AuditAnswers => Object.fromEntries(AUDIT_QUESTIONS.map((q, i) => [q.id, { answer: fn(i), remarks: '' }]))
    expect(auditScore(all(() => 'yes'))).toMatchObject({ score: 1, grade: 'A', accepted: true, answered: 50 })
    expect(auditScore(all((i) => (i < 40 ? (i % 2 ? 'na' : 'yes') : 'no')))).toMatchObject({ score: 0.8, grade: 'A' })
    expect(auditScore(all((i) => (i < 30 ? 'yes' : 'no')))).toMatchObject({ score: 0.6, grade: 'B' })
    const c = auditScore(all((i) => (i < 29 ? 'yes' : null)))
    expect(c).toMatchObject({ grade: 'C', accepted: false, answered: 29 })
    expect(c.sections[0]).toMatchObject({ yes: 9, result: 1 })
  })
})

describe('§28 the periodic rating and where a supplier stands', () => {
  it('averages the criteria rated', () => {
    expect(ratingScore({ quality: 90, price: 70, delivery: 80, terms: null })).toEqual({ score: 80, grade: 'A' })
    expect(ratingScore({ quality: 50, price: null, delivery: null, terms: null })).toEqual({ score: 50, grade: 'C' })
    expect(ratingScore({ quality: null, price: null, delivery: null, terms: null })).toBeNull()
    expect(gradeOf(0.6, { A: 0.8, B: 0.6 })).toBe('B')
  })
  it('reads a ratings sheet by its headers, Arabic or English, on its own scale', () => {
    expect([readScore('85%'), readScore('0,85'), readScore(85), readScore('x'), readScore(-1)]).toEqual([{ n: 85, percent: true }, { n: 0.85, percent: false }, { n: 85, percent: false }, null, null])
    const sheet = (a: unknown[], b: unknown[]) => [
      ['Supplier evaluation 2026'],
      ['#', 'المورد', 'الجودة', 'السعر', 'موعد التسليم', 'الشروط والأحكام'],
      [1, 'Ezz Steel', ...a],
      [2, '', 1, 1, 1, 1],
      [3, 'Steel Two', ...b],
      [4, 'No marks'],
    ]
    const d = { period: '2026', ratedOn: '2026-10-31', ratedBy: 'Yasser' }
    // Excel's percentages: fractions of one; one written with % stays as it is.
    expect(parseRatingSheet(sheet(['0.9', '0.8', '70%', ''], ['1', '0.5', '0.5', '0.5']), d)).toEqual({ scale: 1, rows: [
      { supplier: 'Ezz Steel', period: '2026', ratedOn: '2026-10-31', quality: 90, price: 80, delivery: 70, terms: null, ratedBy: 'Yasser', notes: '' },
      { supplier: 'Steel Two', period: '2026', ratedOn: '2026-10-31', quality: 100, price: 50, delivery: 50, terms: 50, ratedBy: 'Yasser', notes: '' },
    ] })
    // Out of 5, out of 10, out of 100.
    expect(parseRatingSheet(sheet([4, 3, 5, 2], [1, 1, 1, 1]), d).rows[0]).toMatchObject({ quality: 80, price: 60, delivery: 100, terms: 40 })
    expect(parseRatingSheet(sheet([8, 7, 9, 10], [6, 6, 6, 6]), d)).toMatchObject({ scale: 10, rows: [{ quality: 80 }, { quality: 60 }] })
    expect(parseRatingSheet(sheet([85, 70, 90, 60], [100, 40, 30, 20]), d)).toMatchObject({ scale: 100, rows: [{ quality: 85, terms: 60 }, { quality: 100 }] })
    expect(parseRatingSheet([['a', 'b'], [1, 2]], d)).toEqual({ rows: [], scale: 100 })
  })
  it('stands where its latest pre-assessment and audit put it', () => {
    expect(supplierStatus(null, null)).toBe('not-assessed')
    expect(supplierStatus({ status: 'open', accepted: null }, null)).toBe('pre-assessment')
    expect(supplierStatus({ status: 'completed', accepted: false }, null)).toBe('rejected')
    expect(supplierStatus({ status: 'completed', accepted: true }, null)).toBe('awaiting-audit')
    expect(supplierStatus({ status: 'completed', accepted: true }, { status: 'open', accepted: null })).toBe('audit')
    expect(supplierStatus({ status: 'completed', accepted: true }, { status: 'completed', accepted: true })).toBe('approved')
    expect(supplierStatus({ status: 'completed', accepted: true }, { status: 'completed', accepted: false })).toBe('rejected')
  })
})

describe('editable questionnaires, with weights', () => {
  it('weighs questions and sections: a question of weight 3 counts as three', async () => {
    const { auditScore, preAssessmentScore, questionnaireFromDraft } = await import('./suppliers')
    const audit = questionnaireFromDraft({ kind: 'audit', sections: [{ en: 'A', ar: '', weight: 1 }], questions: [{ section: 1, en: 'q1', ar: '', weight: 3 }, { section: 1, en: 'q2', ar: '', weight: 1 }] }, 'x', 2)
    expect(audit.questions.map((q) => q.id)).toEqual(['v2.1.1', 'v2.1.2'])
    expect(auditScore({ 'v2.1.1': { answer: 'yes', remarks: '' }, 'v2.1.2': { answer: 'no', remarks: '' } }, audit as never)).toMatchObject({ score: 0.75, grade: 'B', total: 2 })
    const pre = questionnaireFromDraft({ kind: 'pre', sections: [{ en: 'S1', ar: '', weight: 3 }, { en: 'S2', ar: '', weight: 1 }], questions: [{ section: 1, en: 'a', ar: '', weight: 1 }, { section: 2, en: 'b', ar: '', weight: 1 }] }, 'y', 3)
    const s = preAssessmentScore({ 'v3.p1.1': { response: 'yes', details: '', evaluation: 'accepted', remarks: '' }, 'v3.p2.1': { response: 'no', details: '', evaluation: 'rejected', remarks: '' } }, pre as never)
    expect(s.score).toBe(0.75)
    expect(s.grade).toBe('A')
  })

  it('writes the questions to a sheet and reads them back the same, weights and what each asks for', async () => {
    const { BUILTIN_PRE, BUILTIN_AUDIT, questionnaireSheet, parseQuestionnaireSheet, questionnaireDraft } = await import('./suppliers')
    for (const qn of [BUILTIN_PRE, BUILTIN_AUDIT]) {
      const { draft, problems } = parseQuestionnaireSheet(qn.kind, questionnaireSheet(qn).map((r) => r.map(String)))
      expect(problems).toEqual([])
      expect(draft).toEqual(questionnaireDraft(qn))
    }
  })

  it('says what a sheet lacks', async () => {
    const { parseQuestionnaireSheet } = await import('./suppliers')
    expect(parseQuestionnaireSheet('audit', [['x', 'y']]).problems[0]).toMatch(/header/)
    const r = parseQuestionnaireSheet('audit', [['Section', 'Question', 'Weight'], ['S', 'Is it clean?', 'two'], ['', 'No section', '1']])
    expect(r.problems).toEqual(expect.arrayContaining([expect.stringMatching(/Row 2: the weight/), expect.stringMatching(/Row 3: no section/)]))
    expect(r.draft.questions).toHaveLength(1)
  })
})

import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  AUDIT_QUESTIONS, PRE_QUESTIONS, PRE_SECTIONS, AUDIT_SECTIONS,
  type Assessment, type AuditAnswers, type PortalView, type PreAnswers, type RatingImportResult, type StartAssessmentResponse, type Supplier, type SupplierDetail,
  type SupplierFile, type SupplierList, type SupplierRating,
} from '@qc/shared/suppliers'
import type { ApiErrorBody } from '@qc/shared/api'
import { runReadOnlyQuery } from '../src/ai/runQuery'
import { calendarDay, TestApp, type Session } from './harness'

// §28 — supplier evaluation: a supplier's record, its pre-assessment sent as a
// link and answered without an account (evidence required where a question
// asks for it), quality's evaluation and grade, the audit that only follows an
// accepted pre-assessment, its photos and grade, the periodic ratings and
// their workbook, and the assistant's views.

const app = new TestApp()
let admin: Session, writer: Session, reader: Session, outsider: Session
const today = calendarDay()
const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n')
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)])

type R<T> = T & ApiErrorBody
const post = <T>(path: string, body: unknown, as: Session | null = writer) => app.api<R<T>>('POST', path, { token: as?.token, body })
const put = <T>(path: string, body: unknown, as: Session | null = writer) => app.api<R<T>>('PUT', path, { token: as?.token, body })
const get = <T>(path: string, as: Session | null = reader) => app.api<R<T>>('GET', path, { token: as?.token })
const newSupplier = async (name: string, as = writer) =>
  (await post<Supplier>('/api/suppliers', { name, supplies: 'Coils', info: { city: 'Cairo', contactName: 'Ahmed', bogus: 'x' }, notes: '', submissionId: randomUUID() }, as)).body
const detail = async (id: string) => (await get<SupplierDetail>(`/api/suppliers/${id}`)).body
const upload = (path: string, bytes: Buffer, name: string, questionId: string, as: Session | null = writer) => {
  const form = new FormData()
  form.append('questionId', questionId)
  form.append('file', new Blob([bytes]), name)
  return app.api<R<SupplierFile>>('POST', path, { token: as?.token, raw: form })
}
const ai = async (sql: string) => {
  const res = await runReadOnlyQuery(app.aiReader.poolFor(['materials'])!, sql, { maxRows: 100, timeoutMs: 10_000, timeZone: app.config.FACTORY_TIMEZONE })
  if (!res.ok) throw new Error(res.error)
  return res.rows.map((r) => Object.fromEntries(res.columns.map((c, i) => [c, (r as unknown[])[i]])))
}

/** The supplier's answers: Yes everywhere, with the details asked for. */
const yesToAll = (): PreAnswers => Object.fromEntries(PRE_QUESTIONS.map((q) => [q.id, { response: 'yes', details: q.need?.details ? 'ISO-123' : '', evaluation: null, remarks: '' }]))

beforeAll(async () => {
  await app.start(); await app.resetDatabase()
  admin = await app.register('admin', 'Administrator')
  const sessions: Session[] = []
  for (const [username, role] of [['supwriter', 'supervisor'], ['supreader', 'supervisor'], ['outsider', 'inspector']] as const) {
    expect((await app.api('POST', '/api/users', { token: admin.token, body: { username, password: 'Password#1', name: username, role } })).status).toBe(201)
    sessions.push(await app.login(username))
  }
  ;[writer, reader, outsider] = sessions
})
afterAll(() => app.stop())

describe('§28 suppliers', () => {
  it('opens to whoever may see Suppliers, records for whoever may evaluate, and sets up for administrators', async () => {
    expect((await get('/api/suppliers', outsider)).status).toBe(403)
    expect((await get('/api/suppliers', null)).status).toBe(401)
    const s = await newSupplier('Gate Co')
    expect(s.info).toEqual({ city: 'Cairo', contactName: 'Ahmed' })
    expect(s.status).toBe('not-assessed')
    expect((await app.api('DELETE', `/api/suppliers/${s.id}`, { token: writer.token })).status).toBe(403)
    // The same name twice, whatever its case: one supplier.
    const twice = await post('/api/suppliers', { name: 'gate co ', submissionId: randomUUID() })
    expect(twice.status).toBe(409)
    // Corrected, the log keeps what changed.
    const changed = await put<Supplier>(`/api/suppliers/${s.id}`, { ...s, supplies: 'Coils and sheets', info: { ...s.info, country: 'Egypt' }, version: s.version })
    expect(changed.status).toBe(200)
    expect((await put(`/api/suppliers/${s.id}`, { ...s, version: s.version })).status).toBe(409)
    const d = await detail(s.id)
    expect(d.history.map((h) => h.field)).toEqual(expect.arrayContaining(['supplies', 'country']))
    expect((await app.api('DELETE', `/api/suppliers/${s.id}`, { token: admin.token })).status).toBe(204)
    expect((await get(`/api/suppliers/${s.id}`)).status).toBe(404)
  })

  it('takes a pre-assessment through the portal: evidence owed blocks sending; quality grades it', async () => {
    const s = await newSupplier('Portal Steel')
    // An audit cannot come first.
    expect((await post(`/api/suppliers/${s.id}/assessments`, { kind: 'audit', submissionId: randomUUID() })).status).toBe(400)
    const started = await post<StartAssessmentResponse>(`/api/suppliers/${s.id}/assessments`, { kind: 'pre', submissionId: randomUUID(), portalDays: 10 })
    expect(started.status).toBe(201)
    const token = started.body.portalToken!
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(started.body.assessment).toMatchObject({ kind: 'pre', status: 'open', form: 'F-QHSE-0.13-05', total: 35 })
    // One under way at a time.
    expect((await post(`/api/suppliers/${s.id}/assessments`, { kind: 'pre', submissionId: randomUUID() })).status).toBe(400)
    expect((await detail(s.id)).supplier.status).toBe('pre-assessment')

    // The portal, without an account: a wrong link is not found.
    expect((await get(`/api/supplier-portal/${'x'.repeat(43)}`, null)).status).toBe(404)
    expect((await get('/api/supplier-portal/short', null)).status).toBe(404)
    const opened = await get<PortalView>(`/api/supplier-portal/${token}`, null)
    expect(opened.status).toBe(200)
    expect(opened.body).toMatchObject({ supplierName: 'Portal Steel', status: 'open', info: { city: 'Cairo' } })

    // It writes its answers and details; an evaluation it sends is ignored.
    const answers = yesToAll()
    answers['p1.1'].evaluation = 'accepted'
    const saved = await put<PortalView>(`/api/supplier-portal/${token}`, { info: { contactEmail: 'qa@portal.example', contactName: 'Mona' }, answers }, null)
    expect(saved.status).toBe(200)
    expect(saved.body.answers['p1.1']).toEqual({ response: 'yes', details: 'ISO-123', evaluation: null, remarks: '' })

    // Sending without the certificates: refused, with what is missing.
    const early = await post<{ error: { details: { missing: { questionId: string; what: string }[] } } }>(`/api/supplier-portal/${token}/submit`, {}, null)
    expect(early.status).toBe(400)
    const owed = early.body.error.details.missing
    expect(owed.every((m) => m.what === 'file')).toBe(true)
    const needFile = PRE_QUESTIONS.filter((q) => q.need?.file && q.need.when === 'yes').map((q) => q.id)
    expect(owed.map((m) => m.questionId).sort()).toEqual([...needFile].sort())

    // Evidence: PDFs and photos only; an unknown question refused.
    expect((await upload(`/api/supplier-portal/${token}/files`, Buffer.from('not a pdf'), 'x.pdf', 'p1.1', null)).status).toBe(400)
    expect((await upload(`/api/supplier-portal/${token}/files`, pdf, 'x.pdf', 'p9.9', null)).status).toBe(400)
    const files: SupplierFile[] = []
    for (const q of needFile) {
      const f = await upload(`/api/supplier-portal/${token}/files`, q === 'p1.3' ? png : pdf, `${q}.${q === 'p1.3' ? 'png' : 'pdf'}`, q, null)
      expect(f.status, q).toBe(201)
      files.push(f.body)
    }
    expect(files.find((f) => f.questionId === 'p1.3')!.contentType).toBe('image/png')
    // It may take one back and send it again.
    expect((await app.api('DELETE', `/api/supplier-portal/${token}/files/${files[0].id}`)).status).toBe(204)
    expect((await post(`/api/supplier-portal/${token}/submit`, {}, null)).status).toBe(400)
    expect((await upload(`/api/supplier-portal/${token}/files`, pdf, 'again.pdf', files[0].questionId, null)).status).toBe(201)
    const content = await app.api<string>('GET', `/api/supplier-portal/${token}/files/${files.find((f) => f.contentType === 'application/pdf' && f !== files[0])!.id}/content`)
    expect(content.status).toBe(200)
    expect(content.headers.get('content-type')).toBe('application/pdf')

    const sent = await post<PortalView>(`/api/supplier-portal/${token}/submit`, {}, null)
    expect(sent.status).toBe(200)
    expect(sent.body.status).toBe('submitted')
    // The link now reads only.
    expect((await put(`/api/supplier-portal/${token}`, { info: {}, answers }, null)).status).toBe(409)
    expect((await upload(`/api/supplier-portal/${token}/files`, pdf, 'late.pdf', '', null)).status).toBe(409)
    // Its details joined its record; the person who sent the link heard of it.
    let d = await detail(s.id)
    expect(d.supplier.info).toMatchObject({ city: 'Cairo', contactName: 'Mona', contactEmail: 'qa@portal.example' })
    const bell = await app.api<{ notifications: { kind: string; title: string; link: string }[] }>('GET', '/api/notifications', { token: writer.token })
    expect(bell.body.notifications[0]).toMatchObject({ kind: 'supplier', title: 'Portal Steel sent its pre-assessment', link: `/qa/suppliers?supplier=${s.id}` })

    // Quality evaluates: every answer, then completes. 9 of 17 and 18 of 18 accepted → 76.5 % → A.
    let a = d.assessments[0]
    expect(a.status).toBe('submitted')
    expect((await post(`/api/suppliers/assessments/${a.id}/complete`, { version: a.version })).status).toBe(400)
    const evaluated = Object.fromEntries(Object.entries(a.answers as PreAnswers).map(([id, x]) => {
      const n = Number(id.slice(3))
      return [id, { ...x, evaluation: id.startsWith('p1.') && n > 9 ? 'rejected' : 'accepted', remarks: n === 1 ? 'Valid until 2027' : '' }]
    }))
    const saveRes = await put<Assessment>(`/api/suppliers/assessments/${a.id}`, { version: a.version, answers: evaluated, header: { evaluatorName: 'QA lead' }, remarks: 'Good', assessedOn: null })
    expect(saveRes.status).toBe(200)
    a = saveRes.body
    const done = await post<Assessment>(`/api/suppliers/assessments/${a.id}/complete`, { version: a.version })
    expect(done.status).toBe(200)
    expect(done.body).toMatchObject({ status: 'completed', grade: 'A', accepted: true, assessedOn: today })
    expect(done.body.score).toBeCloseTo(0.5 * 9 / 17 + 0.5, 4)
    expect((await get(`/api/supplier-portal/${token}`, null)).status).toBe(404)
    d = await detail(s.id)
    expect(d.supplier).toMatchObject({ status: 'awaiting-audit', pre: { grade: 'A', accepted: true } })
    // Completed, it reads only until reopened (by an administrator).
    expect((await put(`/api/suppliers/assessments/${a.id}`, { version: done.body.version, answers: evaluated, header: {}, remarks: '', assessedOn: null })).status).toBe(400)
    expect((await post(`/api/suppliers/assessments/${a.id}/reopen`, { version: done.body.version })).status).toBe(403)
    const reopened = await post<Assessment>(`/api/suppliers/assessments/${a.id}/reopen`, { version: done.body.version }, admin)
    expect(reopened.body).toMatchObject({ status: 'submitted', grade: null })
    expect((await detail(s.id)).supplier.status).toBe('pre-assessment')
    expect((await post<Assessment>(`/api/suppliers/assessments/${a.id}/complete`, { version: reopened.body.version })).body.grade).toBe('A')
  })

  it('a link expires, is replaced, and sends a supplier back its answers to correct', async () => {
    const s = await newSupplier('Link Works')
    const started = (await post<StartAssessmentResponse>(`/api/suppliers/${s.id}/assessments`, { kind: 'pre', submissionId: randomUUID() })).body
    const first = started.portalToken!
    const again = await post<StartAssessmentResponse>(`/api/suppliers/assessments/${started.assessment.id}/link`, { version: started.assessment.version, portalDays: 5 })
    expect(again.status).toBe(200)
    expect((await get(`/api/supplier-portal/${first}`, null)).status).toBe(404)
    const second = again.body.portalToken!
    expect((await get(`/api/supplier-portal/${second}`, null)).status).toBe(200)
    await app.db.query(`UPDATE supplier_assessments SET portal_expires_at = now() - interval '1 minute' WHERE id = $1`, [started.assessment.id])
    expect((await get(`/api/supplier-portal/${second}`, null)).status).toBe(410)
  })

  it('quality may enter a paper questionnaire for the supplier, under the same checks', async () => {
    const s = await newSupplier('Paper Bolts')
    let a = (await post<StartAssessmentResponse>(`/api/suppliers/${s.id}/assessments`, { kind: 'pre', submissionId: randomUUID() })).body.assessment
    // C: everything rejected in section 2.
    const answers = Object.fromEntries(PRE_QUESTIONS.map((q) => [q.id, { response: q.need ? 'na' : 'no', details: '', evaluation: q.section === 1 ? 'accepted' : 'rejected', remarks: '' }]))
    a = (await put<Assessment>(`/api/suppliers/assessments/${a.id}`, { version: a.version, answers, header: {}, remarks: '', assessedOn: null, supplierInfo: { ...a.supplierInfo, country: 'Turkey' } })).body
    expect(a.supplierInfo).toEqual({ city: 'Cairo', contactName: 'Ahmed', country: 'Turkey' })
    const sent = await post<Assessment>(`/api/suppliers/assessments/${a.id}/submit`, { version: a.version })
    expect(sent.status).toBe(200)
    expect(sent.body.submittedBy).toBe('supwriter')
    const done = await post<Assessment>(`/api/suppliers/assessments/${a.id}/complete`, { version: sent.body.version })
    expect(done.body).toMatchObject({ grade: 'C', accepted: false, score: 0.5 })
    const d = await detail(s.id)
    expect(d.supplier).toMatchObject({ status: 'rejected', info: { country: 'Turkey' } })
    // Graded C: no audit.
    expect((await post(`/api/suppliers/${s.id}/assessments`, { kind: 'audit', submissionId: randomUUID() })).status).toBe(400)
  })

  it('audits an accepted supplier on site: photos as evidence, every item answered, graded as the checklist', async () => {
    const s = (await get<SupplierList>('/api/suppliers?q=portal%20steel')).body.suppliers[0]
    const started = await post<StartAssessmentResponse>(`/api/suppliers/${s.id}/assessments`, { kind: 'audit', submissionId: randomUUID() })
    expect(started.status).toBe(201)
    let a = started.body.assessment
    expect(started.body.portalToken).toBeNull()
    expect(a).toMatchObject({ form: 'F-QHSE-13-03', total: 50, assessedOn: today, header: { auditor: 'supwriter', contactName: 'Mona' } })
    expect((await detail(s.id)).supplier.status).toBe('audit')
    const photo = await upload(`/api/suppliers/assessments/${a.id}/files`, png, 'organogram.png', '1.1')
    expect(photo.status).toBe(201)
    expect(photo.body).toMatchObject({ via: 'app', uploadedByName: 'supwriter', contentType: 'image/png' })
    expect((await upload(`/api/suppliers/assessments/${a.id}/files`, png, 'x.png', 'p1.1')).status).toBe(400)
    const file = await app.api('GET', `/api/suppliers/files/${photo.body.id}/content`, { token: reader.token })
    expect(file.headers.get('content-type')).toBe('image/png')
    expect((await app.api('GET', `/api/suppliers/files/${photo.body.id}/content`, { token: outsider.token })).status).toBe(403)
    // 39 of 50 Yes or N/A: 78 % → B.
    const partial: AuditAnswers = Object.fromEntries(AUDIT_QUESTIONS.slice(0, 49).map((q, i) => [q.id, { answer: i < 30 ? 'yes' : i < 39 ? 'na' : 'no', remarks: '' }]))
    a = (await put<Assessment>(`/api/suppliers/assessments/${a.id}`, { version: a.version, answers: partial, header: { ...a.header, scope: 'Coils', reviewedBy: 'QA TL' }, remarks: 'OK', assessedOn: today })).body
    expect(a.answered).toBe(49)
    expect((await post(`/api/suppliers/assessments/${a.id}/complete`, { version: a.version })).status).toBe(400)
    a = (await put<Assessment>(`/api/suppliers/assessments/${a.id}`, { version: a.version, answers: { ...partial, '5.10': { answer: 'no', remarks: 'Below minimum wage' } }, header: a.header, remarks: 'OK', assessedOn: today })).body
    const done = await post<Assessment>(`/api/suppliers/assessments/${a.id}/complete`, { version: a.version })
    expect(done.body).toMatchObject({ status: 'completed', score: 0.78, grade: 'B', accepted: true })
    expect((await app.api('DELETE', `/api/suppliers/files/${photo.body.id}`, { token: writer.token })).status).toBe(400)
    const d = await detail(s.id)
    expect(d.supplier).toMatchObject({ status: 'approved', audit: { grade: 'B' } })
    expect(d.assessments.find((x) => x.kind === 'audit')!.files).toHaveLength(1)
  })

  it('rates suppliers periodically, by hand and from the workbook', async () => {
    const s = (await get<SupplierList>('/api/suppliers?q=portal%20steel')).body.suppliers[0]
    const rating = await post<SupplierRating>(`/api/suppliers/${s.id}/ratings`, { period: '2025', ratedOn: '2025-12-31', quality: 90, price: 70, delivery: 80, terms: null, ratedBy: 'Yasser', notes: '', submissionId: randomUUID() })
    expect(rating.status).toBe(201)
    expect(rating.body).toMatchObject({ score: 80, grade: 'A' })
    expect((await post(`/api/suppliers/${s.id}/ratings`, { period: '2025', ratedOn: '2025-12-31', quality: 10, submissionId: randomUUID() })).status).toBe(409)
    expect((await post(`/api/suppliers/${s.id}/ratings`, { period: '2024', ratedOn: '2024-12-31', submissionId: randomUUID() })).status).toBe(400)
    const fixed = await put<SupplierRating>(`/api/suppliers/ratings/${rating.body.id}`, { ...rating.body, price: 30, version: rating.body.version })
    expect(fixed.body).toMatchObject({ score: 66.67, grade: 'B' })
    // The workbook: rows by name, a new supplier added, a period already rated corrected, nothing twice.
    const rows = [
      { supplier: 'PORTAL STEEL', period: '2026', ratedOn: '2026-10-31', quality: 50, price: 50, delivery: 50, terms: 50, ratedBy: 'Yasser', notes: '' },
      { supplier: 'New Paint Co', period: '2026', ratedOn: '2026-10-31', quality: 85, price: null, delivery: 95, terms: null, ratedBy: 'Yasser', notes: '' },
    ]
    expect((await post('/api/suppliers/ratings/import', { rows }, writer)).status).toBe(403)
    expect((await post<RatingImportResult>('/api/suppliers/ratings/import', { rows }, admin)).body).toEqual({ created: 2, updated: 0, newSuppliers: 1 })
    expect((await post<RatingImportResult>('/api/suppliers/ratings/import', { rows }, admin)).body).toEqual({ created: 0, updated: 0, newSuppliers: 0 })
    expect((await post<RatingImportResult>('/api/suppliers/ratings/import', { rows: [{ ...rows[0], quality: 90 }] }, admin)).body).toEqual({ created: 0, updated: 1, newSuppliers: 0 })
    const d = await detail(s.id)
    expect(d.ratings.map((r) => r.period)).toEqual(['2026', '2025'])
    expect(d.supplier.rating).toMatchObject({ period: '2026', score: 60, grade: 'B' })
    const list = (await get<SupplierList>('/api/suppliers?status=approved')).body
    expect(list.suppliers.map((x) => x.name)).toEqual(['Portal Steel'])
    expect(list.counts).toMatchObject({ approved: 1, rejected: 1, 'not-assessed': 1, 'pre-assessment': 1 })
    expect((await get<SupplierList>('/api/suppliers?grade=B')).body.suppliers.map((x) => x.name)).toEqual(['Portal Steel'])
  })

  it('the assistant reads the suppliers, their evaluations, each answer and the ratings', async () => {
    const [sup] = await ai(`SELECT supplier, status, approved, pre_grade, audit_grade, audit_score, rating_grade, assessments, ratings, contact_name FROM supplier_evaluations WHERE supplier = 'Portal Steel'`)
    expect(sup).toMatchObject({ status: 'approved', approved: true, pre_grade: 'A', audit_grade: 'B', audit_score: 0.78, rating_grade: 'B', assessments: 2, ratings: 2, contact_name: 'Mona' })
    const answers = await ai(`SELECT kind, question_id, section_name, question, response, evaluation, evidence_files FROM supplier_assessment_answers
      WHERE supplier = 'Portal Steel' AND (question_id IN ('p1.1', '5.10')) ORDER BY kind`)
    expect(answers).toEqual([
      { kind: 'audit', question_id: '5.10', section_name: AUDIT_SECTIONS[4].en, question: AUDIT_QUESTIONS[49].en, response: 'no', evaluation: null, evidence_files: 0 },
      { kind: 'pre', question_id: 'p1.1', section_name: PRE_SECTIONS[0].en, question: PRE_QUESTIONS[0].en, response: 'yes', evaluation: 'accepted', evidence_files: 1 },
    ])
    expect((await ai(`SELECT count(*)::int AS n FROM supplier_assessments WHERE grade = 'C'`))[0].n).toBe(1)
    expect((await ai(`SELECT count(*)::int AS n FROM supplier_ratings`))[0].n).toBe(3)
  })

  it('keeps the questions’ wording for the assistant as the forms have it', async () => {
    const { rows } = await app.db.query<{ kind: string; question_id: string; section: number; question: string; question_ar: string }>(
      `SELECT kind, question_id, section, question, question_ar FROM supplier_questions WHERE questionnaire_version = 1 ORDER BY kind DESC, position`)
    expect(rows).toEqual([
      ...PRE_QUESTIONS.map((q) => ({ kind: 'pre', question_id: q.id, section: q.section, question: q.en, question_ar: q.ar })),
      ...AUDIT_QUESTIONS.map((q) => ({ kind: 'audit', question_id: q.id, section: q.section, question: q.en, question_ar: q.ar })),
    ])
  })
})

describe('§28 the questions, editable — and the periodic rating on its own', () => {
  const draft = {
    kind: 'audit', source: 'excel',
    sections: [{ en: 'Housekeeping', ar: 'النظافة', weight: 1 }, { en: 'Safety', ar: 'السلامة', weight: 1 }],
    questions: [{ section: 1, en: 'Is the store clean?', ar: 'هل المخزن نظيف؟', weight: 3 }, { section: 2, en: 'Are exits marked?', ar: '', weight: 1 }],
  }

  it('saves a new version for setup only; new evaluations ask it, those started keep theirs', async () => {
    const supplier = await newSupplier('Versioned Steel')
    // A pre-assessment, then an audit started on the built-in checklist.
    const pre = (await post<StartAssessmentResponse>(`/api/suppliers/${supplier.id}/assessments`, { kind: 'pre', submissionId: randomUUID() })).body.assessment
    expect(pre.questionnaireId).toBeNull()
    await app.db.query("UPDATE supplier_assessments SET status = 'completed', accepted = true, grade = 'A', score = 1, completed_at = now() WHERE id = $1", [pre.id])
    const oldAudit = (await post<StartAssessmentResponse>(`/api/suppliers/${supplier.id}/assessments`, { kind: 'audit', submissionId: randomUUID() })).body.assessment
    expect(oldAudit.total).toBe(50)

    expect((await post('/api/suppliers/questionnaires', draft, writer)).status).toBe(403)
    expect((await post('/api/suppliers/questionnaires', { ...draft, questions: [] }, admin)).status).toBe(400)
    expect((await post('/api/suppliers/questionnaires', { ...draft, questions: [{ section: 3, en: 'x', ar: '', weight: 1 }] }, admin)).status).toBe(400)
    const saved = await post<{ id: string; version: number; questions: { id: string }[] }>('/api/suppliers/questionnaires', draft, admin)
    expect(saved.status, JSON.stringify(saved.body)).toBe(201)
    expect(saved.body.version).toBe(2)
    expect(saved.body.questions.map((q) => q.id)).toEqual(['v2.1.1', 'v2.2.1'])

    const current = (await get<{ audit: { id: string; version: number }; pre: { id: string | null }; versions: unknown[] }>('/api/suppliers/questionnaires/current')).body
    expect(current.audit).toMatchObject({ id: saved.body.id, version: 2 })
    expect(current.pre.id).toBeNull()
    expect((await get(`/api/suppliers/questionnaires/${saved.body.id}`)).status).toBe(200)

    // The audit already started keeps its 50 items.
    const kept = await put<Assessment>(`/api/suppliers/assessments/${oldAudit.id}`, { version: oldAudit.version, answers: { '1.1': { answer: 'yes', remarks: '' }, 'v2.1.1': { answer: 'yes', remarks: '' } }, header: oldAudit.header, remarks: '', assessedOn: today })
    expect(kept.status, JSON.stringify(kept.body)).toBe(200)
    expect(Object.keys(kept.body.answers)).toEqual(['1.1'])
    expect(kept.body.total).toBe(50)
    await app.api('DELETE', `/api/suppliers/assessments/${oldAudit.id}`, { token: admin.token })

    // A new audit asks version 2, weighed: the clean store (3) passes, the exits (1) fail → 75 %.
    const audit = (await post<StartAssessmentResponse>(`/api/suppliers/${supplier.id}/assessments`, { kind: 'audit', submissionId: randomUUID() })).body.assessment
    expect(audit.questionnaireId).toBe(saved.body.id)
    expect(audit.total).toBe(2)
    const answered = await put<Assessment>(`/api/suppliers/assessments/${audit.id}`, { version: audit.version, answers: { 'v2.1.1': { answer: 'yes', remarks: '' }, 'v2.2.1': { answer: 'no', remarks: '' } }, header: audit.header, remarks: '', assessedOn: today })
    expect(answered.status, JSON.stringify(answered.body)).toBe(200)
    const done = await post<Assessment>(`/api/suppliers/assessments/${audit.id}/complete`, { version: answered.body.version })
    expect(done.status, JSON.stringify(done.body)).toBe(200)
    expect(done.body).toMatchObject({ score: 0.75, grade: 'B', accepted: true })

    // The assistant reads the answers with their wording and weight.
    const rows = await ai(`SELECT question_id, question, weight, questionnaire_version FROM ai.supplier_assessment_answers WHERE assessment_id = '${audit.id}' ORDER BY question_id`)
    expect(rows).toEqual([
      { question_id: 'v2.1.1', question: 'Is the store clean?', weight: 3, questionnaire_version: 2 },
      { question_id: 'v2.2.1', question: 'Are exits marked?', weight: 1, questionnaire_version: 2 },
    ])
  })

  it('lists every supplier’s periodic ratings on their own, by period and grade', async () => {
    const supplier = await newSupplier('Rated Wire Co')
    expect((await post<SupplierRating>(`/api/suppliers/${supplier.id}/ratings`, { period: '2031-H1', ratedOn: today, quality: 90, price: 80, delivery: 70, terms: 60, ratedBy: 'PM', notes: '', submissionId: randomUUID() })).status).toBe(201)
    const all = await get<{ ratings: (SupplierRating & { supplierName: string })[]; total: number; periods: string[] }>('/api/suppliers/ratings?period=2031-H1')
    expect(all.status).toBe(200)
    expect(all.body.ratings.map((r) => [r.supplierName, r.period, r.score, r.grade])).toEqual([['Rated Wire Co', '2031-H1', 75, 'B']])
    expect(all.body.periods).toContain('2031-H1')
    expect((await get<{ total: number }>('/api/suppliers/ratings?period=2031-H1&grade=A')).body.total).toBe(0)
    expect((await get<{ total: number }>('/api/suppliers/ratings?q=Rated%20Wire')).body.total).toBe(1)
    expect((await get('/api/suppliers/ratings', outsider)).status).toBe(403)
  })
})

// ============================================================================
// §28 — The supplier portal: a supplier answers its pre-assessment through
// the link quality sent it, without an account. The link is the key: its
// token is checked against the hash kept on the pre-assessment (never the
// token itself), only while the link is open (not past its day, not replaced,
// not sent yet), and it reaches that one pre-assessment and nothing else —
// its answers, its supplier's details and its own evidence files.
//
// The supplier writes its responses and details (never quality's evaluation
// or remarks), attaches its evidence, and sends: it cannot send until every
// question is answered with the details and evidence its answer asks for
// (shared/suppliers preMissing). Sending takes its details into the
// supplier's record and tells the person who sent the link.
// ============================================================================

import { Router, type NextFunction, type Request, type Response } from 'express'
import multer from 'multer'
import { z } from 'zod'
import {
  cleanPreAnswers, cleanSupplierInfo, preMissing, type PreQuestionnaire,
  type PortalView, type PreAnswers, type SupplierFile, type SupplierInfo,
} from '@qc/shared/suppliers'
import type { AppContext } from '../context'
import { withTransaction, type Queryable } from '../db/pool'
import { auditChanges, auditCreate, auditDelete } from '../audit/service'
import { badRequest, HttpError, notFound } from '../lib/errors'
import { parse } from '../lib/validate'
import { RateLimiter } from '../lib/rateLimit'
import { createNotifications } from '../automations/notify'
import { FILE_META, PORTAL_TOKEN, portalTokenHash, preQuestionnaireOf, readFiles, scoresOf, sendEvidence, storeEvidence, takeSupplierInfo } from './suppliers.routes'

interface PortalRow {
  id: string
  supplierId: string
  supplierName: string
  form: string
  status: 'open' | 'submitted' | 'completed'
  expiresAt: string
  expired: boolean
  info: SupplierInfo
  answers: PreAnswers
  submittedAt: string | null
  createdById: string
  createdByName: string
  questionnaireId: string | null
}

const gone = () => new HttpError(410, 'not_found', 'This link has expired or was replaced. Ask the quality team for a new one.')
const closed = () => new HttpError(409, 'conflict', 'These answers were already sent. Ask the quality team if something needs to change.')

/** Who writes through the portal, as the audit log names it: the supplier, under the person who sent it the link. */
const portalUser = (row: PortalRow) => ({ id: row.createdById, name: `${row.supplierName} (supplier portal)` })

export function supplierPortalRoutes(ctx: AppContext, limiter = new RateLimiter(600, 10 * 60_000)): Router {
  const r = Router()
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: ctx.config.MAX_DOCUMENT_BYTES, files: 1, fields: 5 } })

  // A link is guessed at no faster than a person works through a questionnaire.
  r.use((req: Request, res: Response, next: NextFunction) => {
    const wait = limiter.hit(`portal:${req.ip ?? ''}`)
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait))
      return next(new HttpError(429, 'rate_limited', `Too many requests. Try again in ${wait} seconds.`))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    next()
  })

  /** The pre-assessment a token opens, or none: a malformed, unknown, replaced or deleted link is "not found". */
  async function find(q: Queryable, token: string, lock = false): Promise<PortalRow> {
    if (!PORTAL_TOKEN.test(token)) throw notFound('That link')
    const row = (await q.query<PortalRow>(`SELECT a.id, a.supplier_id AS "supplierId", s.name AS "supplierName", a.form, a.status, a.portal_expires_at AS "expiresAt",
      a.portal_expires_at <= now() AS expired, a.supplier_info AS info, a.answers, a.submitted_at AS "submittedAt", a.created_by_id AS "createdById", a.created_by_name AS "createdByName",
      a.questionnaire_id AS "questionnaireId"
      FROM supplier_assessments a JOIN suppliers s ON s.id = a.supplier_id
      WHERE a.portal_token_hash = $1 AND a.kind = 'pre' AND a.deleted_at IS NULL AND s.deleted_at IS NULL ${lock ? 'FOR UPDATE OF a' : ''}`, [portalTokenHash(token)])).rows[0]
    if (!row) throw notFound('That link')
    if (row.expired) throw gone()
    return row
  }
  /** One the supplier may still write to. */
  async function findOpen(q: Queryable, token: string): Promise<PortalRow> {
    const row = await find(q, token, true)
    if (row.status !== 'open') throw closed()
    return row
  }
  const view = (row: PortalRow, files: SupplierFile[], questionnaire: PreQuestionnaire): PortalView => ({
    questionnaire,
    supplierName: row.supplierName,
    form: row.form,
    status: row.status,
    expiresAt: new Date(row.expiresAt).toISOString(),
    info: row.info,
    // Quality's evaluation and remarks are its own: the supplier sees its answers alone.
    answers: Object.fromEntries(Object.entries(row.answers).map(([k, a]) => [k, { response: a.response, details: a.details, evaluation: null, remarks: '' }])),
    files,
    submittedAt: row.submittedAt,
  })

  r.get('/:token', async (req, res) => {
    const row = await find(ctx.db, String(req.params.token))
    await ctx.db.query('UPDATE supplier_assessments SET portal_opened_at = now() WHERE id = $1 AND portal_opened_at IS NULL', [row.id])
    res.json(view(row, await readFiles(ctx.db, [row.id]), await preQuestionnaireOf(ctx.db, row.questionnaireId)))
  })

  /** The supplier's draft: its details and its responses, kept as it goes. */
  r.put('/:token', async (req, res) => {
    const body = parse(z.object({ info: z.record(z.string(), z.unknown()).default({}), answers: z.record(z.string(), z.unknown()).default({}) }), req.body)
    const out = await withTransaction(ctx.db, async (tx) => {
      const row = await findOpen(tx, String(req.params.token))
      const qn = await preQuestionnaireOf(tx, row.questionnaireId)
      const given = cleanPreAnswers(body.answers, qn)
      // Its responses and details; quality's evaluation and remarks stay as they are.
      const answers: PreAnswers = {}
      for (const q of qn.questions) {
        const mine = given[q.id], kept = row.answers[q.id]
        const response = mine?.response ?? null, details = mine?.details ?? ''
        if (response || details || kept?.evaluation || kept?.remarks) answers[q.id] = { response, details, evaluation: kept?.evaluation ?? null, remarks: kept?.remarks ?? '' }
      }
      const info = cleanSupplierInfo(body.info)
      const scores = scoresOf(qn, answers)
      await tx.query(`UPDATE supplier_assessments SET answers = $2, supplier_info = $3, supplier_score = $4, answered = $5, total = $6, updated_at = now(), updated_by_name = $7,
        version = version + 1 WHERE id = $1`, [row.id, JSON.stringify(answers), JSON.stringify(info), scores.supplierScore, scores.answered, scores.total, portalUser(row).name])
      return view({ ...row, answers, info }, await readFiles(tx, [row.id]), qn)
    })
    res.json(out)
  })

  r.post('/:token/files', upload.single('file'), async (req, res) => {
    const questionId = parse(z.string().trim().max(20).default(''), (req.body as Record<string, unknown>)?.questionId)
    const row = await find(ctx.db, String(req.params.token))
    if (row.status !== 'open') throw closed()
    const by = portalUser(row)
    const file = await storeEvidence(ctx, req.file, { id: row.id, supplierId: row.supplierId, kind: 'pre', questionnaireId: row.questionnaireId }, questionId, { id: null, name: by.name, via: 'portal' })
    await auditCreate(ctx.db, { userId: by.id, userName: by.name, entity: 'SupplierAssessment', entityId: row.id, item: `Pre-assessment — ${row.supplierName}: ${questionId || 'general'} — ${file.fileName}` })
    res.status(201).json(file)
  })

  /** The supplier takes back a file it sent, before it sends its answers. Quality's own files are not its to remove. */
  r.delete('/:token/files/:fid', async (req, res) => {
    const fid = parse(z.string().uuid(), req.params.fid)
    await withTransaction(ctx.db, async (tx) => {
      const row = await findOpen(tx, String(req.params.token))
      const f = (await tx.query<{ name: string; question: string }>(`SELECT file_name AS name, question_id AS question FROM supplier_files
        WHERE id = $1 AND assessment_id = $2 AND via = 'portal' AND deleted_at IS NULL FOR UPDATE`, [fid, row.id])).rows[0]
      if (!f) throw notFound('That file')
      const by = portalUser(row)
      await tx.query('UPDATE supplier_files SET deleted_at = now(), deleted_by_name = $2 WHERE id = $1', [fid, by.name])
      await auditDelete(tx, { userId: by.id, userName: by.name, entity: 'SupplierAssessment', entityId: row.id, item: `Pre-assessment — ${row.supplierName}: ${f.question || 'general'} — ${f.name}` })
    })
    res.status(204).end()
  })

  r.get('/:token/files/:fid/content', async (req, res) => {
    const fid = parse(z.string().uuid(), req.params.fid)
    const row = await find(ctx.db, String(req.params.token))
    const meta = (await ctx.db.query<{ storageKey: string; byteSize: number; sha256: string; fileName: string; contentType: string }>(`SELECT ${FILE_META}
      FROM supplier_files f WHERE f.id = $1 AND f.assessment_id = $2 AND f.deleted_at IS NULL`, [fid, row.id])).rows[0]
    if (!meta) throw notFound('That file')
    await sendEvidence(ctx, res, meta, req.headers['if-none-match'])
  })

  /** Sends the answers: none missing, no details or evidence owed. The link then reads only. */
  r.post('/:token/submit', async (req, res) => {
    const out = await withTransaction(ctx.db, async (tx) => {
      const row = await findOpen(tx, String(req.params.token))
      const files = await readFiles(tx, [row.id])
      const qn = await preQuestionnaireOf(tx, row.questionnaireId)
      const counts = Object.fromEntries(qn.questions.map((q) => [q.id, files.filter((f) => f.questionId === q.id).length]))
      const missing = preMissing(row.answers, counts, qn)
      if (missing.length) throw badRequest(`${missing.length} answer${missing.length === 1 ? '' : 's'} still need${missing.length === 1 ? 's' : ''} a response, details or evidence.`, { missing })
      const by = portalUser(row)
      await tx.query(`UPDATE supplier_assessments SET status = 'submitted', submitted_at = now(), submitted_by = 'Supplier (portal)', updated_at = now(), updated_by_name = $2,
        version = version + 1 WHERE id = $1`, [row.id, by.name])
      await takeSupplierInfo(tx, row.supplierId, row.info, by)
      await auditChanges(tx, { userId: by.id, userName: by.name, entity: 'SupplierAssessment', entityId: row.id, item: `Pre-assessment — ${row.supplierName}` },
        { status: 'open' }, { status: 'submitted' })
      await createNotifications(tx, [row.createdById], {
        kind: 'supplier',
        severity: 'info',
        title: `${row.supplierName} sent its pre-assessment`,
        body: 'Its answers and evidence are ready for your evaluation.',
        link: `/qa/suppliers?supplier=${row.supplierId}`,
      })
      const after = (await tx.query<{ at: string }>('SELECT submitted_at AS at FROM supplier_assessments WHERE id = $1', [row.id])).rows[0]
      return view({ ...row, status: 'submitted', submittedAt: after.at }, files, qn)
    })
    res.json(out)
  })

  return r
}


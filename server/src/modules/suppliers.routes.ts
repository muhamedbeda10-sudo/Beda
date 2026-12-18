// ============================================================================
// §28 — Supplier evaluation: the suppliers, their pre-assessment (sent to the
// supplier as a link, then evaluated by quality), the audit checklist filled
// on site with its photos, the periodic ratings and their workbook.
//
// The server works out every score and grade at the save (shared/suppliers),
// so the screens, the portal and the assistant read the same; the database
// keeps where each supplier stands (migration 0093, suppliers_refresh). A
// pre-assessment's link is shown once, when it is made: only its hash is kept,
// and making a new one ends the old (supplierPortal.routes.ts reads it).
// ============================================================================

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Router, type Response } from 'express'
import multer from 'multer'
import { z } from 'zod'
import {
  AUDIT_FORM, EMPTY_AUDIT_HEADER, EMPTY_PRE_HEADER, EVIDENCE_TYPES, MAX_ASSESSMENT_FILES, PORTAL_DEFAULT_DAYS, PORTAL_MAX_DAYS, PRE_ASSESSMENT_FORM,
  BUILTIN_AUDIT, BUILTIN_PRE, RATING_IMPORT_CHUNK, SUPPLIER_PERMISSIONS, SUPPLIER_STATUSES, SUPPLIER_STATUS_LABELS, PRE_RESPONSES,
  QUESTIONNAIRE_MAX_QUESTIONS, QUESTIONNAIRE_MAX_SECTIONS, QUESTION_TEXT_MAX, QUESTION_WEIGHT_MAX, questionnaireFromDraft, questionnaireProblems,
  type AuditQuestionnaire, type CurrentQuestionnaires, type PreQuestionnaire, type Questionnaire, type QuestionnaireDraft,
  auditScore, cleanAuditAnswers, cleanPreAnswers, cleanSupplierInfo, preAssessmentScore, preMissing, preUnevaluated, ratingScore,
  type Assessment, type AssessmentKind, type AuditAnswers, type EvidenceType, type PreAnswers, type RatingImportResult, type StartAssessmentResponse,
  type Supplier, type SupplierCounts, type SupplierDetail, type SupplierFile, type SupplierHistoryEntry, type SupplierInfo, type SupplierList, type SupplierRating,
  type SupplierRatingList, type SupplierRatingRow, type SupplierStatus,
} from '@qc/shared/suppliers'
import { calendarDay } from '@qc/shared/rules'
import type { AppContext } from '../context'
import { requirePermission, requireUser } from '../auth/middleware'
import { auditChanges, auditCreate, auditDelete } from '../audit/service'
import { PG, pgCode, withTransaction, type Queryable } from '../db/pool'
import { badRequest, ConflictError, duplicate, HttpError, notFound } from '../lib/errors'
import { parse } from '../lib/validate'
import { columnFilterClauses, columnOrderBy, columnQuerySchema, columnValues, columnValuesSchema, dayColumn, labelText, numberColumn, type SqlColumns } from '../lib/columnFilters'
import { buildSupplierFileStorageKey, sniffImageMime } from '../images/storage'
import { isPdf } from './workInstructions.routes'
import { qualityDay } from './qualityRecords.schemas'

const day = (column: string) => `to_char(${column}, 'YYYY-MM-DD')`
const uuid = z.string().uuid()
const text = (max: number) => z.string().trim().max(max).default('')
const contains = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const optionalDay = z.union([qualityDay, z.literal('').transform(() => null), z.null()]).default(null)

// ---- Reading -------------------------------------------------------------------------------------

const SUMMARY = (a: string) => `CASE WHEN ${a}.id IS NULL THEN NULL ELSE json_build_object('id', ${a}.id, 'status', ${a}.status, 'score', ${a}.score::float8,
  'grade', ${a}.grade, 'accepted', ${a}.accepted, 'completedAt', ${a}.completed_at, 'portalExpiresAt', ${a}.portal_expires_at) END`
const SUPPLIER_COLUMNS = `s.id, s.name, s.supplies, s.info, s.notes, s.status, ${SUMMARY('p')} AS pre, ${SUMMARY('au')} AS audit,
  CASE WHEN r.id IS NULL THEN NULL ELSE json_build_object('id', r.id, 'period', r.period, 'ratedOn', ${day('r.rated_on')}, 'score', r.score::float8, 'grade', r.grade) END AS rating,
  s.version, s.created_at AS "createdAt", s.created_by_name AS "createdByName", s.updated_at AS "updatedAt", s.updated_by_name AS "updatedByName"`
const SUPPLIER_FROM = `suppliers s LEFT JOIN supplier_assessments p ON p.id = s.pre_assessment_id LEFT JOIN supplier_assessments au ON au.id = s.audit_id
  LEFT JOIN supplier_ratings r ON r.id = s.rating_id`

const ASSESSMENT_COLUMNS = `a.id, a.supplier_id AS "supplierId", s.name AS "supplierName", a.kind, a.form, a.status, a.answers, a.header, a.supplier_info AS "supplierInfo",
  a.remarks, ${day('a.assessed_on')} AS "assessedOn", a.supplier_score::float8 AS "supplierScore", a.score::float8 AS score, a.grade, a.accepted, a.answered, a.total,
  a.portal_expires_at AS "portalExpiresAt", a.portal_opened_at AS "portalOpenedAt", a.submitted_at AS "submittedAt", a.submitted_by AS "submittedBy",
  a.completed_at AS "completedAt", a.completed_by_name AS "completedByName", a.questionnaire_id AS "questionnaireId", a.version, a.created_at AS "createdAt", a.created_by_name AS "createdByName",
  a.updated_at AS "updatedAt", a.updated_by_name AS "updatedByName"`
const ASSESSMENT_FROM = `supplier_assessments a JOIN suppliers s ON s.id = a.supplier_id`

export const FILE_COLUMNS = `f.id, f.assessment_id AS "assessmentId", f.question_id AS "questionId", f.file_name AS "fileName", f.content_type AS "contentType",
  f.byte_size AS "byteSize", f.via, f.uploaded_by_name AS "uploadedByName", f.uploaded_at AS "uploadedAt"`

const RATING_COLUMNS = `r.id, r.supplier_id AS "supplierId", r.period, ${day('r.rated_on')} AS "ratedOn", r.quality::float8 AS quality, r.price::float8 AS price,
  r.delivery::float8 AS delivery, r.terms::float8 AS terms, r.score::float8 AS score, r.grade, r.rated_by AS "ratedBy", r.notes, r.source, r.version,
  r.created_at AS "createdAt", r.created_by_name AS "createdByName"`

type AssessmentRow = Omit<Assessment, 'files'>

export async function readFiles(q: Queryable, assessmentIds: string[]): Promise<SupplierFile[]> {
  if (!assessmentIds.length) return []
  return (await q.query<SupplierFile>(`SELECT ${FILE_COLUMNS} FROM supplier_files f WHERE f.assessment_id = ANY($1::uuid[]) AND f.deleted_at IS NULL
    ORDER BY f.uploaded_at, f.id`, [assessmentIds])).rows
}

export async function readAssessment(q: Queryable, id: string): Promise<Assessment | undefined> {
  const row = (await q.query<AssessmentRow>(`SELECT ${ASSESSMENT_COLUMNS} FROM ${ASSESSMENT_FROM} WHERE a.id = $1 AND a.deleted_at IS NULL AND s.deleted_at IS NULL`, [id])).rows[0]
  return row && { ...row, files: await readFiles(q, [row.id]) }
}

async function readSupplier(q: Queryable, id: string): Promise<Supplier | undefined> {
  return (await q.query<Supplier>(`SELECT ${SUPPLIER_COLUMNS} FROM ${SUPPLIER_FROM} WHERE s.id = $1 AND s.deleted_at IS NULL`, [id])).rows[0]
}
async function readRating(q: Queryable, id: string): Promise<SupplierRating | undefined> {
  return (await q.query<SupplierRating>(`SELECT ${RATING_COLUMNS} FROM supplier_ratings r JOIN suppliers s ON s.id = r.supplier_id
    WHERE r.id = $1 AND r.deleted_at IS NULL AND s.deleted_at IS NULL`, [id])).rows[0]
}

// ---- What is written --------------------------------------------------------------------------------

const infoSchema = z.record(z.string(), z.unknown()).default({}).transform(cleanSupplierInfo)
const supplierSchema = z.object({
  name: z.string().trim().min(1, 'Give the supplier’s name.').max(200),
  supplies: text(300),
  info: infoSchema,
  notes: text(4000),
})
type SupplierData = z.infer<typeof supplierSchema>

const listSchema = z.object({
  q: z.string().trim().max(200).default(''),
  status: z.enum(SUPPLIER_STATUSES as [SupplierStatus, ...SupplierStatus[]]).optional(),
  grade: z.enum(['A', 'B', 'C']).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(5000).default(50),
}).merge(columnQuerySchema)
const ratingsQuery = z.object({
  q: z.string().trim().max(200).default(''), period: z.string().trim().max(40).default(''), grade: z.enum(['A', 'B', 'C']).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0), limit: z.coerce.number().int().min(1).max(5000).default(50),
}).merge(columnQuerySchema)

/** An evaluation's cell as the list reads it: its grade and score once completed ("A 92.5 %"), else where it stands. */
const evaluationText = (a: string, pending: string) =>
  `CASE WHEN ${a}.id IS NULL THEN '' WHEN ${a}.status = 'completed' THEN concat_ws(' ', ${a}.grade, trim_scale(round(${a}.score * 100, 1))::text || ' %') ELSE ${pending} END`
/** The suppliers list's columns for Excel's filter and sort, as their cells read. */
const SUPPLIER_LIST_COLUMNS: SqlColumns = {
  name: { text: 's.name' },
  contact: { text: `COALESCE(s.info->>'contactName', '')` },
  status: { text: labelText('s.status', SUPPLIER_STATUS_LABELS) },
  pre: { text: evaluationText('p', `CASE WHEN p.status = 'open' THEN 'With the supplier' ELSE 'To evaluate' END`), sort: `CASE WHEN p.status = 'completed' THEN p.score END` },
  audit: { text: evaluationText('au', `'In progress'`), sort: `CASE WHEN au.status = 'completed' THEN au.score END` },
}
const RATINGS_FROM = 'FROM supplier_ratings r JOIN suppliers s ON s.id = r.supplier_id'
/** The periodic ratings' columns for Excel's filter and sort, as their cells read. */
const RATING_LIST_COLUMNS: SqlColumns = {
  supplier: { text: 's.name' },
  period: { text: 'btrim(r.period)' },
  ratedOn: dayColumn('r.rated_on'),
  quality: numberColumn('trim_scale(r.quality)'),
  price: numberColumn('trim_scale(r.price)'),
  delivery: numberColumn('trim_scale(r.delivery)'),
  terms: numberColumn('trim_scale(r.terms)'),
  score: numberColumn('trim_scale(r.score)'),
  grade: { text: 'r.grade' },
  ratedBy: { text: 'r.rated_by' },
}

const auditHeaderSchema = z.object({
  scope: text(300), auditor: text(200), auditorTitle: text(200), contactName: text(200), contactMobile: text(60), address: text(300), reviewedBy: text(200), approvedBy: text(200),
}).partial()
const preHeaderSchema = z.object({ evaluatorName: text(200), evaluatorTitle: text(200), secondEvaluatorName: text(200), secondEvaluatorTitle: text(200) }).partial()

const saveAssessmentSchema = z.object({
  version: z.number().int().min(0),
  answers: z.record(z.string(), z.unknown()).default({}),
  header: z.record(z.string(), z.unknown()).default({}),
  remarks: text(4000),
  assessedOn: optionalDay,
  supplierInfo: z.record(z.string(), z.unknown()).optional(),
})

const ratingSchema = z.object({
  period: z.string().trim().min(1, 'Give the period rated.').max(40),
  ratedOn: qualityDay,
  quality: z.number().finite().min(0).max(100).nullable().default(null),
  price: z.number().finite().min(0).max(100).nullable().default(null),
  delivery: z.number().finite().min(0).max(100).nullable().default(null),
  terms: z.number().finite().min(0).max(100).nullable().default(null),
  ratedBy: text(200),
  notes: text(4000),
})
type RatingData = z.infer<typeof ratingSchema>

/** The header a form keeps: the audit's or the pre-assessment's fields, nothing else. */
function cleanHeader(kind: AssessmentKind, raw: Record<string, unknown>) {
  if (kind === 'audit') return { ...EMPTY_AUDIT_HEADER, ...parse(auditHeaderSchema, raw) }
  return { ...EMPTY_PRE_HEADER, ...parse(preHeaderSchema, raw) }
}

/** Drops what did not change from two audit shapes. */
function onlyChanged(before: Record<string, unknown>, after: Record<string, unknown>) {
  for (const key of Object.keys(after)) if (isDeepStrictEqual(before[key], after[key])) { delete before[key]; delete after[key] }
}

const supplierAudit = (d: SupplierData) => ({ name: d.name, supplies: d.supplies, notes: d.notes, ...Object.fromEntries(Object.entries(d.info)) })
const nameTaken = (name: string) => duplicate(`${name} is already a supplier.`)
const KIND_NAMES: Record<AssessmentKind, string> = { pre: 'Pre-assessment', audit: 'Audit' }

/** A link's token: 32 random bytes, base64url (43 characters). */
export const PORTAL_TOKEN = /^[A-Za-z0-9_-]{43}$/
export const newPortalToken = () => randomBytes(32).toString('base64url')
export const portalTokenHash = (token: string) => sha256(`supplier-portal:${token}`)

/** The evidence a file is: a PDF or a photo, by its bytes, never by what it claims. */
export function evidenceType(bytes: Buffer): EvidenceType | null {
  if (isPdf(bytes)) return 'application/pdf'
  const image = sniffImageMime(bytes)
  return image && (EVIDENCE_TYPES as readonly string[]).includes(image) ? (image as EvidenceType) : null
}

// ---- The questionnaires ---------------------------------------------------------------------------

/** A saved version never changes: read once, kept. */
const questionnaireCache = new Map<string, Questionnaire>()

/** The questions an evaluation asks: its saved version, or the built-in form (null). */
export async function questionnaireOf(q: Queryable, kind: AssessmentKind, id: string | null): Promise<Questionnaire> {
  if (!id) return kind === 'pre' ? BUILTIN_PRE : BUILTIN_AUDIT
  const kept = questionnaireCache.get(id)
  if (kept) return kept
  const row = (await q.query<{ id: string; kind: AssessmentKind; version: number; sections: Questionnaire['sections']; questions: Questionnaire['questions'] }>(
    'SELECT id, kind, version, sections, questions FROM supplier_questionnaires WHERE id = $1', [id])).rows[0]
  if (!row || row.kind !== kind) throw new Error(`Questionnaire ${id} (${kind}) is missing.`)
  const qn = { kind: row.kind, id: row.id, version: row.version, sections: row.sections, questions: row.questions } as Questionnaire
  questionnaireCache.set(id, qn)
  return qn
}
export const preQuestionnaireOf = async (q: Queryable, id: string | null) => (await questionnaireOf(q, 'pre', id)) as PreQuestionnaire
export const auditQuestionnaireOf = async (q: Queryable, id: string | null) => (await questionnaireOf(q, 'audit', id)) as AuditQuestionnaire

/** What a new evaluation of a kind asks: the latest version saved, or the built-in form. */
export async function currentQuestionnaire(q: Queryable, kind: AssessmentKind): Promise<Questionnaire> {
  const id = (await q.query<{ id: string }>('SELECT id FROM supplier_questionnaires WHERE kind = $1 ORDER BY version DESC LIMIT 1', [kind])).rows[0]?.id ?? null
  return questionnaireOf(q, kind, id)
}

/** The questions an evaluation asks: a file names one of them, or none. */
export function assertQuestion(qn: Questionnaire, questionId: string) {
  if (!questionId) return
  if (!(qn.questions as { id: string }[]).some((x) => x.id === questionId)) throw badRequest('That question is not on the form.')
}

const requirement = z.object({ en: z.string().trim().max(QUESTION_TEXT_MAX), ar: z.string().trim().max(QUESTION_TEXT_MAX) })
const questionnaireSchema = z.object({
  kind: z.enum(['pre', 'audit']),
  source: z.enum(['edited', 'excel']).default('edited'),
  sections: z.array(z.object({ en: z.string().trim().max(QUESTION_TEXT_MAX), ar: z.string().trim().max(QUESTION_TEXT_MAX).default(''), weight: z.number().gt(0).max(QUESTION_WEIGHT_MAX).default(1) })).min(1).max(QUESTIONNAIRE_MAX_SECTIONS),
  questions: z.array(z.object({
    section: z.number().int().min(1).max(QUESTIONNAIRE_MAX_SECTIONS), en: z.string().trim().max(QUESTION_TEXT_MAX).default(''), ar: z.string().trim().max(QUESTION_TEXT_MAX).default(''),
    weight: z.number().gt(0).max(QUESTION_WEIGHT_MAX).default(1),
    need: z.object({ when: z.enum(PRE_RESPONSES as unknown as ['yes', 'no', 'na']), details: requirement.optional(), file: requirement.optional() }).optional(),
  })).min(1).max(QUESTIONNAIRE_MAX_QUESTIONS),
})

/** Store one evidence file of an evaluation (the app's or the portal's). */
export async function storeEvidence(
  ctx: AppContext,
  file: Express.Multer.File | undefined,
  a: { id: string; supplierId: string; kind: AssessmentKind; questionnaireId: string | null },
  questionId: string,
  by: { id: string | null; name: string; via: 'app' | 'portal' },
): Promise<SupplierFile> {
  if (!file) throw badRequest('Attach the file as the "file" field.')
  assertQuestion(await questionnaireOf(ctx.db, a.kind, a.questionnaireId), questionId)
  const type = evidenceType(file.buffer)
  if (!type) throw badRequest('Only PDF files and photos (JPEG, PNG, WebP) are accepted.')
  const count = (await ctx.db.query<{ n: number }>('SELECT count(*)::int AS n FROM supplier_files WHERE assessment_id = $1 AND deleted_at IS NULL', [a.id])).rows[0].n
  if (count >= MAX_ASSESSMENT_FILES) throw badRequest(`An evaluation carries ${MAX_ASSESSMENT_FILES} files at most.`)
  const id = randomUUID()
  const key = buildSupplierFileStorageKey(id, type)
  const fileName = (file.originalname || (type === 'application/pdf' ? 'evidence.pdf' : 'photo.jpg')).replace(/[\r\n]/g, ' ').slice(0, 255)
  await ctx.images.put(key, file.buffer, type)
  try {
    return (await ctx.db.query<SupplierFile>(`INSERT INTO supplier_files (id, supplier_id, assessment_id, question_id, storage_key, driver, file_name, content_type, byte_size, sha256,
      via, uploaded_by_id, uploaded_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      RETURNING id, assessment_id AS "assessmentId", question_id AS "questionId", file_name AS "fileName", content_type AS "contentType", byte_size AS "byteSize", via,
        uploaded_by_name AS "uploadedByName", uploaded_at AS "uploadedAt"`,
    [id, a.supplierId, a.id, questionId, key, ctx.images.driver, fileName, type, file.buffer.length, sha256(file.buffer), by.via, by.id, by.name])).rows[0]
  } catch (e) {
    await ctx.images.remove(key).catch(() => undefined)
    throw e
  }
}

/** Streams an evidence file, found by its row (already checked to belong to the asker's evaluation). */
export async function sendEvidence(ctx: AppContext, res: Response, meta: { storageKey: string; byteSize: number; sha256: string; fileName: string; contentType: string },
  ifNoneMatch: string | undefined) {
  const etag = `"${meta.sha256}"`
  if (ifNoneMatch === etag) return void res.status(304).end()
  const stored = await ctx.images.get(meta.storageKey)
  if (!stored) throw new HttpError(404, 'not_found', 'The file bytes are missing from storage. The metadata and hash are still on record.')
  res.setHeader('Content-Type', meta.contentType)
  res.setHeader('Content-Disposition', `inline; filename="${meta.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"`)
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('ETag', etag)
  res.setHeader('Content-Length', String(stored.byteSize ?? meta.byteSize))
  stored.stream.on('error', (e) => {
    console.error('[suppliers] stream failed', e)
    if (!res.headersSent) res.status(500).end()
    else res.destroy()
  })
  stored.stream.pipe(res)
}

export const FILE_META = `f.storage_key AS "storageKey", f.byte_size AS "byteSize", f.sha256, f.file_name AS "fileName", f.content_type AS "contentType"`

/** The scores an evaluation's answers give against its questions, as saved at every write. */
export function scoresOf(qn: Questionnaire, answers: PreAnswers | AuditAnswers) {
  if (qn.kind === 'pre') {
    const s = preAssessmentScore(answers as PreAnswers, qn)
    return { supplierScore: s.supplierScore, answered: s.answered, total: s.total, final: { score: s.score, grade: s.grade, accepted: s.accepted } }
  }
  const s = auditScore(answers as AuditAnswers, qn)
  return { supplierScore: null, answered: s.answered, total: s.total, final: { score: s.score, grade: s.grade, accepted: s.accepted } }
}

/**
 * What the supplier gave on the portal joins its record when it sends its answers: each field it filled replaces
 * the record's, in the audit log under the person who sent it the link.
 */
export async function takeSupplierInfo(tx: Queryable, supplierId: string, info: SupplierInfo, by: { id: string; name: string }) {
  const s = (await tx.query<{ info: SupplierInfo; name: string }>('SELECT info, name FROM suppliers WHERE id = $1 FOR UPDATE', [supplierId])).rows[0]
  if (!s) return
  const next = cleanSupplierInfo({ ...s.info, ...cleanSupplierInfo(info) })
  const before: Record<string, unknown> = { ...s.info }, after: Record<string, unknown> = { ...next }
  onlyChanged(before, after)
  if (!Object.keys(after).length) return
  await tx.query(`UPDATE suppliers SET info = $2, updated_at = now(), updated_by_id = $3, updated_by_name = $4, version = version + 1 WHERE id = $1`,
    [supplierId, JSON.stringify(next), by.id, by.name])
  await auditChanges(tx, { userId: by.id, userName: by.name, entity: 'Supplier', entityId: supplierId, item: s.name }, before, after)
}

export function suppliersRoutes(ctx: AppContext): Router {
  const r = Router()
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: ctx.config.MAX_DOCUMENT_BYTES, files: 1, fields: 5 } })
  const today = () => calendarDay(new Date(), ctx.config.FACTORY_TIMEZONE)
  r.use(requirePermission(SUPPLIER_PERMISSIONS.view))

  /** An evaluation locked for a write, with its supplier's name. */
  async function lockAssessment(tx: Queryable, id: string) {
    await tx.query('SELECT 1 FROM supplier_assessments WHERE id = $1 FOR UPDATE', [id])
    const a = await readAssessment(tx, id)
    if (!a) throw notFound('Evaluation')
    return a
  }
  const assessmentItem = (a: { kind: AssessmentKind; supplierName: string }) => `${KIND_NAMES[a.kind]} — ${a.supplierName}`

  // ---- Suppliers -------------------------------------------------------------------------------------

  /** The suppliers' filters but the status (which the cards count by). */
  function supplierWhere(q: z.infer<typeof listSchema>, exceptColumn?: string) {
    const params: unknown[] = []
    const p = (v: unknown) => `$${params.push(v)}`
    const clauses = ['s.deleted_at IS NULL']
    if (q.q) clauses.push(`concat_ws(' ', s.name, s.supplies, s.notes, s.info::text) ILIKE ${p(contains(q.q))}`)
    // A grade: the latest evaluation completed with it, the audit's when there is one.
    if (q.grade) clauses.push(`COALESCE(CASE WHEN au.status = 'completed' THEN au.grade END, CASE WHEN p.status = 'completed' THEN p.grade END) = ${p(q.grade)}`)
    clauses.push(...columnFilterClauses(SUPPLIER_LIST_COLUMNS, q.cf, p, exceptColumn))
    return { base: clauses.join(' AND '), params, p }
  }

  r.get('/', async (req, res) => {
    const q = parse(listSchema, req.query)
    const { base, params, p } = supplierWhere(q)
    const where = q.status ? `${base} AND s.status = ${p(q.status)}` : base
    const counted = (await ctx.db.query<SupplierCounts>(`SELECT count(*)::int AS total, ${SUPPLIER_STATUSES.map((s) => `count(*) FILTER (WHERE s.status = '${s}')::int AS "${s}"`).join(', ')}
      FROM ${SUPPLIER_FROM} WHERE ${base}`, params.slice(0, q.status ? params.length - 1 : params.length))).rows[0]
    const total = (await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${SUPPLIER_FROM} WHERE ${where}`, params)).rows[0].n
    const limit = p(q.limit), offset = p(q.offset)
    const order = columnOrderBy(SUPPLIER_LIST_COLUMNS, q.sort, 'lower(s.name), s.id')
    const { rows } = await ctx.db.query<Supplier>(`SELECT ${SUPPLIER_COLUMNS} FROM ${SUPPLIER_FROM} WHERE ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, params)
    const body: SupplierList = { suppliers: rows, total, hasMore: q.offset + rows.length < total, counts: counted }
    res.json(body)
  })

  /** One column's values under every other filter, over every supplier, for its Excel menu. */
  r.get('/values', async (req, res) => {
    const q = parse(listSchema.merge(columnValuesSchema), req.query)
    const { base, params, p } = supplierWhere(q, q.column)
    const where = q.status ? `${base} AND s.status = ${p(q.status)}` : base
    res.json(await columnValues(ctx.db, { columns: SUPPLIER_LIST_COLUMNS, column: q.column, from: `FROM ${SUPPLIER_FROM}`, where: [where], params, filters: {}, search: q.search }))
  })

  // ---- The questionnaires: what a new evaluation asks, a version read, a version saved ----------------

  r.get('/questionnaires/current', async (_req, res) => {
    const [pre, audit, versions] = await Promise.all([
      currentQuestionnaire(ctx.db, 'pre'), currentQuestionnaire(ctx.db, 'audit'),
      ctx.db.query<CurrentQuestionnaires['versions'][number]>(`SELECT id, kind, version, jsonb_array_length(questions) AS questions, source, created_at AS "createdAt",
        created_by_name AS "createdByName" FROM supplier_questionnaires ORDER BY kind, version DESC LIMIT 200`),
    ])
    const body: CurrentQuestionnaires = { pre: pre as PreQuestionnaire, audit: audit as AuditQuestionnaire, versions: versions.rows }
    res.json(body)
  })
  r.get('/questionnaires/:qid', async (req, res) => {
    const id = parse(uuid, req.params.qid)
    const row = (await ctx.db.query<{ kind: AssessmentKind }>('SELECT kind FROM supplier_questionnaires WHERE id = $1', [id])).rows[0]
    if (!row) throw notFound('Questionnaire')
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable')
    res.json(await questionnaireOf(ctx.db, row.kind, id))
  })
  /**
   * A new version of the pre-assessment's or the audit's questions (edited on screen, or read from an Excel sheet):
   * new evaluations ask it; those started keep theirs. Its questions also go to supplier_questions, for the assistant.
   */
  r.post('/questionnaires', requirePermission(SUPPLIER_PERMISSIONS.setup), async (req, res) => {
    const user = requireUser(req)
    const body = parse(questionnaireSchema, req.body)
    const draft: QuestionnaireDraft = { kind: body.kind, sections: body.sections, questions: body.questions.map((q) => ({ ...q, need: body.kind === 'pre' ? q.need : undefined })) }
    const problems = questionnaireProblems(draft)
    if (problems.length) throw badRequest(problems[0], { problems })
    const saved = await withTransaction(ctx.db, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`supplier-questionnaire:${body.kind}`])
      const version = Math.max(1, (await tx.query<{ v: number | null }>('SELECT max(version) AS v FROM supplier_questionnaires WHERE kind = $1', [body.kind])).rows[0].v ?? 1) + 1
      const id = randomUUID()
      const qn = questionnaireFromDraft(draft, id, version)
      await tx.query(`INSERT INTO supplier_questionnaires (id, kind, version, sections, questions, source, created_by_id, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, qn.kind, version, JSON.stringify(qn.sections), JSON.stringify(qn.questions), body.source, user.id, user.name])
      const rows = (qn.questions as { id: string; section: number; en: string; ar: string; weight?: number }[])
      await tx.query(`INSERT INTO supplier_questions (kind, question_id, section, section_name, position, question, question_ar, weight, questionnaire_version)
        SELECT $1, x.id, x.section, x.section_name, x.position, x.question, x.question_ar, x.weight, $2
          FROM jsonb_to_recordset($3::jsonb) AS x(id text, section int, section_name text, position int, question text, question_ar text, weight numeric)`,
        [qn.kind, version, JSON.stringify(rows.map((q, i) => ({ id: q.id, section: q.section, section_name: qn.sections.find((x) => x.id === q.section)?.en ?? '', position: i + 1,
          question: q.en || q.ar, question_ar: q.ar || q.en, weight: q.weight ?? 1 })))])
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'SupplierQuestionnaire', entityId: id,
        item: `${KIND_NAMES[qn.kind]} questions — version ${version}, ${rows.length} questions (${body.source === 'excel' ? 'from Excel' : 'edited'})` })
      return qn
    })
    res.status(201).json(saved)
  })

  /**
   * The periodic ratings, every supplier's, on a tab of their own (they stand apart from the pre-assessment and
   * the audit): searched by supplier, filtered by period and grade, newest first, with the periods to pick from.
   */
  function ratingWhere(q: z.infer<typeof ratingsQuery>, exceptColumn?: string) {
    const params: unknown[] = []
    const p = (v: unknown) => `$${params.push(v)}`
    const clauses = ['r.deleted_at IS NULL', 's.deleted_at IS NULL']
    if (q.q) clauses.push(`concat_ws(' ', s.name, s.supplies, r.rated_by, r.notes) ILIKE ${p(contains(q.q))}`)
    if (q.period) clauses.push(`lower(btrim(r.period)) = lower(${p(q.period)})`)
    if (q.grade) clauses.push(`r.grade = ${p(q.grade)}`)
    clauses.push(...columnFilterClauses(RATING_LIST_COLUMNS, q.cf, p, exceptColumn))
    return { where: clauses.join(' AND '), params, p }
  }

  r.get('/ratings', async (req, res) => {
    const q = parse(ratingsQuery, req.query)
    const { where, params, p } = ratingWhere(q)
    const [total, periods] = await Promise.all([
      ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n ${RATINGS_FROM} WHERE ${where}`, params),
      ctx.db.query<{ period: string }>(`SELECT btrim(r.period) AS period FROM supplier_ratings r JOIN suppliers s ON s.id = r.supplier_id
        WHERE r.deleted_at IS NULL AND s.deleted_at IS NULL GROUP BY 1 ORDER BY max(r.rated_on) DESC, 1 DESC LIMIT 200`),
    ])
    const limit = p(q.limit), offset = p(q.offset)
    const { rows } = await ctx.db.query<SupplierRatingRow>(`SELECT ${RATING_COLUMNS}, s.name AS "supplierName", s.supplies ${RATINGS_FROM}
      WHERE ${where} ORDER BY ${columnOrderBy(RATING_LIST_COLUMNS, q.sort, 'r.rated_on DESC, lower(s.name), r.id')} LIMIT ${limit} OFFSET ${offset}`, params)
    const body: SupplierRatingList = { ratings: rows, total: total.rows[0].n, hasMore: q.offset + rows.length < total.rows[0].n, periods: periods.rows.map((x) => x.period) }
    res.json(body)
  })

  /** One column's values under every other filter, over every rating, for its Excel menu. */
  r.get('/ratings/values', async (req, res) => {
    const q = parse(ratingsQuery.merge(columnValuesSchema), req.query)
    const { where, params } = ratingWhere(q, q.column)
    res.json(await columnValues(ctx.db, { columns: RATING_LIST_COLUMNS, column: q.column, from: RATINGS_FROM, where: [where], params, filters: {}, search: q.search }))
  })

  r.get('/:id', async (req, res) => {
    const id = parse(uuid, req.params.id)
    const supplier = await readSupplier(ctx.db, id)
    if (!supplier) throw notFound('Supplier')
    const [assessments, ratings, history] = await Promise.all([
      ctx.db.query<AssessmentRow>(`SELECT ${ASSESSMENT_COLUMNS} FROM ${ASSESSMENT_FROM} WHERE a.supplier_id = $1 AND a.deleted_at IS NULL ORDER BY a.created_at DESC, a.id DESC`, [id]),
      ctx.db.query<SupplierRating>(`SELECT ${RATING_COLUMNS} FROM supplier_ratings r WHERE r.supplier_id = $1 AND r.deleted_at IS NULL ORDER BY r.rated_on DESC, r.created_at DESC`, [id]),
      ctx.db.query<SupplierHistoryEntry>(`SELECT a.at, a.user_name AS "userName", a.action, a.entity, a.field, a.old_value AS "oldValue", a.new_value AS "newValue", a.item
        FROM audit_log a WHERE a.deleted_at IS NULL AND ((a.entity = 'Supplier' AND a.entity_id = $1::text)
          OR (a.entity = 'SupplierAssessment' AND a.entity_id IN (SELECT id::text FROM supplier_assessments WHERE supplier_id = $1::uuid))
          OR (a.entity = 'SupplierRating' AND a.entity_id IN (SELECT id::text FROM supplier_ratings WHERE supplier_id = $1::uuid)))
        ORDER BY a.at DESC, a.id DESC LIMIT 300`, [id]),
    ])
    const files = await readFiles(ctx.db, assessments.rows.map((a) => a.id))
    const body: SupplierDetail = {
      supplier,
      assessments: assessments.rows.map((a) => ({ ...a, files: files.filter((f) => f.assessmentId === a.id) })),
      ratings: ratings.rows,
      history: history.rows,
    }
    res.json(body)
  })

  r.post('/', requirePermission(SUPPLIER_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const body = parse(supplierSchema.extend({ submissionId: uuid }), req.body)
    const hash = sha256(JSON.stringify(body))
    const result = await withTransaction(ctx.db, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [body.submissionId])
      const prior = (await tx.query<{ id: string; hash: string; by: string; deleted: boolean }>(`SELECT id, request_hash AS hash, created_by_id AS by, deleted_at IS NOT NULL AS deleted
        FROM suppliers WHERE submission_id = $1`, [body.submissionId])).rows[0]
      if (prior) {
        if (prior.by !== user.id || prior.hash !== hash) throw new HttpError(409, 'conflict', 'This submission was already saved with different values.')
        if (prior.deleted) throw notFound('Supplier')
        return { supplier: (await readSupplier(tx, prior.id))!, created: false }
      }
      let id: string
      try {
        id = (await tx.query<{ id: string }>(`INSERT INTO suppliers (name, supplies, info, notes, submission_id, request_hash, created_by_id, created_by_name, updated_by_id, updated_by_name)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $7, $8) RETURNING id`, [body.name, body.supplies, JSON.stringify(body.info), body.notes, body.submissionId, hash, user.id, user.name])).rows[0].id
      } catch (e) {
        if (pgCode(e) === PG.UNIQUE_VIOLATION) throw nameTaken(body.name)
        throw e
      }
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'Supplier', entityId: id, item: body.name })
      return { supplier: (await readSupplier(tx, id))!, created: true }
    })
    res.status(result.created ? 201 : 200).json(result.supplier)
  })

  r.put('/:id', requirePermission(SUPPLIER_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.id)
    const body = parse(supplierSchema.extend({ version: z.number().int().min(0) }), req.body)
    const supplier = await withTransaction(ctx.db, async (tx) => {
      await tx.query('SELECT 1 FROM suppliers WHERE id = $1 FOR UPDATE', [id])
      const old = await readSupplier(tx, id)
      if (!old) throw notFound('Supplier')
      if (old.version !== body.version) throw new ConflictError(old)
      const before = supplierAudit(old), after = supplierAudit(body)
      for (const k of Object.keys(before)) if (!(k in after)) after[k as keyof typeof after] = ''
      for (const k of Object.keys(after)) if (!(k in before)) before[k as keyof typeof before] = ''
      onlyChanged(before, after)
      if (!Object.keys(after).length) return old
      try {
        await tx.query(`UPDATE suppliers SET name = $2, supplies = $3, info = $4, notes = $5, updated_at = now(), updated_by_id = $6, updated_by_name = $7, version = version + 1
          WHERE id = $1`, [id, body.name, body.supplies, JSON.stringify(body.info), body.notes, user.id, user.name])
      } catch (e) {
        if (pgCode(e) === PG.UNIQUE_VIOLATION) throw nameTaken(body.name)
        throw e
      }
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'Supplier', entityId: id, item: body.name }, before, after)
      return (await readSupplier(tx, id))!
    })
    res.json(supplier)
  })

  /** A supplier entered by mistake: whoever sets suppliers up. Its evaluations and ratings go with it. */
  r.delete('/:id', requirePermission(SUPPLIER_PERMISSIONS.setup), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.id)
    await withTransaction(ctx.db, async (tx) => {
      const old = (await tx.query<{ name: string }>('SELECT name FROM suppliers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0]
      if (!old) throw notFound('Supplier')
      // Its links stop working with it.
      await tx.query(`UPDATE supplier_assessments SET portal_token_hash = NULL WHERE supplier_id = $1 AND portal_token_hash IS NOT NULL`, [id])
      await tx.query('UPDATE suppliers SET deleted_at = now(), deleted_by_id = $2, version = version + 1 WHERE id = $1', [id, user.id])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'Supplier', entityId: id, item: old.name })
    })
    res.status(204).end()
  })

  // ---- Evaluations ---------------------------------------------------------------------------------------

  /**
   * Starts a pre-assessment — its link made and shown this once — or an audit, which needs the supplier's latest
   * pre-assessment completed and accepted. One of each kind under way at a time.
   */
  r.post('/:id/assessments', requirePermission(SUPPLIER_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const supplierId = parse(uuid, req.params.id)
    const body = parse(z.object({ kind: z.enum(['pre', 'audit']), submissionId: uuid, portalDays: z.number().int().min(1).max(PORTAL_MAX_DAYS).default(PORTAL_DEFAULT_DAYS) }), req.body)
    const hash = sha256(JSON.stringify(body))
    const result = await withTransaction(ctx.db, async (tx): Promise<StartAssessmentResponse & { created: boolean }> => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [body.submissionId])
      const prior = (await tx.query<{ id: string; hash: string; by: string }>(`SELECT id, request_hash AS hash, created_by_id AS by FROM supplier_assessments WHERE submission_id = $1`,
        [body.submissionId])).rows[0]
      if (prior) {
        if (prior.by !== user.id || prior.hash !== hash) throw new HttpError(409, 'conflict', 'This submission was already saved with different values.')
        const again = await readAssessment(tx, prior.id)
        if (!again) throw notFound('Evaluation')
        // The link was shown when it was made; a repeat of the request makes a new one rather than show the old.
        return { assessment: again, portalToken: null, created: false }
      }
      const supplier = (await tx.query<{ name: string; info: SupplierInfo }>('SELECT name, info FROM suppliers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [supplierId])).rows[0]
      if (!supplier) throw notFound('Supplier')
      const open = (await tx.query('SELECT 1 FROM supplier_assessments WHERE supplier_id = $1 AND kind = $2 AND deleted_at IS NULL AND status <> \'completed\'', [supplierId, body.kind])).rows.length
      if (open) throw badRequest(`This supplier already has ${body.kind === 'pre' ? 'a pre-assessment' : 'an audit'} under way: finish or delete it first.`)
      let header: Record<string, string> = { ...EMPTY_PRE_HEADER }
      if (body.kind === 'audit') {
        const pre = (await tx.query<{ status: string; accepted: boolean | null }>(`SELECT status, accepted FROM supplier_assessments WHERE supplier_id = $1 AND kind = 'pre'
          AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`, [supplierId])).rows[0]
        if (!pre || pre.status !== 'completed') throw badRequest('An audit follows the pre-assessment: complete the supplier’s pre-assessment first.')
        if (!pre.accepted) throw badRequest('The supplier’s pre-assessment was graded C (not approved): it cannot go on to an audit.')
        header = { ...EMPTY_AUDIT_HEADER, auditor: user.name, contactName: supplier.info.contactName ?? '', contactMobile: supplier.info.contactPhone ?? '',
          address: [supplier.info.address, supplier.info.city, supplier.info.country].filter(Boolean).join(', ') }
      }
      const token = body.kind === 'pre' ? newPortalToken() : null
      // It asks the latest questions, and keeps them whatever is saved after.
      const qn = await currentQuestionnaire(tx, body.kind)
      const scores = scoresOf(qn, {})
      const id = (await tx.query<{ id: string }>(`INSERT INTO supplier_assessments (supplier_id, kind, form, header, supplier_info, supplier_score, answered, total, portal_token_hash,
        portal_expires_at, assessed_on, submission_id, request_hash, created_by_id, created_by_name, updated_by_id, updated_by_name, questionnaire_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $9::text IS NULL THEN NULL ELSE now() + make_interval(days => $10) END, $11, $12, $13, $14, $15, $14, $15, $16) RETURNING id`,
      [supplierId, body.kind, body.kind === 'pre' ? PRE_ASSESSMENT_FORM : AUDIT_FORM, JSON.stringify(header), JSON.stringify(body.kind === 'pre' ? supplier.info : {}),
        scores.supplierScore, scores.answered, scores.total, token && portalTokenHash(token), body.portalDays, body.kind === 'audit' ? today() : null,
        body.submissionId, hash, user.id, user.name, qn.id])).rows[0].id
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'SupplierAssessment', entityId: id, item: `${KIND_NAMES[body.kind]} — ${supplier.name}` })
      return { assessment: (await readAssessment(tx, id))!, portalToken: token, created: true }
    })
    const { created, ...out } = result
    res.status(created ? 201 : 200).json(out)
  })

  /**
   * A new link for a pre-assessment: the old one stops working. One the supplier already sent goes back to it
   * (to complete or correct its answers); one completed cannot.
   */
  r.post('/assessments/:aid/link', requirePermission(SUPPLIER_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.aid)
    const body = parse(z.object({ version: z.number().int().min(0), portalDays: z.number().int().min(1).max(PORTAL_MAX_DAYS).default(PORTAL_DEFAULT_DAYS) }), req.body)
    const result = await withTransaction(ctx.db, async (tx): Promise<StartAssessmentResponse> => {
      const old = await lockAssessment(tx, id)
      if (old.version !== body.version) throw new ConflictError(old)
      if (old.kind !== 'pre') throw badRequest('Only a pre-assessment is sent to the supplier.')
      if (old.status === 'completed') throw badRequest('This pre-assessment is completed: reopen it first.')
      const token = newPortalToken()
      await tx.query(`UPDATE supplier_assessments SET portal_token_hash = $2, portal_expires_at = now() + make_interval(days => $3), status = 'open', submitted_at = NULL,
        submitted_by = '', updated_at = now(), updated_by_id = $4, updated_by_name = $5, version = version + 1 WHERE id = $1`, [id, portalTokenHash(token), body.portalDays, user.id, user.name])
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'SupplierAssessment', entityId: id, item: assessmentItem(old) },
        { link: old.portalExpiresAt ? `until ${new Date(old.portalExpiresAt).toISOString().slice(0, 10)}` : '', status: old.status },
        { link: `new link, ${body.portalDays} days`, status: 'open' })
      return { assessment: (await readAssessment(tx, id))!, portalToken: token }
    })
    res.json(result)
  })

  /** The answers, header and remarks as quality writes them; scores worked out again. A completed one is reopened first. */
  r.put('/assessments/:aid', requirePermission(SUPPLIER_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.aid)
    const body = parse(saveAssessmentSchema, req.body)
    const assessment = await withTransaction(ctx.db, async (tx) => {
      const old = await lockAssessment(tx, id)
      if (old.version !== body.version) throw new ConflictError(old)
      if (old.status === 'completed') throw badRequest('This evaluation is completed: reopen it to change it.')
      const qn = await questionnaireOf(tx, old.kind, old.questionnaireId)
      const answers = qn.kind === 'pre' ? cleanPreAnswers(body.answers, qn) : cleanAuditAnswers(body.answers, qn)
      const header = cleanHeader(old.kind, body.header)
      const supplierInfo = old.kind === 'pre' && body.supplierInfo ? cleanSupplierInfo(body.supplierInfo) : old.supplierInfo
      const scores = scoresOf(qn, answers)
      const before = { answers: JSON.stringify(old.answers), header: JSON.stringify(old.header), remarks: old.remarks, assessedOn: old.assessedOn ?? '', supplierInfo: JSON.stringify(old.supplierInfo) }
      const after = { answers: JSON.stringify(answers), header: JSON.stringify(header), remarks: body.remarks, assessedOn: body.assessedOn ?? '', supplierInfo: JSON.stringify(supplierInfo) }
      onlyChanged(before, after)
      if (!Object.keys(after).length) return old
      await tx.query(`UPDATE supplier_assessments SET answers = $2, header = $3, remarks = $4, assessed_on = $5, supplier_info = $6, supplier_score = $7, answered = $8, total = $9,
        updated_at = now(), updated_by_id = $10, updated_by_name = $11, version = version + 1 WHERE id = $1`,
      [id, JSON.stringify(answers), JSON.stringify(header), body.remarks, body.assessedOn, JSON.stringify(supplierInfo), scores.supplierScore, scores.answered, scores.total, user.id, user.name])
      // The answers are many: the log keeps how many changed, not each.
      const changed = 'answers' in after ? { answers: `${scores.answered} of ${scores.total} answered` } : {}
      const { answers: _a, ...rest } = after
      const { answers: _b, ...restBefore } = before
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'SupplierAssessment', entityId: id, item: assessmentItem(old) },
        { ...restBefore, ...('answers' in before ? { answers: `${old.answered} of ${old.total} answered` } : {}) }, { ...rest, ...changed })
      return (await readAssessment(tx, id))!
    })
    res.json(assessment)
  })

  /** Quality enters the supplier's answers for it (a paper questionnaire): the same check as the portal's. */
  r.post('/assessments/:aid/submit', requirePermission(SUPPLIER_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.aid)
    const { version } = parse(z.object({ version: z.number().int().min(0) }), req.body)
    const assessment = await withTransaction(ctx.db, async (tx) => {
      const old = await lockAssessment(tx, id)
      if (old.version !== version) throw new ConflictError(old)
      if (old.kind !== 'pre') throw badRequest('Only a pre-assessment is sent by the supplier.')
      if (old.status !== 'open') throw badRequest('This pre-assessment was already sent.')
      const qn = await preQuestionnaireOf(tx, old.questionnaireId)
      const files = Object.fromEntries(qn.questions.map((q) => [q.id, old.files.filter((f) => f.questionId === q.id).length]))
      const missing = preMissing(old.answers as PreAnswers, files, qn)
      if (missing.length) throw badRequest(`${missing.length} answer${missing.length === 1 ? '' : 's'} still need${missing.length === 1 ? 's' : ''} a response, details or evidence.`, { missing })
      await tx.query(`UPDATE supplier_assessments SET status = 'submitted', submitted_at = now(), submitted_by = $2, portal_token_hash = NULL, updated_at = now(), updated_by_id = $3,
        updated_by_name = $2, version = version + 1 WHERE id = $1`, [id, user.name, user.id])
      await takeSupplierInfo(tx, old.supplierId, old.supplierInfo, user)
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'SupplierAssessment', entityId: id, item: assessmentItem(old) }, { status: 'open' }, { status: 'submitted' })
      return (await readAssessment(tx, id))!
    })
    res.json(assessment)
  })

  /** Completes and grades: a pre-assessment sent and evaluated question by question; an audit with every item answered. */
  r.post('/assessments/:aid/complete', requirePermission(SUPPLIER_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.aid)
    const { version } = parse(z.object({ version: z.number().int().min(0) }), req.body)
    const assessment = await withTransaction(ctx.db, async (tx) => {
      const old = await lockAssessment(tx, id)
      if (old.version !== version) throw new ConflictError(old)
      if (old.status === 'completed') throw badRequest('This evaluation is already completed.')
      const qn = await questionnaireOf(tx, old.kind, old.questionnaireId)
      if (qn.kind === 'pre') {
        if (old.status !== 'submitted') throw badRequest('The supplier has not sent its answers yet: wait for them, or enter them for it and send.')
        const left = preUnevaluated(old.answers as PreAnswers, qn)
        if (left.length) throw badRequest(`Evaluate every answer (Accepted or Rejected): ${left.length} left.`, { questions: left })
      } else {
        const s = auditScore(old.answers as AuditAnswers, qn)
        if (s.answered < s.total) throw badRequest(`Answer every item (Yes, N/A or No): ${s.total - s.answered} left.`)
        if (!old.assessedOn) throw badRequest('Give the day of the visit.')
      }
      const { final, supplierScore, answered, total } = scoresOf(qn, old.answers)
      await tx.query(`UPDATE supplier_assessments SET status = 'completed', score = $2, grade = $3, accepted = $4, supplier_score = $5, answered = $6, total = $7,
        assessed_on = COALESCE(assessed_on, $8::date), portal_token_hash = NULL, completed_at = now(), completed_by_id = $9, completed_by_name = $10, updated_at = now(),
        updated_by_id = $9, updated_by_name = $10, version = version + 1 WHERE id = $1`,
      [id, final.score, final.grade, final.accepted, supplierScore, answered, total, today(), user.id, user.name])
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'SupplierAssessment', entityId: id, item: assessmentItem(old) },
        { status: old.status, score: '', grade: '' }, { status: 'completed', score: `${Math.round(final.score * 1000) / 10} %`, grade: `${final.grade} (${final.accepted ? 'accepted' : 'rejected'})` })
      return (await readAssessment(tx, id))!
    })
    res.json(assessment)
  })

  /** A completed evaluation back to be corrected: whoever sets suppliers up. Its grade is worked out again when completed again. */
  r.post('/assessments/:aid/reopen', requirePermission(SUPPLIER_PERMISSIONS.setup), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.aid)
    const { version } = parse(z.object({ version: z.number().int().min(0) }), req.body)
    const assessment = await withTransaction(ctx.db, async (tx) => {
      const old = await lockAssessment(tx, id)
      if (old.version !== version) throw new ConflictError(old)
      if (old.status !== 'completed') throw badRequest('This evaluation is not completed.')
      const status = old.kind === 'pre' ? 'submitted' : 'open'
      try {
        await tx.query(`UPDATE supplier_assessments SET status = $2, score = NULL, grade = NULL, accepted = NULL, completed_at = NULL, completed_by_id = NULL, completed_by_name = '',
          updated_at = now(), updated_by_id = $3, updated_by_name = $4, version = version + 1 WHERE id = $1`, [id, status, user.id, user.name])
      } catch (e) {
        if (pgCode(e) === PG.UNIQUE_VIOLATION) throw badRequest(`This supplier has another ${old.kind === 'pre' ? 'pre-assessment' : 'audit'} under way: finish or delete it first.`)
        throw e
      }
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'SupplierAssessment', entityId: id, item: assessmentItem(old) },
        { status: 'completed', grade: old.grade ?? '' }, { status, grade: '' })
      return (await readAssessment(tx, id))!
    })
    res.json(assessment)
  })

  r.delete('/assessments/:aid', requirePermission(SUPPLIER_PERMISSIONS.setup), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.aid)
    await withTransaction(ctx.db, async (tx) => {
      const old = await lockAssessment(tx, id)
      await tx.query('UPDATE supplier_assessments SET deleted_at = now(), deleted_by_id = $2, portal_token_hash = NULL, version = version + 1 WHERE id = $1', [id, user.id])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'SupplierAssessment', entityId: id, item: assessmentItem(old) })
    })
    res.status(204).end()
  })

  // ---- Evidence ------------------------------------------------------------------------------------------

  r.post('/assessments/:aid/files', requirePermission(SUPPLIER_PERMISSIONS.record), upload.single('file'), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.aid)
    const questionId = parse(z.string().trim().max(20).default(''), (req.body as Record<string, unknown>)?.questionId)
    const a = await readAssessment(ctx.db, id)
    if (!a) throw notFound('Evaluation')
    if (a.status === 'completed') throw badRequest('This evaluation is completed: reopen it to add evidence.')
    const file = await storeEvidence(ctx, req.file, a, questionId, { id: user.id, name: user.name, via: 'app' })
    await auditCreate(ctx.db, { userId: user.id, userName: user.name, entity: 'SupplierAssessment', entityId: id, item: `${assessmentItem(a)}: ${questionId || 'general'} — ${file.fileName}` })
    res.status(201).json(file)
  })

  r.delete('/files/:fid', requirePermission(SUPPLIER_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.fid)
    await withTransaction(ctx.db, async (tx) => {
      const f = (await tx.query<{ assessmentId: string; name: string; status: string; kind: AssessmentKind; supplier: string; question: string }>(`SELECT f.assessment_id AS "assessmentId",
        f.file_name AS name, a.status, a.kind, s.name AS supplier, f.question_id AS question FROM supplier_files f JOIN supplier_assessments a ON a.id = f.assessment_id
        JOIN suppliers s ON s.id = a.supplier_id WHERE f.id = $1 AND f.deleted_at IS NULL AND a.deleted_at IS NULL FOR UPDATE OF f`, [id])).rows[0]
      if (!f) throw notFound('That file')
      if (f.status === 'completed') throw badRequest('This evaluation is completed: reopen it to remove evidence.')
      await tx.query('UPDATE supplier_files SET deleted_at = now(), deleted_by_name = $2 WHERE id = $1', [id, user.name])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'SupplierAssessment', entityId: f.assessmentId,
        item: `${KIND_NAMES[f.kind]} — ${f.supplier}: ${f.question || 'general'} — ${f.name}` })
    })
    res.status(204).end()
  })

  r.get('/files/:fid/content', async (req, res) => {
    const id = parse(uuid, req.params.fid)
    const meta = (await ctx.db.query<{ storageKey: string; byteSize: number; sha256: string; fileName: string; contentType: string }>(`SELECT ${FILE_META}
      FROM supplier_files f JOIN suppliers s ON s.id = f.supplier_id WHERE f.id = $1 AND s.deleted_at IS NULL`, [id])).rows[0]
    if (!meta) throw notFound('That file')
    await sendEvidence(ctx, res, meta, req.headers['if-none-match'])
  })

  // ---- Periodic ratings ----------------------------------------------------------------------------------

  const ratingValues = (d: RatingData) => {
    const s = ratingScore(d)
    if (!s) throw badRequest('Rate at least one of quality, price, delivery and terms.')
    return [d.period, d.ratedOn, d.quality, d.price, d.delivery, d.terms, s.score, s.grade, d.ratedBy, d.notes]
  }
  const RATING_WRITE = 'period, rated_on, quality, price, delivery, terms, score, grade, rated_by, notes'
  const periodTaken = (period: string) => duplicate(`This supplier is already rated for ${period}: correct that rating instead.`)
  const ratingAudit = (d: RatingData) => ({ period: d.period, ratedOn: d.ratedOn, quality: d.quality, price: d.price, delivery: d.delivery, terms: d.terms, ratedBy: d.ratedBy, notes: d.notes })

  r.post('/:id/ratings', requirePermission(SUPPLIER_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const supplierId = parse(uuid, req.params.id)
    const body = parse(ratingSchema.extend({ submissionId: uuid }), req.body)
    const hash = sha256(JSON.stringify(body))
    const values = ratingValues(body)
    const result = await withTransaction(ctx.db, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [body.submissionId])
      const prior = (await tx.query<{ id: string; hash: string; by: string }>(`SELECT id, request_hash AS hash, created_by_id AS by FROM supplier_ratings WHERE submission_id = $1`,
        [body.submissionId])).rows[0]
      if (prior) {
        if (prior.by !== user.id || prior.hash !== hash) throw new HttpError(409, 'conflict', 'This submission was already saved with different values.')
        const again = await readRating(tx, prior.id)
        if (!again) throw notFound('Rating')
        return { rating: again, created: false }
      }
      const supplier = (await tx.query<{ name: string }>('SELECT name FROM suppliers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [supplierId])).rows[0]
      if (!supplier) throw notFound('Supplier')
      let id: string
      try {
        id = (await tx.query<{ id: string }>(`INSERT INTO supplier_ratings (supplier_id, ${RATING_WRITE}, submission_id, request_hash, created_by_id, created_by_name, updated_by_id, updated_by_name)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $14, $15) RETURNING id`,
        [supplierId, ...values, body.submissionId, hash, user.id, user.name])).rows[0].id
      } catch (e) {
        if (pgCode(e) === PG.UNIQUE_VIOLATION) throw periodTaken(body.period)
        throw e
      }
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'SupplierRating', entityId: id, item: `${supplier.name} — ${body.period}` })
      return { rating: (await readRating(tx, id))!, created: true }
    })
    res.status(result.created ? 201 : 200).json(result.rating)
  })

  r.put('/ratings/:rid', requirePermission(SUPPLIER_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.rid)
    const body = parse(ratingSchema.extend({ version: z.number().int().min(0) }), req.body)
    const values = ratingValues(body)
    const rating = await withTransaction(ctx.db, async (tx) => {
      await tx.query('SELECT 1 FROM supplier_ratings WHERE id = $1 FOR UPDATE', [id])
      const old = await readRating(tx, id)
      if (!old) throw notFound('Rating')
      if (old.version !== body.version) throw new ConflictError(old)
      const before = ratingAudit(old), after = ratingAudit(body)
      onlyChanged(before, after)
      if (!Object.keys(after).length) return old
      try {
        await tx.query(`UPDATE supplier_ratings SET (${RATING_WRITE}) = ($2, $3, $4, $5, $6, $7, $8, $9, $10, $11), updated_at = now(), updated_by_id = $12, updated_by_name = $13,
          version = version + 1 WHERE id = $1`, [id, ...values, user.id, user.name])
      } catch (e) {
        if (pgCode(e) === PG.UNIQUE_VIOLATION) throw periodTaken(body.period)
        throw e
      }
      const name = (await tx.query<{ name: string }>('SELECT name FROM suppliers WHERE id = $1', [old.supplierId])).rows[0].name
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'SupplierRating', entityId: id, item: `${name} — ${body.period}` }, before, after)
      return (await readRating(tx, id))!
    })
    res.json(rating)
  })

  r.delete('/ratings/:rid', requirePermission(SUPPLIER_PERMISSIONS.setup), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.rid)
    await withTransaction(ctx.db, async (tx) => {
      const old = (await tx.query<{ period: string; name: string }>(`SELECT r.period, s.name FROM supplier_ratings r JOIN suppliers s ON s.id = r.supplier_id
        WHERE r.id = $1 AND r.deleted_at IS NULL FOR UPDATE OF r`, [id])).rows[0]
      if (!old) throw notFound('Rating')
      await tx.query('UPDATE supplier_ratings SET deleted_at = now(), deleted_by_id = $2, version = version + 1 WHERE id = $1', [id, user.id])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'SupplierRating', entityId: id, item: `${old.name} — ${old.period}` })
    })
    res.status(204).end()
  })

  /**
   * The periodic ratings' workbook, read on the client (shared/suppliers parseRatingSheet) and sent in chunks. A
   * supplier is found by its name (case aside) and added when new; a supplier already rated for the period has
   * that rating corrected, so importing a workbook again adds nothing twice.
   */
  r.post('/ratings/import', requirePermission(SUPPLIER_PERMISSIONS.setup), async (req, res) => {
    const user = requireUser(req)
    const row = ratingSchema.extend({ supplier: z.string().trim().min(1).max(200) })
    const body = parse(z.object({ rows: z.array(row).min(1).max(RATING_IMPORT_CHUNK) }), req.body)
    const result = await withTransaction(ctx.db, async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('supplier-ratings-import', 0))`)
      const out: RatingImportResult = { created: 0, updated: 0, newSuppliers: 0 }
      for (const d of body.rows) {
        const values = ratingValues(d)
        let supplierId = (await tx.query<{ id: string }>('SELECT id FROM suppliers WHERE lower(btrim(name)) = lower(btrim($1)) AND deleted_at IS NULL', [d.supplier])).rows[0]?.id
        if (!supplierId) {
          const submission = randomUUID()
          supplierId = (await tx.query<{ id: string }>(`INSERT INTO suppliers (name, submission_id, request_hash, created_by_id, created_by_name, updated_by_id, updated_by_name)
            VALUES ($1, $2, 'import', $3, $4, $3, $4) RETURNING id`, [d.supplier, submission, user.id, user.name])).rows[0].id
          await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'Supplier', entityId: supplierId, item: d.supplier })
          out.newSuppliers++
        }
        const existing = (await tx.query<SupplierRating>(`SELECT ${RATING_COLUMNS} FROM supplier_ratings r WHERE r.supplier_id = $1 AND lower(btrim(r.period)) = lower(btrim($2))
          AND r.deleted_at IS NULL FOR UPDATE`, [supplierId, d.period])).rows[0]
        if (existing) {
          const before = ratingAudit(existing), after = ratingAudit(d)
          onlyChanged(before, after)
          if (!Object.keys(after).length) continue
          await tx.query(`UPDATE supplier_ratings SET (${RATING_WRITE}) = ($2, $3, $4, $5, $6, $7, $8, $9, $10, $11), source = 'import', updated_at = now(), updated_by_id = $12,
            updated_by_name = $13, version = version + 1 WHERE id = $1`, [existing.id, ...values, user.id, user.name])
          await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'SupplierRating', entityId: existing.id, item: `${d.supplier} — ${d.period}` }, before, after)
          out.updated++
        } else {
          const id = (await tx.query<{ id: string }>(`INSERT INTO supplier_ratings (supplier_id, ${RATING_WRITE}, source, submission_id, request_hash, created_by_id, created_by_name,
            updated_by_id, updated_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'import', $12, 'import', $13, $14, $13, $14) RETURNING id`,
          [supplierId, ...values, randomUUID(), user.id, user.name])).rows[0].id
          await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'SupplierRating', entityId: id, item: `${d.supplier} — ${d.period}` })
          out.created++
        }
      }
      return out
    })
    res.json(result)
  })

  return r
}


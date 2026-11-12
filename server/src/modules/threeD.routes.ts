// ============================================================================
// §30 — 3D, a trial (shared/threeD.ts): the parts as 3D models with their
// dimensions placed on them, and the pieces measured against them. Writes
// only its own tables (three_d_*); reads the item dimensions of Configuration
// when a part takes its dimension names from an item.
//
//   view-3d          every route (the screen)
//   record-3d        start a piece, enter and correct its readings, finish and reopen it
//   manage-3d-setup  define, correct and delete parts; delete a piece
//
// The sites (shared/threeDSites.ts): each site's racking in 3D, with the inspection notes pinned on it
// (three_d_site_notes).
//
//   view-3d               the sites and their notes
//   record-3d-site-notes  pin a note with its photos, correct and delete one's own, close and reopen any
//   manage-3d-setup       correct or delete anyone's note
// ============================================================================

import { Router } from 'express'
import { z } from 'zod'
import {
  THREE_D_MAX_DIMENSIONS,
  isUprightFeature,
  readingStatus,
  threeDResult,
  uprightParams,
  uprightProblem,
  type ThreeDDimension,
  type ThreeDItem,
  type ThreeDItemDimension,
  type ThreeDMeasurement,
  type ThreeDMeasurementListResponse,
  type ThreeDMeasurementSummary,
  type ThreeDPart,
  type ThreeDReading,
  type UprightParams,
} from '@qc/shared/threeD'
import {
  SITE_NOTES_LIMIT,
  SITE_NOTE_KINDS,
  SITE_NOTE_MAX_PHOTOS,
  SITE_NOTE_MAX_TEXT,
  THREE_D_SITES,
  insideSite,
  sitePlace,
  threeDSite,
  type ThreeDSite,
  type ThreeDSiteNote,
  type ThreeDSiteNotesResponse,
  type ThreeDSiteSummary,
} from '@qc/shared/threeDSites'
import type { AppContext } from '../context'
import { requirePermission, requireUser, userCan, type AuthUser } from '../auth/middleware'
import { auditChanges, auditCreate, auditDelete, writeAudit } from '../audit/service'
import { auditEvent } from '@qc/shared/audit'
import { PG, pgCode, withTransaction, type Queryable } from '../db/pool'
import { badRequest, ConflictError, duplicate, forbidden, HttpError, notFound } from '../lib/errors'
import { parse } from '../lib/validate'
import { assertImagesUsable } from './images.links'
import { readableImageIds } from './images.routes'

const text = (max: number) => z.string().trim().min(1).max(max)
const optional = (max: number) => z.string().trim().max(max).default('')
// As the readings are stored: numeric(14, 4).
const value = z.number().finite().min(-999999999).max(999999999)
const tolerance = z.number().finite().min(0).max(999999)
const contains = (v: string) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

const size = z.number().finite()
const paramsSchema = z.object({
  a: size, b: size, c: size, d: size, th: size, flange: z.boolean(),
  e: size.optional(), length: size.optional(), r: size.optional(), grooveDepth: size.optional(), insideRadius: size.optional(),
  k: size.optional(), slotPitch: size.optional(), j: size.optional(), h: size.optional(), holePitch: size.optional(),
  sideHoleDia: size.optional(), legHoleDia: size.optional(),
})
const dimensionSchema = z.object({
  id: z.string().uuid().optional(),
  name: text(200),
  feature: z.string().nullable().refine((f) => f === null || isUprightFeature(f), 'Choose a place on the model from the list.'),
  nominal: value.nullable(),
  tolPlus: tolerance,
  tolMinus: tolerance,
  unit: z.string().trim().max(20).default('mm'),
})
const partSchema = z.object({
  name: text(200),
  template: z.literal('upright'),
  modelCode: optional(60),
  itemCode: optional(500),
  item: optional(1000),
  drawing: optional(200),
  params: paramsSchema,
  dimensions: z.array(dimensionSchema).min(1, 'A part needs at least one dimension.').max(THREE_D_MAX_DIMENSIONS),
  version: z.number().int().min(0).optional(),
})
const startSchema = z.object({ submissionId: z.string().uuid(), partId: z.string().uuid(), orderNumber: optional(500), pieceLabel: optional(200), notes: optional(2000) })
const detailsSchema = z.object({ orderNumber: optional(500), pieceLabel: optional(200), notes: optional(2000), version: z.number().int().min(0) })
const versionSchema = z.object({ version: z.number().int().min(0) })
const listSchema = z.object({
  q: z.string().trim().max(200).optional(),
  partId: z.string().uuid().optional(),
  result: z.enum(['Pass', 'Fail', 'Incomplete']).optional(),
  status: z.enum(['open', 'done']).optional(),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

const PART = `p.id, p.name, p.template, p.model_code AS "modelCode", p.item_code AS "itemCode", p.item, p.drawing, p.params, p.version,
  p.created_at AS "createdAt", p.created_by_name AS "createdByName", p.updated_at AS "updatedAt", p.updated_by_name AS "updatedByName",
  (SELECT count(*)::int FROM three_d_measurements m WHERE m.part_id = p.id AND m.deleted_at IS NULL) AS "measurementCount",
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'sequence', d.sequence, 'feature', d.feature,
      'nominal', d.nominal, 'tolPlus', d.tol_plus, 'tolMinus', d.tol_minus, 'unit', d.unit) ORDER BY d.sequence, d.id)
    FROM three_d_part_dimensions d WHERE d.part_id = p.id AND d.removed_at IS NULL), '[]') AS dimensions`

const SUMMARY = `m.id, m.part_id AS "partId", m.part_name AS "partName", m.order_number AS "orderNumber", m.piece_label AS "pieceLabel", m.notes,
  m.status, m.result, m.total_count AS total, m.measured_count AS measured, m.failed_count AS failed, m.created_at AS "createdAt",
  m.created_by_id AS "createdById", m.created_by_name AS "createdByName", m.completed_at AS "completedAt", m.version`

const READING = `r.id, r.dimension_id AS "dimensionId", r.name, r.sequence, r.feature, r.nominal, r.tol_plus AS "tolPlus", r.tol_minus AS "tolMinus",
  r.unit, r.actual, r.status, r.measured_at AS "measuredAt", r.measured_by_name AS "measuredByName"`

const readPart = async (q: Queryable, id: string) => (await q.query<ThreeDPart>(`SELECT ${PART} FROM three_d_parts p WHERE p.id = $1 AND p.deleted_at IS NULL`, [id])).rows[0]

async function readMeasurement(q: Queryable, id: string): Promise<ThreeDMeasurement | undefined> {
  const { rows } = await q.query<ThreeDMeasurement>(`SELECT ${SUMMARY}, m.template, m.params FROM three_d_measurements m WHERE m.id = $1 AND m.deleted_at IS NULL`, [id])
  if (!rows[0]) return undefined
  const readings = await q.query<ThreeDReading>(`SELECT ${READING} FROM three_d_readings r WHERE r.measurement_id = $1 ORDER BY r.sequence, r.id`, [id])
  return { ...rows[0], readings: readings.rows }
}

/** The piece's counts and verdict, worked out again from its readings: called in the transaction of every change to them. */
async function recount(tx: Queryable, id: string): Promise<void> {
  const { rows } = await tx.query<Pick<ThreeDReading, 'actual' | 'status'>>('SELECT actual, status FROM three_d_readings WHERE measurement_id = $1', [id])
  await tx.query(
    `UPDATE three_d_measurements SET result = $2, total_count = $3, measured_count = $4, failed_count = $5, updated_at = now(), version = version + 1 WHERE id = $1`,
    [id, threeDResult(rows), rows.length, rows.filter((r) => r.actual !== null).length, rows.filter((r) => r.status === 'Fail').length],
  )
}

/** The model's sizes, whole and drawable; and the dimensions with names told apart. */
function checkedPart(body: z.infer<typeof partSchema>): UprightParams {
  const params = uprightParams(body.params)
  const problem = uprightProblem(params)
  if (problem) throw badRequest(problem)
  const names = new Set<string>()
  for (const d of body.dimensions) {
    const key = d.name.toLowerCase()
    if (names.has(key)) throw badRequest(`Two dimensions are named "${d.name}". Give each its own name.`)
    names.add(key)
    if (d.feature === 'E' && !params.flange) throw badRequest(`"${d.name}" is placed on the return flange, which this profile does not have.`)
  }
  return params
}

// ---- Sites -------------------------------------------------------------------------

// As the notes' places are stored: numeric(8, 3), metres.
const metres = z.number().finite().min(-1000).max(10000)
const noteText = z.string().trim().min(1, 'Write the note.').max(SITE_NOTE_MAX_TEXT)
const notePhotos = z.array(z.string().uuid()).max(SITE_NOTE_MAX_PHOTOS, `A note carries at most ${SITE_NOTE_MAX_PHOTOS} photos.`).default([]).transform((ids) => Array.from(new Set(ids)))
const addNoteSchema = z.object({ submissionId: z.string().uuid(), kind: z.enum(SITE_NOTE_KINDS), text: noteText, x: metres, y: metres, z: metres, imageIds: notePhotos })
const editNoteSchema = z.object({ kind: z.enum(SITE_NOTE_KINDS), text: noteText, imageIds: notePhotos, version: z.number().int().min(0) })
const closeNoteSchema = z.object({ remark: z.string().trim().max(SITE_NOTE_MAX_TEXT).default(''), version: z.number().int().min(0) })

const NOTE = `n.id, n.site, n.number, n.kind, n.body AS text, n.x, n.y, n.z, n.place, n.status, n.closed_at AS "closedAt", n.closed_by_name AS "closedByName",
  n.closing_remark AS "closingRemark", n.version, n.created_at AS "createdAt", n.created_by_id AS "createdById", n.created_by_name AS "createdByName",
  n.updated_at AS "updatedAt", n.updated_by_name AS "updatedByName",
  COALESCE((SELECT array_agg(x.image_id ORDER BY x.position) FROM three_d_site_note_images x WHERE x.note_id = n.id AND x.removed_at IS NULL), '{}') AS "imageIds"`

const readNote = async (q: Queryable, site: string, id: string) =>
  (await q.query<ThreeDSiteNote>(`SELECT ${NOTE} FROM three_d_site_notes n WHERE n.id = $1 AND n.site = $2 AND n.deleted_at IS NULL`, [id, site])).rows[0]

/** The note, its row locked for the transaction. */
async function lockNote(tx: Queryable, site: string, id: string): Promise<ThreeDSiteNote> {
  const locked = await tx.query('SELECT id FROM three_d_site_notes WHERE id = $1 AND site = $2 AND deleted_at IS NULL FOR UPDATE', [id, site])
  if (!locked.rows[0]) throw notFound('That note')
  return (await readNote(tx, site, id))!
}

const siteOf = (id: unknown): ThreeDSite => {
  const site = typeof id === 'string' ? threeDSite(id) : undefined
  if (!site) throw notFound('That site')
  return site
}

/** The photos a person puts on a note: live ones, and ones they may read — their own uploads, or the note's already. */
async function checkNotePhotos(tx: Queryable, user: AuthUser, added: string[]): Promise<void> {
  await assertImagesUsable(tx, added)
  const readable = await readableImageIds(tx, user, added)
  if (readable.size !== added.length) throw forbidden('You cannot attach one of these photos. Take it again.')
}

/** The note's photos made to be `ids`, in that order: one left out is marked removed, one put back is restored. */
async function attachNotePhotos(tx: Queryable, noteId: string, ids: readonly string[]): Promise<void> {
  await tx.query('UPDATE three_d_site_note_images SET removed_at = now() WHERE note_id = $1 AND removed_at IS NULL AND NOT (image_id = ANY($2::uuid[]))', [noteId, ids])
  for (const [position, imageId] of ids.entries()) {
    await tx.query(`INSERT INTO three_d_site_note_images (note_id, image_id, position) VALUES ($1,$2,$3)
      ON CONFLICT (note_id, image_id) DO UPDATE SET position = EXCLUDED.position, removed_at = NULL`, [noteId, imageId, position])
  }
}

/** A note's photos as the audit log says them. */
const photosWord = (n: number) => (n === 0 ? 'none' : `${n} photo${n === 1 ? '' : 's'}`)

/** A note as the audit log names it. */
const noteItem = (site: ThreeDSite, n: Pick<ThreeDSiteNote, 'number'>) => `${site.name} · note ${n.number}`

/** A note's words and kind are its writer's, or anyone's who may set the module up. */
const mayChangeNote = (user: AuthUser, n: Pick<ThreeDSiteNote, 'createdById'>) => n.createdById === user.id || userCan(user, 'manage-3d-setup')

/** A part as its audit compares it: what a person sees, by name. */
const partSnapshot = (p: Pick<ThreeDPart, 'name' | 'modelCode' | 'itemCode' | 'item' | 'drawing' | 'params'>, dimensions: readonly Omit<ThreeDDimension, 'id' | 'sequence'>[]) => ({
  name: p.name, modelCode: p.modelCode, itemCode: p.itemCode, item: p.item, drawing: p.drawing, params: p.params,
  dimensions: dimensions.map((d) => `${d.name}${d.feature ? ` @${d.feature}` : ''}: ${d.nominal ?? '—'} +${d.tolPlus} −${d.tolMinus} ${d.unit}`),
})

/** A piece is its recorder's, or anyone's who may set the module up. */
const mayChange = (user: AuthUser, m: Pick<ThreeDMeasurementSummary, 'createdById'>) => m.createdById === user.id || userCan(user, 'manage-3d-setup')

export function threeDRoutes(ctx: AppContext): Router {
  const r = Router()
  r.use(requirePermission('view-3d'))

  // ---- Parts ---------------------------------------------------------------------

  r.get('/parts', async (_req, res) => {
    const { rows } = await ctx.db.query<ThreeDPart>(`SELECT ${PART} FROM three_d_parts p WHERE p.deleted_at IS NULL ORDER BY lower(p.name), p.id`)
    res.json(rows)
  })

  r.get('/parts/:id', async (req, res) => {
    const part = await readPart(ctx.db, parse(z.string().uuid(), req.params.id))
    if (!part) throw notFound('That part')
    res.json(part)
  })

  /** The items with dimensions set in Configuration: a part may take its dimension names from one. */
  r.get('/items', requirePermission('manage-3d-setup'), async (req, res) => {
    const q = parse(z.object({ q: z.string().trim().max(200).default('') }), req.query)
    const { rows } = await ctx.db.query<ThreeDItem>(
      `SELECT btrim(item_code) AS "itemCode", max(btrim(item)) AS item, count(DISTINCT lower(btrim(dimension_name)))::int AS dimensions
         FROM item_dimension_order WHERE deleted_at IS NULL AND (item_code ILIKE $1 OR item ILIKE $1)
        GROUP BY btrim(item_code) ORDER BY "itemCode" LIMIT 100`,
      [contains(q.q)],
    )
    res.json(rows)
  })

  /** An item's dimensions, each name once: the row for every machine before a machine's own. */
  r.get('/items/dimensions', requirePermission('manage-3d-setup'), async (req, res) => {
    const q = parse(z.object({ itemCode: text(500) }), req.query)
    const { rows } = await ctx.db.query<ThreeDItemDimension>(
      `SELECT name, sequence, nominal, "tolPlus", "tolMinus", unit FROM (
         SELECT DISTINCT ON (lower(btrim(dimension_name))) btrim(dimension_name) AS name, sequence, nominal,
                abs(tol_plus) AS "tolPlus", abs(tol_minus) AS "tolMinus", unit
           FROM item_dimension_order WHERE deleted_at IS NULL AND lower(btrim(item_code)) = lower($1)
          ORDER BY lower(btrim(dimension_name)), (work_center_code IS NOT NULL), sequence, id) d
        ORDER BY sequence, name LIMIT ${THREE_D_MAX_DIMENSIONS}`,
      [q.itemCode],
    )
    res.json(rows)
  })

  r.post('/parts', requirePermission('manage-3d-setup'), async (req, res) => {
    const user = requireUser(req)
    const body = parse(partSchema, req.body)
    const params = checkedPart(body)
    const part = await withTransaction(ctx.db, async (tx) => {
      let id: string
      try {
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO three_d_parts (name, template, model_code, item_code, item, drawing, params, created_by_id, created_by_name)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [body.name, body.template, body.modelCode, body.itemCode, body.item, body.drawing, JSON.stringify(params), user.id, user.name],
        )
        id = inserted.rows[0].id
      } catch (e) {
        if (pgCode(e) === PG.UNIQUE_VIOLATION) throw duplicate(`A part named "${body.name}" already exists.`)
        throw e
      }
      for (const [i, d] of body.dimensions.entries()) {
        await tx.query(
          `INSERT INTO three_d_part_dimensions (part_id, name, sequence, feature, nominal, tol_plus, tol_minus, unit) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [id, d.name, i + 1, d.feature, d.nominal, d.tolPlus, d.tolMinus, d.unit || 'mm'],
        )
      }
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'ThreeDPart', entityId: id, item: body.name })
      return readPart(tx, id)
    })
    res.status(201).json(part)
  })

  /**
   * Correcting a part. A dimension that stays keeps its id (the pieces measured
   * with it point at it); one left out is marked removed, not erased. Pieces
   * already started keep the part as it was when they were started.
   */
  r.put('/parts/:id', requirePermission('manage-3d-setup'), async (req, res) => {
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const body = parse(partSchema.extend({ version: z.number().int().min(0) }), req.body)
    const params = checkedPart(body)
    const part = await withTransaction(ctx.db, async (tx) => {
      const locked = await tx.query('SELECT id FROM three_d_parts WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])
      if (!locked.rows[0]) throw notFound('That part')
      const old = (await readPart(tx, id))!
      if (old.version !== body.version) throw new ConflictError(old)
      const known = new Set(old.dimensions.map((d) => d.id))
      if (body.dimensions.some((d) => d.id && !known.has(d.id))) throw badRequest('One of the dimensions is no longer on this part. Open the part again.')

      const before: Record<string, unknown> = partSnapshot(old, old.dimensions)
      const after: Record<string, unknown> = partSnapshot({ ...body, params }, body.dimensions.map((d) => ({ ...d, unit: d.unit || 'mm' })))
      for (const key of Object.keys(after)) if (JSON.stringify(before[key]) === JSON.stringify(after[key])) { delete before[key]; delete after[key] }
      const sameOrder = old.dimensions.map((d) => d.id).join() === body.dimensions.map((d) => d.id ?? '').join()
      if (Object.keys(after).length === 0 && sameOrder) return old

      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'ThreeDPart', entityId: id, item: body.name }, before, after)
      try {
        await tx.query(
          `UPDATE three_d_parts SET name = $2, model_code = $3, item_code = $4, item = $5, drawing = $6, params = $7,
             updated_at = now(), updated_by_id = $8, updated_by_name = $9, version = version + 1 WHERE id = $1`,
          [id, body.name, body.modelCode, body.itemCode, body.item, body.drawing, JSON.stringify(params), user.id, user.name],
        )
      } catch (e) {
        if (pgCode(e) === PG.UNIQUE_VIOLATION) throw duplicate(`A part named "${body.name}" already exists.`)
        throw e
      }
      const kept = body.dimensions.flatMap((d) => (d.id ? [d.id] : []))
      // Taken off first, so a name freed by one dimension can be given to another in the same save.
      await tx.query('UPDATE three_d_part_dimensions SET removed_at = now() WHERE part_id = $1 AND removed_at IS NULL AND NOT (id = ANY($2::uuid[]))', [id, kept])
      // Out of the way of each other's names while they are rewritten (a swap of two names).
      await tx.query(`UPDATE three_d_part_dimensions SET name = id::text WHERE part_id = $1 AND removed_at IS NULL`, [id])
      for (const [i, d] of body.dimensions.entries()) {
        const values = [d.name, i + 1, d.feature, d.nominal, d.tolPlus, d.tolMinus, d.unit || 'mm']
        if (d.id) await tx.query(`UPDATE three_d_part_dimensions SET name = $2, sequence = $3, feature = $4, nominal = $5, tol_plus = $6, tol_minus = $7, unit = $8 WHERE id = $1`, [d.id, ...values])
        else await tx.query(`INSERT INTO three_d_part_dimensions (part_id, name, sequence, feature, nominal, tol_plus, tol_minus, unit) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [id, ...values])
      }
      return readPart(tx, id)
    })
    res.json(part)
  })

  r.delete('/parts/:id', requirePermission('manage-3d-setup'), async (req, res) => {
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const q = parse(z.object({ version: z.coerce.number().int().min(0) }), req.query)
    await withTransaction(ctx.db, async (tx) => {
      const locked = await tx.query('SELECT id FROM three_d_parts WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])
      if (!locked.rows[0]) throw notFound('That part')
      const old = (await readPart(tx, id))!
      if (old.version !== q.version) throw new ConflictError(old)
      // The pieces measured on it stay in the record, readable as they were.
      await tx.query('UPDATE three_d_parts SET deleted_at = now(), deleted_by_id = $2, version = version + 1 WHERE id = $1', [id, user.id])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'ThreeDPart', entityId: id, item: old.name })
    })
    res.json({ deleted: [id] })
  })

  // ---- Measurements --------------------------------------------------------------

  r.get('/measurements', async (req, res) => {
    const q = parse(listSchema, req.query)
    const params: unknown[] = []
    const p = (v: unknown) => `$${params.push(v)}`
    const clauses = ['m.deleted_at IS NULL']
    if (q.q) {
      const term = p(contains(q.q))
      clauses.push(`(m.part_name ILIKE ${term} OR m.order_number ILIKE ${term} OR m.piece_label ILIKE ${term} OR m.notes ILIKE ${term} OR m.created_by_name ILIKE ${term})`)
    }
    if (q.partId) clauses.push(`m.part_id = ${p(q.partId)}::uuid`)
    if (q.result) clauses.push(`m.result = ${p(q.result)}`)
    if (q.status) clauses.push(`m.status = ${p(q.status)}`)
    const where = clauses.join(' AND ')
    const counted = await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM three_d_measurements m WHERE ${where}`, params)
    const limit = p(q.limit)
    const offset = p(q.offset)
    const { rows } = await ctx.db.query<ThreeDMeasurementSummary>(
      `SELECT ${SUMMARY} FROM three_d_measurements m WHERE ${where} ORDER BY m.created_at DESC, m.id DESC LIMIT ${limit} OFFSET ${offset}`,
      params,
    )
    const total = counted.rows[0].n
    const body: ThreeDMeasurementListResponse = { measurements: rows, total, hasMore: q.offset + rows.length < total }
    res.json(body)
  })

  r.get('/measurements/:id', async (req, res) => {
    const measurement = await readMeasurement(ctx.db, parse(z.string().uuid(), req.params.id))
    if (!measurement) throw notFound('That piece')
    res.json(measurement)
  })

  /** Starting a piece: the part's dimensions are copied as they stand, each waiting for its actual. */
  r.post('/measurements', requirePermission('record-3d'), async (req, res) => {
    const user = requireUser(req)
    const body = parse(startSchema, req.body)
    const result = await withTransaction(ctx.db, async (tx) => {
      // A retry waits for the first attempt, then reads what it saved.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [body.submissionId])
      const prior = await tx.query<{ id: string; createdBy: string }>(`SELECT id, created_by_id AS "createdBy" FROM three_d_measurements WHERE submission_id = $1`, [body.submissionId])
      if (prior.rows[0]) {
        const saved = await readMeasurement(tx, prior.rows[0].id)
        if (prior.rows[0].createdBy !== user.id || !saved || saved.partId !== body.partId) {
          throw new HttpError(409, 'conflict', 'This piece was already started with different values. Open it from the list.')
        }
        return { measurement: saved, created: false }
      }
      const part = await readPart(tx, body.partId)
      if (!part) throw badRequest('That part is no longer available. Choose it again.')
      if (part.dimensions.length === 0) throw badRequest('This part has no dimensions yet.')
      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO three_d_measurements (submission_id, part_id, part_name, template, params, order_number, piece_label, notes, total_count, created_by_id, created_by_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [body.submissionId, part.id, part.name, part.template, JSON.stringify(part.params), body.orderNumber, body.pieceLabel, body.notes, part.dimensions.length, user.id, user.name],
      )
      const id = inserted.rows[0].id
      await tx.query(
        `INSERT INTO three_d_readings (measurement_id, dimension_id, name, sequence, feature, nominal, tol_plus, tol_minus, unit)
         SELECT $1, d.id, d.name, d.sequence, d.feature, d.nominal, d.tol_plus, d.tol_minus, d.unit
           FROM three_d_part_dimensions d WHERE d.part_id = $2 AND d.removed_at IS NULL`,
        [id, part.id],
      )
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'ThreeDMeasurement', entityId: id, orderNumber: body.orderNumber || undefined, item: part.name })
      return { measurement: (await readMeasurement(tx, id))!, created: true }
    })
    res.status(result.created ? 201 : 200).json(result.measurement)
  })

  /** The piece's own details: its order, its label, its notes. */
  r.put('/measurements/:id', requirePermission('record-3d'), async (req, res) => {
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const body = parse(detailsSchema, req.body)
    const measurement = await withTransaction(ctx.db, async (tx) => {
      const old = await lockMeasurement(tx, id)
      if (!mayChange(user, old)) throw forbidden('This piece was started by someone else.')
      if (old.version !== body.version) throw new ConflictError(old)
      const before = { orderNumber: old.orderNumber, pieceLabel: old.pieceLabel, notes: old.notes }
      const after = { orderNumber: body.orderNumber, pieceLabel: body.pieceLabel, notes: body.notes }
      const changed = await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'ThreeDMeasurement', entityId: id, orderNumber: body.orderNumber || undefined, item: old.partName }, before, after)
      if (changed === 0) return old
      await tx.query('UPDATE three_d_measurements SET order_number = $2, piece_label = $3, notes = $4, updated_at = now(), version = version + 1 WHERE id = $1',
        [id, body.orderNumber, body.pieceLabel, body.notes])
      return (await readMeasurement(tx, id))!
    })
    res.json(measurement)
  })

  /**
   * One reading's actual: typed, corrected, or cleared (null). Saved as it is
   * typed, so nothing is lost with the tablet; the first value is the reading
   * itself, every change after it is in the audit log. Two people on two
   * dimensions of one piece do not get in each other's way: readings carry no
   * version, the piece's row is locked while one is written.
   */
  r.put('/measurements/:id/readings/:readingId', requirePermission('record-3d'), async (req, res) => {
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const readingId = parse(z.string().uuid(), req.params.readingId)
    const body = parse(z.object({ actual: value.nullable() }), req.body)
    const measurement = await withTransaction(ctx.db, async (tx) => {
      const old = await lockMeasurement(tx, id)
      if (!mayChange(user, old)) throw forbidden('This piece was started by someone else.')
      if (old.status === 'done') throw new HttpError(409, 'conflict', 'This piece is finished. Reopen it to correct a reading.')
      const reading = old.readings.find((x) => x.id === readingId)
      if (!reading) throw notFound('That reading')
      if (reading.actual === body.actual) return old
      const status = readingStatus({ ...reading, actual: body.actual })
      await tx.query(
        `UPDATE three_d_readings SET actual = $2, status = $3, measured_at = CASE WHEN $2::numeric IS NULL THEN NULL ELSE now() END,
           measured_by_id = CASE WHEN $2::numeric IS NULL THEN NULL ELSE $4::uuid END, measured_by_name = CASE WHEN $2::numeric IS NULL THEN NULL ELSE $5 END
         WHERE id = $1`,
        [readingId, body.actual, status, user.id, user.name],
      )
      if (reading.actual !== null) {
        await writeAudit(tx, [auditEvent('update', { userId: user.id, userName: user.name, entity: 'ThreeDReading', entityId: readingId, orderNumber: old.orderNumber || undefined, item: old.partName },
          new Date().toISOString(), { field: reading.name, oldValue: String(reading.actual), newValue: body.actual === null ? '' : String(body.actual) })])
      }
      await recount(tx, id)
      return (await readMeasurement(tx, id))!
    })
    res.json(measurement)
  })

  /** Finishing a piece: every dimension measured. Its verdict is the readings'. */
  r.post('/measurements/:id/complete', requirePermission('record-3d'), async (req, res) => {
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const body = parse(versionSchema, req.body)
    const measurement = await withTransaction(ctx.db, async (tx) => {
      const old = await lockMeasurement(tx, id)
      if (!mayChange(user, old)) throw forbidden('This piece was started by someone else.')
      if (old.status === 'done') return old
      if (old.version !== body.version) throw new ConflictError(old)
      const missing = old.readings.filter((x) => x.actual === null)
      if (missing.length > 0) throw badRequest(`${missing.length === 1 ? 'One dimension is' : `${missing.length} dimensions are`} not measured yet: ${missing.slice(0, 5).map((x) => x.name).join(', ')}${missing.length > 5 ? '…' : ''}.`)
      await tx.query(`UPDATE three_d_measurements SET status = 'done', completed_at = now(), completed_by_id = $2, updated_at = now(), version = version + 1 WHERE id = $1`, [id, user.id])
      await writeAudit(tx, [auditEvent('update', { userId: user.id, userName: user.name, entity: 'ThreeDMeasurement', entityId: id, orderNumber: old.orderNumber || undefined, item: old.partName },
        new Date().toISOString(), { field: 'status', oldValue: 'open', newValue: `done (${old.result})` })])
      return (await readMeasurement(tx, id))!
    })
    res.json(measurement)
  })

  /** Reopening a finished piece, to correct a reading. */
  r.post('/measurements/:id/reopen', requirePermission('record-3d'), async (req, res) => {
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const body = parse(versionSchema, req.body)
    const measurement = await withTransaction(ctx.db, async (tx) => {
      const old = await lockMeasurement(tx, id)
      if (!mayChange(user, old)) throw forbidden('This piece was started by someone else.')
      if (old.status === 'open') return old
      if (old.version !== body.version) throw new ConflictError(old)
      await tx.query(`UPDATE three_d_measurements SET status = 'open', completed_at = NULL, completed_by_id = NULL, updated_at = now(), version = version + 1 WHERE id = $1`, [id])
      await writeAudit(tx, [auditEvent('update', { userId: user.id, userName: user.name, entity: 'ThreeDMeasurement', entityId: id, orderNumber: old.orderNumber || undefined, item: old.partName },
        new Date().toISOString(), { field: 'status', oldValue: 'done', newValue: 'open' })])
      return (await readMeasurement(tx, id))!
    })
    res.json(measurement)
  })

  /** Deleting a piece (soft): by whoever sets the module up, or its recorder while nothing is measured on it. */
  r.delete('/measurements/:id', async (req, res) => {
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const q = parse(z.object({ version: z.coerce.number().int().min(0) }), req.query)
    await withTransaction(ctx.db, async (tx) => {
      const old = await lockMeasurement(tx, id)
      const ownEmpty = old.createdById === user.id && old.measured === 0 && userCan(user, 'record-3d')
      if (!userCan(user, 'manage-3d-setup') && !ownEmpty) throw forbidden('Only a piece of your own with nothing measured can be discarded.')
      if (old.version !== q.version) throw new ConflictError(old)
      await tx.query('UPDATE three_d_measurements SET deleted_at = now(), deleted_by_id = $2, version = version + 1 WHERE id = $1', [id, user.id])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'ThreeDMeasurement', entityId: id, orderNumber: old.orderNumber || undefined, item: old.partName })
    })
    res.json({ deleted: [id] })
  })

  // ---- Sites ---------------------------------------------------------------------

  /** The sites, each with what is still open on it. */
  r.get('/sites', async (_req, res) => {
    const { rows } = await ctx.db.query<{ site: string; status: string; kind: string; n: number }>(
      `SELECT site, status, kind, count(*)::int AS n FROM three_d_site_notes WHERE deleted_at IS NULL GROUP BY site, status, kind`,
    )
    const body: ThreeDSiteSummary[] = THREE_D_SITES.map((s) => {
      const mine = rows.filter((row) => row.site === s.id)
      const open = mine.filter((row) => row.status === 'Open')
      const sum = (list: typeof mine) => list.reduce((n, row) => n + row.n, 0)
      return { id: s.id, name: s.name, customer: s.customer, drawing: s.drawing, summary: s.summary, notes: sum(mine), openNotes: sum(open), openDefects: sum(open.filter((row) => row.kind === 'Defect')) }
    })
    res.json(body)
  })

  /** A site's notes, as its model pins them: the open ones first, each kind newest first. */
  r.get('/sites/:site/notes', async (req, res) => {
    const site = siteOf(req.params.site)
    const counted = await ctx.db.query<{ n: number }>('SELECT count(*)::int AS n FROM three_d_site_notes WHERE site = $1 AND deleted_at IS NULL', [site.id])
    const { rows } = await ctx.db.query<ThreeDSiteNote>(
      `SELECT ${NOTE} FROM three_d_site_notes n WHERE n.site = $1 AND n.deleted_at IS NULL ORDER BY (n.status = 'Open') DESC, n.number DESC LIMIT ${SITE_NOTES_LIMIT}`,
      [site.id],
    )
    const body: ThreeDSiteNotesResponse = { notes: rows, total: counted.rows[0].n }
    res.json(body)
  })

  /** Pinning a note: where it is in words is worked out here, from the point, not taken from the sender. */
  r.post('/sites/:site/notes', requirePermission('record-3d-site-notes'), async (req, res) => {
    const user = requireUser(req)
    const site = siteOf(req.params.site)
    const body = parse(addNoteSchema, req.body)
    // To the millimetre, as it is stored: the place in words is of the point kept.
    const mm = (v: number) => Number(v.toFixed(3))
    const point = { x: mm(body.x), y: mm(body.y), z: mm(body.z) }
    if (!insideSite(site.layout, point)) throw badRequest('That point is outside the building. Pick the place on the model again.')
    const result = await withTransaction(ctx.db, async (tx) => {
      // A retry waits for the first attempt, then reads what it saved.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [body.submissionId])
      const prior = await tx.query<{ id: string; site: string; createdBy: string }>(`SELECT id, site, created_by_id AS "createdBy" FROM three_d_site_notes WHERE submission_id = $1`, [body.submissionId])
      if (prior.rows[0]) {
        const saved = prior.rows[0].site === site.id && prior.rows[0].createdBy === user.id ? await readNote(tx, site.id, prior.rows[0].id) : undefined
        if (!saved) throw new HttpError(409, 'conflict', 'This note was already saved with different values. Open the site again.')
        return { note: saved, created: false }
      }
      await checkNotePhotos(tx, user, body.imageIds)
      // One writer at a time numbers a site's notes.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`three_d_site_notes:${site.id}`])
      const inserted = await tx.query<{ id: string; number: number }>(
        `INSERT INTO three_d_site_notes (submission_id, site, number, kind, body, x, y, z, place, created_by_id, created_by_name)
         VALUES ($1, $2, (SELECT COALESCE(max(number), 0) + 1 FROM three_d_site_notes WHERE site = $2), $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, number`,
        [body.submissionId, site.id, body.kind, body.text, point.x, point.y, point.z, sitePlace(site.layout, point), user.id, user.name],
      )
      const { id, number } = inserted.rows[0]
      await attachNotePhotos(tx, id, body.imageIds)
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'ThreeDSiteNote', entityId: id, item: noteItem(site, { number }) })
      return { note: (await readNote(tx, site.id, id))!, created: true }
    })
    res.status(result.created ? 201 : 200).json(result.note)
  })

  /** Correcting a note's kind, words and photos: by its writer, or whoever sets the module up. Where it is pinned stays. */
  r.put('/sites/:site/notes/:id', requirePermission('record-3d-site-notes'), async (req, res) => {
    const user = requireUser(req)
    const site = siteOf(req.params.site)
    const id = parse(z.string().uuid(), req.params.id)
    const body = parse(editNoteSchema, req.body)
    const note = await withTransaction(ctx.db, async (tx) => {
      const old = await lockNote(tx, site.id, id)
      if (!mayChangeNote(user, old)) throw forbidden('This note was written by someone else.')
      if (old.version !== body.version) throw new ConflictError(old)
      // Photos already on it stay; a new one must be live and one this person may read.
      const added = body.imageIds.filter((i) => !old.imageIds.includes(i))
      const removed = old.imageIds.filter((i) => !body.imageIds.includes(i))
      await checkNotePhotos(tx, user, added)
      const photos = (count: number) => (added.length || removed.length ? `${photosWord(count)}${added.length ? `, ${added.length} added` : ''}${removed.length ? `, ${removed.length} removed` : ''}` : photosWord(count))
      const changed = await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'ThreeDSiteNote', entityId: id, item: noteItem(site, old) },
        { kind: old.kind, text: old.text, photos: photosWord(old.imageIds.length) }, { kind: body.kind, text: body.text, photos: photos(body.imageIds.length) })
      const reordered = old.imageIds.join() !== body.imageIds.join()
      if (changed === 0 && !reordered) return old
      await attachNotePhotos(tx, id, body.imageIds)
      await tx.query('UPDATE three_d_site_notes SET kind = $2, body = $3, updated_at = now(), updated_by_id = $4, updated_by_name = $5, version = version + 1 WHERE id = $1',
        [id, body.kind, body.text, user.id, user.name])
      return (await readNote(tx, site.id, id))!
    })
    res.json(note)
  })

  /** Closing a note: what it asked for is done, with a word on what was done. Anyone who records notes may close any. */
  r.post('/sites/:site/notes/:id/close', requirePermission('record-3d-site-notes'), async (req, res) => {
    const user = requireUser(req)
    const site = siteOf(req.params.site)
    const id = parse(z.string().uuid(), req.params.id)
    const body = parse(closeNoteSchema, req.body)
    const note = await withTransaction(ctx.db, async (tx) => {
      const old = await lockNote(tx, site.id, id)
      if (old.status === 'Closed') return old
      if (old.version !== body.version) throw new ConflictError(old)
      await tx.query(
        `UPDATE three_d_site_notes SET status = 'Closed', closed_at = now(), closed_by_id = $2, closed_by_name = $3, closing_remark = $4, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, user.id, user.name, body.remark],
      )
      await writeAudit(tx, [auditEvent('update', { userId: user.id, userName: user.name, entity: 'ThreeDSiteNote', entityId: id, item: noteItem(site, old) },
        new Date().toISOString(), { field: 'status', oldValue: 'Open', newValue: body.remark ? `Closed: ${body.remark}` : 'Closed' })])
      return (await readNote(tx, site.id, id))!
    })
    res.json(note)
  })

  /** Reopening a closed note: it was not done after all. */
  r.post('/sites/:site/notes/:id/reopen', requirePermission('record-3d-site-notes'), async (req, res) => {
    const user = requireUser(req)
    const site = siteOf(req.params.site)
    const id = parse(z.string().uuid(), req.params.id)
    const body = parse(versionSchema, req.body)
    const note = await withTransaction(ctx.db, async (tx) => {
      const old = await lockNote(tx, site.id, id)
      if (old.status === 'Open') return old
      if (old.version !== body.version) throw new ConflictError(old)
      await tx.query(
        `UPDATE three_d_site_notes SET status = 'Open', closed_at = NULL, closed_by_id = NULL, closed_by_name = NULL, closing_remark = '', updated_at = now(), version = version + 1 WHERE id = $1`,
        [id],
      )
      await writeAudit(tx, [auditEvent('update', { userId: user.id, userName: user.name, entity: 'ThreeDSiteNote', entityId: id, item: noteItem(site, old) },
        new Date().toISOString(), { field: 'status', oldValue: old.closingRemark ? `Closed: ${old.closingRemark}` : 'Closed', newValue: 'Open' })])
      return (await readNote(tx, site.id, id))!
    })
    res.json(note)
  })

  /** Deleting a note (soft): its writer's own, or anyone's by whoever sets the module up. Its number is not given again. */
  r.delete('/sites/:site/notes/:id', requirePermission('record-3d-site-notes'), async (req, res) => {
    const user = requireUser(req)
    const site = siteOf(req.params.site)
    const id = parse(z.string().uuid(), req.params.id)
    const q = parse(z.object({ version: z.coerce.number().int().min(0) }), req.query)
    await withTransaction(ctx.db, async (tx) => {
      const old = await lockNote(tx, site.id, id)
      if (!mayChangeNote(user, old)) throw forbidden('This note was written by someone else.')
      if (old.version !== q.version) throw new ConflictError(old)
      await tx.query('UPDATE three_d_site_notes SET deleted_at = now(), deleted_by_id = $2, version = version + 1 WHERE id = $1', [id, user.id])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'ThreeDSiteNote', entityId: id, item: noteItem(site, old) })
    })
    res.json({ deleted: [id] })
  })

  return r
}

/** The piece, its row locked for the transaction. */
async function lockMeasurement(tx: Queryable, id: string): Promise<ThreeDMeasurement> {
  const locked = await tx.query('SELECT id FROM three_d_measurements WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])
  if (!locked.rows[0]) throw notFound('That piece')
  return (await readMeasurement(tx, id))!
}

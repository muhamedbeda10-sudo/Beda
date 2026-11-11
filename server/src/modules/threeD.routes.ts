// ============================================================================
// §30 — 3D, a trial (shared/threeD.ts): the parts as 3D models with their
// dimensions placed on them, and the pieces measured against them. Writes
// only its own tables (three_d_*); reads the item dimensions of Configuration
// when a part takes its dimension names from an item.
//
//   view-3d          every route (the screen)
//   record-3d        start a piece, enter and correct its readings, finish and reopen it
//   manage-3d-setup  define, correct and delete parts; delete a piece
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
import type { AppContext } from '../context'
import { requirePermission, requireUser, userCan, type AuthUser } from '../auth/middleware'
import { auditChanges, auditCreate, auditDelete, writeAudit } from '../audit/service'
import { auditEvent } from '@qc/shared/audit'
import { PG, pgCode, withTransaction, type Queryable } from '../db/pool'
import { badRequest, ConflictError, duplicate, forbidden, HttpError, notFound } from '../lib/errors'
import { parse } from '../lib/validate'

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

  return r
}

/** The piece, its row locked for the transaction. */
async function lockMeasurement(tx: Queryable, id: string): Promise<ThreeDMeasurement> {
  const locked = await tx.query('SELECT id FROM three_d_measurements WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])
  if (!locked.rows[0]) throw notFound('That piece')
  return (await readMeasurement(tx, id))!
}

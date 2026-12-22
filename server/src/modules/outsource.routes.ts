// ============================================================================
// §31 — Outsource inspection (shared/outsource.ts): the projects done at
// outside suppliers, their items, and the inspection visits on each item with
// their files and photos. Writes only its own tables (outsource_*); the figures
// over the children are kept on the parents by the triggers of migration 0104.
//
//   view-outsource    every read (the screen), a file's content
//   record-outsource  add and correct projects, items and visits; attach and remove a visit's files
//   manage-outsource  delete a project, an item or a visit
// ============================================================================

import { randomUUID, createHash } from 'node:crypto'
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import {
  ITEM_STATUSES,
  OUTSOURCE_MAX_FILES,
  OUTSOURCE_PERMISSIONS,
  OUTSOURCE_PROCESSES,
  OUTSOURCE_PROCESS_NAMES,
  PROJECT_STATUSES,
  inspectionProblem,
  itemLabel,
  type OutsourceFile,
  type OutsourceInspection,
  type OutsourceItem,
  type OutsourceItemDetail,
  type OutsourcePerson,
  type OutsourceProject,
  type OutsourceProjectDetail,
  type OutsourceProjectList,
} from '@qc/shared/outsource'
import { calendarDay } from '@qc/shared/rules'
import type { AppContext } from '../context'
import { requirePermission, requireUser } from '../auth/middleware'
import { auditChanges, auditCreate, auditDelete } from '../audit/service'
import { PG, pgCode, withTransaction, type Queryable } from '../db/pool'
import { badRequest, ConflictError, duplicate, notFound } from '../lib/errors'
import { parse } from '../lib/validate'
import { buildOutsourceFileStorageKey } from '../images/storage'
import { LIVE_PERSON } from '../automations/people'
import { qualityDay } from './qualityRecords.schemas'
import { evidenceType, sendEvidence } from './suppliers.routes'

const uuid = z.string().uuid()
const text = (max: number) => z.string().trim().max(max).default('')
const count = z.number().int().min(0).max(10_000_000)

const projectSchema = z.object({
  submissionId: uuid.optional(),
  name: z.string().trim().min(1, 'Give the project a name.').max(200),
  supplier: text(200),
  startDate: qualityDay.nullable().optional().transform((v) => v ?? null),
  inspectorId: uuid.nullable().optional().transform((v) => v ?? null),
  inspectorName: text(200),
  plannedItems: count.nullable().optional().transform((v) => v ?? null),
  estimatedWeightKg: z.number().min(0).max(1e10).nullable().optional().transform((v) => v ?? null),
  processes: z.array(z.enum(OUTSOURCE_PROCESSES)).max(OUTSOURCE_PROCESSES.length).default([]),
  status: z.enum(PROJECT_STATUSES).default('open'),
  notes: text(4000),
})

const itemSchema = z.object({
  submissionId: uuid.optional(),
  name: text(200),
  drawingNo: text(200),
  drawingRev: text(40),
  totalQty: count.nullable().optional().transform((v) => v ?? null),
  status: z.enum(ITEM_STATUSES).default('open'),
  notes: text(4000),
})

export const inspectionSchema = z.object({
  submissionId: uuid.optional(),
  inspectedOn: qualityDay,
  process: z.enum(OUTSOURCE_PROCESSES),
  inspected: z.number().int().min(1, 'Enter how many pieces were inspected.').max(10_000_000),
  counts: z.object({ accepted: count.default(0), rejected: count.default(0), hold: count.default(0), concession: count.default(0) }),
  concessionBy: text(200),
  notes: text(4000),
})

const versioned = z.object({ version: z.number().int().min(0) })

const listSchema = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum([...PROJECT_STATUSES, 'all']).default('open'),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(5000).default(50),
})

// json_build_object writes the bigint figures as JSON numbers, so they arrive as numbers.
const TOTALS = (t: string) => `json_build_object('inspections', ${t}.inspections, 'inspected', ${t}.qty_inspected, 'accepted', ${t}.qty_accepted,
  'rejected', ${t}.qty_rejected, 'hold', ${t}.qty_hold, 'concession', ${t}.qty_concession, 'lastInspectedOn', to_char(${t}.last_inspected_on, 'YYYY-MM-DD')) AS totals`

const PROJECT = `p.id, p.name, p.supplier, to_char(p.start_date, 'YYYY-MM-DD') AS "startDate", p.inspector_id AS "inspectorId", p.inspector_name AS "inspectorName",
  p.planned_items AS "plannedItems", p.estimated_weight_kg::float8 AS "estimatedWeightKg", p.processes, p.status, p.notes,
  p.items, p.items_open AS "itemsOpen", p.items_hold AS "itemsHold", p.items_closed AS "itemsClosed", ${TOTALS('p')},
  p.version, p.created_at AS "createdAt", p.created_by_name AS "createdByName", p.updated_at AS "updatedAt"`

const ITEM = `t.id, t.project_id AS "projectId", t.name, t.drawing_no AS "drawingNo", t.drawing_rev AS "drawingRev", t.total_qty AS "totalQty", t.status, t.notes,
  ${TOTALS('t')}, t.last_process AS "lastProcess", t.version, t.created_at AS "createdAt", t.created_by_name AS "createdByName", t.updated_at AS "updatedAt"`

const INSPECTION = `i.id, i.item_id AS "itemId", i.project_id AS "projectId", to_char(i.inspected_on, 'YYYY-MM-DD') AS "inspectedOn", i.process,
  i.qty_inspected AS inspected,
  json_build_object('accepted', i.qty_accepted, 'rejected', i.qty_rejected, 'hold', i.qty_hold, 'concession', i.qty_concession) AS counts,
  i.concession_by AS "concessionBy", i.notes, i.version, i.created_at AS "createdAt", i.created_by_name AS "createdByName",
  i.updated_at AS "updatedAt", i.updated_by_name AS "updatedByName"`

const FILE = `f.id, f.inspection_id AS "inspectionId", f.file_name AS "fileName", f.content_type AS "contentType", f.byte_size AS "byteSize",
  f.uploaded_by_name AS "uploadedByName", f.uploaded_at AS "uploadedAt"`

async function readProject(q: Queryable, id: string): Promise<OutsourceProject | undefined> {
  const row = (await q.query<OutsourceProject>(`SELECT ${PROJECT} FROM outsource_projects p WHERE p.id = $1 AND p.deleted_at IS NULL`, [id])).rows[0]
  return row
}
async function readItem(q: Queryable, id: string): Promise<OutsourceItem | undefined> {
  const row = (await q.query<OutsourceItem>(`SELECT ${ITEM} FROM outsource_items t JOIN outsource_projects p ON p.id = t.project_id AND p.deleted_at IS NULL
    WHERE t.id = $1 AND t.deleted_at IS NULL`, [id])).rows[0]
  return row
}
export async function readInspections(q: Queryable, where: string, params: unknown[]): Promise<OutsourceInspection[]> {
  const rows = (await q.query<Omit<OutsourceInspection, 'files'>>(`SELECT ${INSPECTION} FROM outsource_inspections i WHERE ${where} AND i.deleted_at IS NULL
    ORDER BY i.inspected_on DESC, i.created_at DESC, i.id DESC`, params)).rows
  if (!rows.length) return []
  const files = (await q.query<OutsourceFile>(`SELECT ${FILE} FROM outsource_files f WHERE f.inspection_id = ANY($1::uuid[]) AND f.deleted_at IS NULL
    ORDER BY f.uploaded_at, f.id`, [rows.map((r) => r.id)])).rows
  return rows.map((r) => ({ ...r, files: files.filter((f) => f.inspectionId === r.id) }))
}

const projectAudit = (p: Pick<OutsourceProject, 'name' | 'supplier' | 'startDate' | 'inspectorName' | 'plannedItems' | 'estimatedWeightKg' | 'processes' | 'status' | 'notes'>) => ({
  name: p.name, supplier: p.supplier, startDate: p.startDate, inspector: p.inspectorName, plannedItems: p.plannedItems, estimatedWeightKg: p.estimatedWeightKg,
  processes: p.processes.map((x) => OUTSOURCE_PROCESS_NAMES[x]).join(', '), status: p.status, notes: p.notes,
})
const itemAudit = (i: Pick<OutsourceItem, 'name' | 'drawingNo' | 'drawingRev' | 'totalQty' | 'status' | 'notes'>) => ({
  name: i.name, drawingNo: i.drawingNo, drawingRev: i.drawingRev, totalQty: i.totalQty, status: i.status, notes: i.notes,
})
const inspectionAudit = (v: Pick<OutsourceInspection, 'inspectedOn' | 'process' | 'inspected' | 'counts' | 'concessionBy' | 'notes'>) => ({
  inspectedOn: v.inspectedOn, process: OUTSOURCE_PROCESS_NAMES[v.process], inspected: v.inspected,
  accepted: v.counts.accepted, rejected: v.counts.rejected, hold: v.counts.hold, concession: v.counts.concession, concessionBy: v.concessionBy, notes: v.notes,
})
function onlyChanged(before: Record<string, unknown>, after: Record<string, unknown>) {
  for (const key of Object.keys(after)) if (JSON.stringify(before[key]) === JSON.stringify(after[key])) { delete before[key]; delete after[key] }
}

const nameTaken = (name: string) => duplicate(`There is already a project named "${name}".`)

export function outsourceRoutes(ctx: AppContext): Router {
  const r = Router()
  const db = ctx.db
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: ctx.config.MAX_DOCUMENT_BYTES, files: 1, fields: 5 } })
  r.use(requirePermission(OUTSOURCE_PERMISSIONS.view))

  /** The responsible inspector is picked from the people who sign in. */
  r.get('/people', async (_req, res) => {
    const body: OutsourcePerson[] = (await db.query<OutsourcePerson>(`SELECT u.id, u.name FROM users u WHERE ${LIVE_PERSON} ORDER BY lower(u.name), u.id`)).rows
    res.json(body)
  })

  /** The inspector named on a project: a person who signs in, read again by id, or a name as written. */
  async function inspectorOf(q: Queryable, body: { inspectorId: string | null; inspectorName: string }) {
    if (!body.inspectorId) return { id: null, name: body.inspectorName }
    const u = (await q.query<{ name: string }>(`SELECT u.name FROM users u WHERE u.id = $1 AND ${LIVE_PERSON}`, [body.inspectorId])).rows[0]
    if (!u) throw badRequest('That inspector cannot be chosen: pick another.')
    return { id: body.inspectorId, name: u.name }
  }

  // ---- Projects ---------------------------------------------------------------------------------------

  r.get('/projects', async (req, res) => {
    const q = parse(listSchema, req.query)
    const params: unknown[] = []
    const p = (v: unknown) => `$${params.push(v)}`
    const where = ['p.deleted_at IS NULL']
    if (q.q) {
      const like = p(`%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
      where.push(`(p.name ILIKE ${like} OR p.supplier ILIKE ${like} OR p.inspector_name ILIKE ${like})`)
    }
    const base = where.join(' AND ')
    const counts = (await db.query<{ open: number; closed: number }>(`SELECT count(*) FILTER (WHERE p.status = 'open')::int AS open,
      count(*) FILTER (WHERE p.status = 'closed')::int AS closed FROM outsource_projects p WHERE ${base}`, params)).rows[0]
    if (q.status !== 'all') where.push(`p.status = ${p(q.status)}`)
    const total = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM outsource_projects p WHERE ${where.join(' AND ')}`, params)).rows[0].n
    const rows = (await db.query<OutsourceProject>(`SELECT ${PROJECT} FROM outsource_projects p
      WHERE ${where.join(' AND ')} ORDER BY p.start_date DESC NULLS LAST, p.created_at DESC, p.id DESC OFFSET ${p(q.offset)} LIMIT ${p(q.limit + 1)}`, params)).rows
    const hasMore = rows.length > q.limit
    const projects = rows.slice(0, q.limit)
    const body: OutsourceProjectList = { projects, total, hasMore, counts }
    res.json(body)
  })

  r.get('/projects/:id', async (req, res) => {
    const id = parse(uuid, req.params.id)
    const project = await readProject(db, id)
    if (!project) throw notFound('That project')
    const items = (await db.query<OutsourceItem>(`SELECT ${ITEM} FROM outsource_items t WHERE t.project_id = $1 AND t.deleted_at IS NULL
      ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'hold' THEN 1 ELSE 2 END, t.created_at, t.id`, [id])).rows
    const body: OutsourceProjectDetail = { project, items }
    res.json(body)
  })

  r.post('/projects', requirePermission(OUTSOURCE_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const body = parse(projectSchema, req.body)
    const project = await withTransaction(db, async (tx) => {
      if (body.submissionId) {
        const done = (await tx.query<{ id: string }>('SELECT id FROM outsource_projects WHERE submission_id = $1', [body.submissionId])).rows[0]
        if (done) return (await readProject(tx, done.id)) ?? null
      }
      const inspector = await inspectorOf(tx, body)
      let id: string
      try {
        id = (await tx.query<{ id: string }>(`INSERT INTO outsource_projects (submission_id, name, supplier, start_date, inspector_id, inspector_name, planned_items,
            estimated_weight_kg, processes, status, notes, created_by_id, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [body.submissionId ?? null, body.name, body.supplier, body.startDate, inspector.id, inspector.name, body.plannedItems, body.estimatedWeightKg,
          OUTSOURCE_PROCESSES.filter((x) => body.processes.includes(x)), body.status, body.notes, user.id, user.name])).rows[0].id
      } catch (e) {
        if (pgCode(e) === PG.UNIQUE_VIOLATION) throw nameTaken(body.name)
        throw e
      }
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'OutsourceProject', entityId: id, item: body.name })
      return (await readProject(tx, id))!
    })
    if (!project) throw notFound('That project')
    res.status(201).json(project)
  })

  r.put('/projects/:id', requirePermission(OUTSOURCE_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.id)
    const body = parse(projectSchema.merge(versioned), req.body)
    const project = await withTransaction(db, async (tx) => {
      if (!(await tx.query('SELECT 1 FROM outsource_projects WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0]) throw notFound('That project')
      const old = (await readProject(tx, id))!
      if (old.version !== body.version) throw new ConflictError(old)
      const inspector = old.inspectorId === body.inspectorId && body.inspectorId ? { id: old.inspectorId, name: old.inspectorName } : await inspectorOf(tx, body)
      const processes = OUTSOURCE_PROCESSES.filter((x) => body.processes.includes(x))
      const before: Record<string, unknown> = projectAudit(old)
      const after: Record<string, unknown> = projectAudit({ ...body, processes, inspectorName: inspector.name })
      onlyChanged(before, after)
      if (!Object.keys(after).length && old.inspectorId === inspector.id) return old
      try {
        await tx.query(`UPDATE outsource_projects SET name = $2, supplier = $3, start_date = $4, inspector_id = $5, inspector_name = $6, planned_items = $7,
            estimated_weight_kg = $8, processes = $9, status = $10, notes = $11, updated_at = now(), updated_by_id = $12, updated_by_name = $13, version = version + 1
          WHERE id = $1`,
        [id, body.name, body.supplier, body.startDate, inspector.id, inspector.name, body.plannedItems, body.estimatedWeightKg, processes, body.status, body.notes, user.id, user.name])
      } catch (e) {
        if (pgCode(e) === PG.UNIQUE_VIOLATION) throw nameTaken(body.name)
        throw e
      }
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'OutsourceProject', entityId: id, item: body.name }, before, after)
      return (await readProject(tx, id))!
    })
    res.json(project)
  })

  r.delete('/projects/:id', requirePermission(OUTSOURCE_PERMISSIONS.manage), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.id)
    await withTransaction(db, async (tx) => {
      const old = (await tx.query<{ name: string }>('SELECT name FROM outsource_projects WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0]
      if (!old) throw notFound('That project')
      await tx.query('UPDATE outsource_projects SET deleted_at = now(), deleted_by_id = $2, version = version + 1 WHERE id = $1', [id, user.id])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'OutsourceProject', entityId: id, item: old.name })
    })
    res.status(204).end()
  })

  // ---- Items ------------------------------------------------------------------------------------------

  r.get('/items/:id', async (req, res) => {
    const id = parse(uuid, req.params.id)
    const item = await readItem(db, id)
    if (!item) throw notFound('That item')
    const body: OutsourceItemDetail = { item, project: (await readProject(db, item.projectId))!, inspections: await readInspections(db, 'i.item_id = $1', [id]) }
    res.json(body)
  })

  r.post('/projects/:id/items', requirePermission(OUTSOURCE_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const projectId = parse(uuid, req.params.id)
    const body = parse(itemSchema, req.body)
    const item = await withTransaction(db, async (tx) => {
      // FOR UPDATE from the start, as the rollup trigger takes it: two items added at once wait in turn, never deadlock on a shared lock.
      const project = (await tx.query<{ name: string }>('SELECT name FROM outsource_projects WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [projectId])).rows[0]
      if (!project) throw notFound('That project')
      if (body.submissionId) {
        const done = (await tx.query<{ id: string }>('SELECT id FROM outsource_items WHERE submission_id = $1', [body.submissionId])).rows[0]
        if (done) return readItem(tx, done.id)
      }
      const id = (await tx.query<{ id: string }>(`INSERT INTO outsource_items (submission_id, project_id, name, drawing_no, drawing_rev, total_qty, status, notes,
          created_by_id, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [body.submissionId ?? null, projectId, body.name, body.drawingNo, body.drawingRev, body.totalQty, body.status, body.notes, user.id, user.name])).rows[0].id
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'OutsourceItem', entityId: id, item: `${project.name}: ${itemLabel(body)}` })
      return readItem(tx, id)
    })
    if (!item) throw notFound('That item')
    res.status(201).json(item)
  })

  r.put('/items/:id', requirePermission(OUTSOURCE_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.id)
    const body = parse(itemSchema.merge(versioned), req.body)
    const item = await withTransaction(db, async (tx) => {
      const locked = (await tx.query<{ project: string }>(`SELECT p.name AS project FROM outsource_items t JOIN outsource_projects p ON p.id = t.project_id AND p.deleted_at IS NULL
        WHERE t.id = $1 AND t.deleted_at IS NULL FOR UPDATE OF t`, [id])).rows[0]
      if (!locked) throw notFound('That item')
      const old = (await readItem(tx, id))!
      if (old.version !== body.version) throw new ConflictError(old)
      const before: Record<string, unknown> = itemAudit(old)
      const after: Record<string, unknown> = itemAudit(body)
      onlyChanged(before, after)
      if (!Object.keys(after).length) return old
      await tx.query(`UPDATE outsource_items SET name = $2, drawing_no = $3, drawing_rev = $4, total_qty = $5, status = $6, notes = $7,
          updated_at = now(), updated_by_id = $8, updated_by_name = $9, version = version + 1 WHERE id = $1`,
      [id, body.name, body.drawingNo, body.drawingRev, body.totalQty, body.status, body.notes, user.id, user.name])
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'OutsourceItem', entityId: id, item: `${locked.project}: ${itemLabel(body)}` }, before, after)
      return (await readItem(tx, id))!
    })
    res.json(item)
  })

  r.delete('/items/:id', requirePermission(OUTSOURCE_PERMISSIONS.manage), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.id)
    await withTransaction(db, async (tx) => {
      const old = (await tx.query<{ project: string; name: string; drawingNo: string; drawingRev: string }>(`SELECT p.name AS project, t.name, t.drawing_no AS "drawingNo",
        t.drawing_rev AS "drawingRev" FROM outsource_items t JOIN outsource_projects p ON p.id = t.project_id WHERE t.id = $1 AND t.deleted_at IS NULL FOR UPDATE OF t`, [id])).rows[0]
      if (!old) throw notFound('That item')
      await tx.query('UPDATE outsource_items SET deleted_at = now(), deleted_by_id = $2, version = version + 1 WHERE id = $1', [id, user.id])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'OutsourceItem', entityId: id, item: `${old.project}: ${itemLabel(old)}` })
    })
    res.status(204).end()
  })

  // ---- Inspection visits ------------------------------------------------------------------------------

  function checked(body: z.infer<typeof inspectionSchema>) {
    const problem = inspectionProblem(body)
    if (problem) throw badRequest(problem)
    return { ...body, concessionBy: body.counts.concession > 0 ? body.concessionBy : '' }
  }

  /** The item a visit goes on, locked so its figures are worked out one save at a time. */
  async function lockedItem(tx: Queryable, itemId: string) {
    const row = (await tx.query<{ projectId: string; project: string; name: string; drawingNo: string; drawingRev: string }>(`SELECT t.project_id AS "projectId",
        p.name AS project, t.name, t.drawing_no AS "drawingNo", t.drawing_rev AS "drawingRev"
      FROM outsource_items t JOIN outsource_projects p ON p.id = t.project_id AND p.deleted_at IS NULL
      WHERE t.id = $1 AND t.deleted_at IS NULL FOR UPDATE OF t`, [itemId])).rows[0]
    if (!row) throw notFound('That item')
    return row
  }

  r.post('/items/:id/inspections', requirePermission(OUTSOURCE_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const itemId = parse(uuid, req.params.id)
    const body = checked(parse(inspectionSchema, req.body))
    if (body.inspectedOn > calendarDay(new Date(), ctx.config.FACTORY_TIMEZONE)) throw badRequest('The visit cannot be dated after today.')
    const visit = await withTransaction(db, async (tx) => {
      const item = await lockedItem(tx, itemId)
      if (body.submissionId) {
        const done = (await tx.query<{ id: string }>('SELECT id FROM outsource_inspections WHERE submission_id = $1', [body.submissionId])).rows[0]
        if (done) return (await readInspections(tx, 'i.id = $1', [done.id]))[0]
      }
      const id = (await tx.query<{ id: string }>(`INSERT INTO outsource_inspections (submission_id, item_id, project_id, inspected_on, process, qty_inspected,
          qty_accepted, qty_rejected, qty_hold, qty_concession, concession_by, notes, created_by_id, created_by_name)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [body.submissionId ?? null, itemId, item.projectId, body.inspectedOn, body.process, body.inspected, body.counts.accepted, body.counts.rejected,
        body.counts.hold, body.counts.concession, body.concessionBy, body.notes, user.id, user.name])).rows[0].id
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'OutsourceInspection', entityId: id,
        item: `${item.project}: ${itemLabel(item)} — ${OUTSOURCE_PROCESS_NAMES[body.process]}, ${body.inspected} inspected` })
      return (await readInspections(tx, 'i.id = $1', [id]))[0]
    })
    if (!visit) throw notFound('That inspection')
    res.status(201).json(visit)
  })

  r.put('/inspections/:id', requirePermission(OUTSOURCE_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.id)
    const body = checked(parse(inspectionSchema.merge(versioned), req.body)) as z.infer<typeof inspectionSchema> & { version: number }
    if (body.inspectedOn > calendarDay(new Date(), ctx.config.FACTORY_TIMEZONE)) throw badRequest('The visit cannot be dated after today.')
    const visit = await withTransaction(db, async (tx) => {
      const itemId = (await tx.query<{ itemId: string }>('SELECT item_id AS "itemId" FROM outsource_inspections WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0]?.itemId
      if (!itemId) throw notFound('That inspection')
      const item = await lockedItem(tx, itemId)
      const old = (await readInspections(tx, 'i.id = $1', [id]))[0]
      if (!old) throw notFound('That inspection')
      if (old.version !== body.version) throw new ConflictError(old)
      const before: Record<string, unknown> = inspectionAudit(old)
      const after: Record<string, unknown> = inspectionAudit(body)
      onlyChanged(before, after)
      if (!Object.keys(after).length) return old
      await tx.query(`UPDATE outsource_inspections SET inspected_on = $2, process = $3, qty_inspected = $4, qty_accepted = $5, qty_rejected = $6, qty_hold = $7,
          qty_concession = $8, concession_by = $9, notes = $10, updated_at = now(), updated_by_id = $11, updated_by_name = $12, version = version + 1 WHERE id = $1`,
      [id, body.inspectedOn, body.process, body.inspected, body.counts.accepted, body.counts.rejected, body.counts.hold, body.counts.concession,
        body.concessionBy, body.notes, user.id, user.name])
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'OutsourceInspection', entityId: id, item: `${item.project}: ${itemLabel(item)}` }, before, after)
      return (await readInspections(tx, 'i.id = $1', [id]))[0]
    })
    res.json(visit)
  })

  r.delete('/inspections/:id', requirePermission(OUTSOURCE_PERMISSIONS.manage), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.id)
    await withTransaction(db, async (tx) => {
      const itemId = (await tx.query<{ itemId: string }>('SELECT item_id AS "itemId" FROM outsource_inspections WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0]?.itemId
      if (!itemId) throw notFound('That inspection')
      const item = await lockedItem(tx, itemId)
      const old = (await tx.query<{ day: string; process: keyof typeof OUTSOURCE_PROCESS_NAMES }>(`SELECT to_char(inspected_on, 'YYYY-MM-DD') AS day, process
        FROM outsource_inspections WHERE id = $1 FOR UPDATE`, [id])).rows[0]
      await tx.query('UPDATE outsource_inspections SET deleted_at = now(), deleted_by_id = $2, version = version + 1 WHERE id = $1', [id, user.id])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'OutsourceInspection', entityId: id,
        item: `${item.project}: ${itemLabel(item)} — ${OUTSOURCE_PROCESS_NAMES[old.process]} on ${old.day}` })
    })
    res.status(204).end()
  })

  // ---- A visit's files and photos -------------------------------------------------------------------------

  r.post('/inspections/:id/files', requirePermission(OUTSOURCE_PERMISSIONS.record), upload.single('file'), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.id)
    const file = req.file
    if (!file) throw badRequest('Attach the file as the "file" field.')
    const type = evidenceType(file.buffer)
    if (!type) throw badRequest('Only PDF files and photos (JPEG, PNG, WebP) are accepted.')
    const visit = (await db.query<{ project: string; name: string; drawingNo: string; drawingRev: string; files: number }>(`SELECT p.name AS project, t.name,
        t.drawing_no AS "drawingNo", t.drawing_rev AS "drawingRev", i.files
      FROM outsource_inspections i JOIN outsource_items t ON t.id = i.item_id AND t.deleted_at IS NULL JOIN outsource_projects p ON p.id = i.project_id AND p.deleted_at IS NULL
      WHERE i.id = $1 AND i.deleted_at IS NULL`, [id])).rows[0]
    if (!visit) throw notFound('That inspection')
    if (visit.files >= OUTSOURCE_MAX_FILES) throw badRequest(`A visit carries ${OUTSOURCE_MAX_FILES} files at most.`)
    const fileId = randomUUID()
    const key = buildOutsourceFileStorageKey(fileId, type)
    const fileName = (file.originalname || (type === 'application/pdf' ? 'file.pdf' : 'photo.jpg')).replace(/[\r\n]/g, ' ').slice(0, 255)
    await ctx.images.put(key, file.buffer, type)
    try {
      const saved = await withTransaction(db, async (tx) => {
        // The visit locked, then its files counted again: two uploads at once cannot both pass the limit.
        const live = (await tx.query(`SELECT 1 FROM outsource_inspections i JOIN outsource_items t ON t.id = i.item_id AND t.deleted_at IS NULL
            JOIN outsource_projects p ON p.id = i.project_id AND p.deleted_at IS NULL
          WHERE i.id = $1 AND i.deleted_at IS NULL FOR UPDATE OF i`, [id])).rowCount
        if (!live) throw notFound('That inspection')
        const { n } = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM outsource_files WHERE inspection_id = $1 AND deleted_at IS NULL', [id])).rows[0]
        if (n >= OUTSOURCE_MAX_FILES) throw badRequest(`A visit carries ${OUTSOURCE_MAX_FILES} files at most.`)
        const row = (await tx.query<OutsourceFile>(`INSERT INTO outsource_files (id, inspection_id, storage_key, driver, file_name, content_type, byte_size, sha256,
            uploaded_by_id, uploaded_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
          RETURNING id, inspection_id AS "inspectionId", file_name AS "fileName", content_type AS "contentType", byte_size AS "byteSize",
            uploaded_by_name AS "uploadedByName", uploaded_at AS "uploadedAt"`,
        [fileId, id, key, ctx.images.driver, fileName, type, file.buffer.length, createHash('sha256').update(file.buffer).digest('hex'), user.id, user.name])).rows[0]
        await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'OutsourceInspection', entityId: id, item: `${visit.project}: ${itemLabel(visit)} — file ${fileName}` })
        return row
      })
      res.status(201).json(saved)
    } catch (e) {
      await ctx.images.remove(key).catch(() => undefined)
      throw e
    }
  })

  r.delete('/files/:fid', requirePermission(OUTSOURCE_PERMISSIONS.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(uuid, req.params.fid)
    await withTransaction(db, async (tx) => {
      const f = (await tx.query<{ inspectionId: string; fileName: string }>(`SELECT f.inspection_id AS "inspectionId", f.file_name AS "fileName" FROM outsource_files f
          JOIN outsource_inspections i ON i.id = f.inspection_id AND i.deleted_at IS NULL
          JOIN outsource_items t ON t.id = i.item_id AND t.deleted_at IS NULL
          JOIN outsource_projects p ON p.id = i.project_id AND p.deleted_at IS NULL
        WHERE f.id = $1 AND f.deleted_at IS NULL FOR UPDATE OF f`, [id])).rows[0]
      if (!f) throw notFound('That file')
      await tx.query('UPDATE outsource_files SET deleted_at = now(), deleted_by_name = $2 WHERE id = $1', [id, user.name])
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'OutsourceInspection', entityId: f.inspectionId, item: `file ${f.fileName}` })
    })
    res.status(204).end()
  })

  r.get('/files/:fid/content', async (req, res) => {
    const id = parse(uuid, req.params.fid)
    const meta = (await db.query<{ storageKey: string; byteSize: number; sha256: string; fileName: string; contentType: string }>(`SELECT f.storage_key AS "storageKey",
        f.byte_size AS "byteSize", f.sha256, f.file_name AS "fileName", f.content_type AS "contentType"
      FROM outsource_files f JOIN outsource_inspections i ON i.id = f.inspection_id AND i.deleted_at IS NULL
        JOIN outsource_items t ON t.id = i.item_id AND t.deleted_at IS NULL
        JOIN outsource_projects p ON p.id = i.project_id AND p.deleted_at IS NULL
      WHERE f.id = $1 AND f.deleted_at IS NULL`, [id])).rows[0]
    if (!meta) throw notFound('That file')
    await sendEvidence(ctx, res, meta, req.headers['if-none-match'])
  })

  return r
}

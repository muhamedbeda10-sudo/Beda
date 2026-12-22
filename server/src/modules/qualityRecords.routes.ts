import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Router } from 'express'
import { z } from 'zod'
import { QUALITY_FORMS, QUALITY_STATUS_LABELS, NCR_TYPE_LABELS, NCR_RESPONSE_DEFAULT_DAYS, NCR_RESPONSE_MAX_DAYS, NCR_SOURCES, NCR_TYPES, COMPLAINT_ISSUES, QUALITY_SECTIONS, QUALITY_STATUSES, emptyQualityData, type QualityKind, type QualityRecord, type QualityRecordData, type QualityRecordList, type QualityRecordOptions, type QualityItem, type QualityItemOptions, type QualityListValue, type QualityOrder, QUALITY_LISTS, type CustomerComplaintData, type NcrData } from '@qc/shared/qualityRecords'
import type { ConcessionMachine } from '@qc/shared/concessions'
import type { AppContext } from '../context'
import { requirePermission, requireUser, userCan, type AuthUser } from '../auth/middleware'
import { auditChanges, auditCreate, auditDelete } from '../audit/service'
import { withTransaction, type Queryable } from '../db/pool'
import { badRequest, ConflictError, duplicate, forbidden, HttpError, notFound } from '../lib/errors'
import { parse } from '../lib/validate'
import { columnFilterClauses, columnOrderBy, columnQuerySchema, columnValues, type SqlColumns } from '../lib/columnFilters'
import { assertImagesUsable } from './images.links'
import { readableImageIds } from './images.routes'
import { complaintDataSchema, ncrDataSchema, qualityDay, qualitySaveSchema } from './qualityRecords.schemas'
import { newPortalToken } from './suppliers.routes'
import { ncrResponseTokenHash } from './ncrResponse.routes'

const SELECT = `q.id, q.kind, q.reference, to_char(q.date, 'YYYY-MM-DD') AS date, q.data, q.form, q.version, q.status,
  q.closed_at AS "closedAt",
  q.created_at AS "createdAt", q.created_by_id AS "createdById", q.created_by_name AS "createdByName",
  q.updated_at AS "updatedAt", q.updated_by_name AS "updatedByName",
  (SELECT jsonb_build_object('id', l.id, 'kind', l.kind, 'reference', l.reference) FROM quality_records l
    WHERE l.id = q.linked_record_id AND l.deleted_at IS NULL) AS "linkedRecord",
  COALESCE((SELECT array_agg(x.image_id ORDER BY x.position) FROM quality_record_images x
    WHERE x.record_id = q.id AND x.removed_at IS NULL AND x.section = ''), '{}') AS "imageIds",
  COALESCE((SELECT jsonb_object_agg(g.section, g.ids) FROM (SELECT x.section, jsonb_agg(x.image_id ORDER BY x.position) AS ids
    FROM quality_record_images x WHERE x.record_id = q.id AND x.removed_at IS NULL AND x.section <> '' GROUP BY x.section) g), '{}') AS "sectionImageIds",
  CASE WHEN q.response_expires_at IS NOT NULL THEN jsonb_build_object('recipient', q.response_recipient, 'expiresAt', q.response_expires_at,
    'expired', q.response_expires_at <= now(), 'openedAt', q.response_opened_at, 'submittedAt', q.response_submitted_at, 'submittedBy', q.response_submitted_by) END AS "responseLink"`
/** A live record, for the assistant's changes (ai/recordEdits.ts). */
export const readQualityRecord = async (q: Queryable, kind: QualityKind, id: string) =>
  (await q.query<QualityRecord>(`SELECT ${SELECT} FROM quality_records q WHERE q.id = $1 AND q.kind = $2 AND q.deleted_at IS NULL`, [id, kind])).rows[0]
const entityOf = (kind: QualityKind) => (kind === 'ncr' ? 'NCR' : 'CustomerComplaint')
const contains = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
const searchSchema = z.object({ q: z.string().trim().max(200).default('') })
/** The register's own filters; Excel's column filters and sort ride along. */
const filterSchema = searchSchema.extend({
  category: z.string().max(200).optional(), factory: z.string().max(120).optional(), from: qualityDay.optional(), to: qualityDay.optional(),
  status: z.enum(QUALITY_STATUSES).optional(), type: z.enum(NCR_TYPES).optional(),
}).merge(columnQuerySchema)
const listSchema = filterSchema.extend({
  offset: z.coerce.number().int().min(0).max(1000000).default(0), limit: z.coerce.number().int().min(1).max(100).default(50),
})
const valuesSchema = filterSchema.extend({ column: z.string().max(60), search: z.string().max(200).optional() })

/** A constant of the code as an SQL literal — never what a person typed: that is always a parameter. */
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`
/** A text field of the form, trimmed. */
const dataText = (field: string) => `COALESCE(btrim(q.data->>${literal(field)}), '')`
/** A list field of the form as its cell reads it: the choices in their order, joined by ", ". */
const listText = (field: string) =>
  `COALESCE(array_to_string(ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(q.data->${literal(field)}) = 'array' THEN q.data->${literal(field)} ELSE '[]'::jsonb END)), ', '), '')`

/** The register's columns as its table shows them: the text a cell reads (what Excel's menu lists, ticks and searches), and what the date sorts by. */
function qualityColumns(kind: QualityKind): SqlColumns {
  const common: SqlColumns = {
    reference: { text: 'q.reference' },
    status: { text: `CASE q.status ${QUALITY_STATUSES.map((s) => `WHEN ${literal(s)} THEN ${literal(QUALITY_STATUS_LABELS[s])}`).join(' ')} ELSE q.status END` },
    date: { text: `to_char(q.date, 'YYYY-MM-DD')`, sort: 'q.date' },
    order: { text: dataText('orderNumber') },
    description: { text: dataText('description') },
  }
  if (kind === 'ncr') {
    // The type as its label (an NCR from before types is internal), then its sources, as the cell shows them.
    const type = `CASE q.data->>'ncrType' WHEN 'external' THEN ${literal(NCR_TYPE_LABELS.external)} ELSE ${literal(NCR_TYPE_LABELS.internal)} END`
    return { ...common, type: { text: `concat_ws(' · ', ${type}, NULLIF(${listText('sources')}, ''))` }, assignedTo: { text: dataText('assignedTo') }, effectiveness: { text: dataText('effectiveness') } }
  }
  return { ...common, product: { text: dataText('productName') }, issues: { text: listText('issues') }, quantity: { text: dataText('quantity') } }
}

/** Keep previous snapshots when doing follow-up work after the ERP or master data changes. */
async function normalise(tx: Queryable, kind: QualityKind, input: unknown, previous?: QualityRecord): Promise<QualityRecordData> {
  if (kind === 'customer-complaint') {
    const d = parse(complaintDataSchema, input)
    const old = previous?.data.kind === kind ? previous.data : null
    if (old && d.orderNumber === old.orderNumber && d.itemCode === old.itemCode && d.productName === old.productName) return { ...d, customer: old.customer }
    const item = await tx.query<{ orderNumber: string; customer: string; productName: string; itemCode: string }>(
      `SELECT btrim(order_number) AS "orderNumber", btrim(customer) AS customer, btrim(item) AS "productName", btrim(item_code) AS "itemCode"
       FROM production_orders WHERE deleted_at IS NULL AND lower(btrim(order_number)) = lower($1)
         AND btrim(item_code) = $2 AND btrim(item) = $3 ORDER BY id LIMIT 1`, [d.orderNumber, d.itemCode, d.productName])
    if (!item.rows[0]) throw badRequest('Choose an item from this order.')
    return { ...d, ...item.rows[0] }
  }
  const d = parse(ncrDataSchema, input)
  const old = previous?.data.kind === 'ncr' ? previous.data : null
  let customer = '', orderNumber = d.orderNumber
  if (orderNumber) {
    if (old?.orderNumber === orderNumber) customer = old.customer
    else {
      const order = await tx.query<QualityOrder>(`SELECT btrim(order_number) AS "orderNumber", btrim(customer) AS customer FROM production_orders
        WHERE deleted_at IS NULL AND lower(btrim(order_number)) = lower($1) ORDER BY id LIMIT 1`, [orderNumber])
      if (!order.rows[0]) throw badRequest('Choose an existing order number.')
      customer = order.rows[0].customer; orderNumber = order.rows[0].orderNumber
    }
  }
  const previousMachines = new Map((old?.machines ?? []).map((m) => [m.id, m]))
  const current = await tx.query<ConcessionMachine>(`SELECT id, code, display_name AS "displayName", btrim(COALESCE(factory, '')) AS factory
    FROM machines WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR SHARE`, [d.machineIds])
  const currentMachines = new Map(current.rows.map((m) => [m.id, m]))
  const machines = d.machineIds.map((id) => previousMachines.get(id) ?? currentMachines.get(id))
  if (machines.some((m) => !m)) throw badRequest('Choose an available machine.')
  const snapshots = machines as ConcessionMachine[]
  if (d.factories.length && snapshots.some((m) => !d.factories.includes(m.factory))) throw badRequest('Choose machines from the selected factories.')
  const knownFactories = await tx.query<{ factory: string }>(`SELECT DISTINCT btrim(factory) AS factory FROM machines WHERE deleted_at IS NULL AND factory IS NOT NULL`)
  const allowed = new Set([...knownFactories.rows.map((m) => m.factory), ...(old?.factories ?? [])])
  if (d.factories.some((f) => !allowed.has(f))) throw badRequest('Choose an existing factory.')
  return { ...d, customer, orderNumber, machines: snapshots }
}

interface PlacedImage { id: string; section: string }

/** The photos of a save, each in its section ('' for those attached before sections); one photo sits in one place. */
function placedImages(kind: QualityKind, body: { imageIds: string[]; sectionImageIds: Record<string, string[]> }): PlacedImage[] {
  const sections: readonly string[] = QUALITY_SECTIONS[kind]
  const out: PlacedImage[] = body.imageIds.map((id) => ({ id, section: '' }))
  for (const [section, ids] of Object.entries(body.sectionImageIds)) {
    if (!sections.includes(section)) throw badRequest('Choose a section of this form for its photos.')
    out.push(...ids.map((id) => ({ id, section })))
  }
  if (new Set(out.map((i) => i.id)).size !== out.length) throw badRequest('A photo can be attached to one section only.')
  return out
}

async function checkImages(tx: Queryable, user: AuthUser, images: PlacedImage[]) {
  const ids = images.map((i) => i.id)
  await assertImagesUsable(tx, ids)
  if ((await readableImageIds(tx, user, ids)).size !== ids.length) throw forbidden('One of these images is not available to you.')
}

async function attachImages(tx: Queryable, recordId: string, images: PlacedImage[]) {
  const ids = images.map((i) => i.id)
  await tx.query('UPDATE quality_record_images SET removed_at = now() WHERE record_id = $1 AND removed_at IS NULL AND NOT (image_id = ANY($2::uuid[]))', [recordId, ids])
  const position = new Map<string, number>()
  for (const image of images) {
    const at = position.get(image.section) ?? 0
    position.set(image.section, at + 1)
    await tx.query(`INSERT INTO quality_record_images (record_id, image_id, position, section) VALUES ($1,$2,$3,$4)
      ON CONFLICT (record_id, image_id) DO UPDATE SET position = EXCLUDED.position, section = EXCLUDED.section, removed_at = NULL`, [recordId, image.id, at, image.section])
  }
}

/** The images of a record as its audit compares them: where each sits. */
const imagesSnapshot = (r: Pick<QualityRecord, 'imageIds' | 'sectionImageIds'>) => ({ imageIds: r.imageIds, ...Object.fromEntries(Object.entries(r.sectionImageIds).filter(([, v]) => v?.length).map(([k, v]) => [`images:${k}`, v])) })

async function nextReference(tx: Queryable, kind: QualityKind, date: string): Promise<string> {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const counter = await tx.query<{ n: number }>(`INSERT INTO quality_record_counters (kind, year, last_number) VALUES ($1,$2,1)
      ON CONFLICT (kind, year) DO UPDATE SET last_number = quality_record_counters.last_number + 1 RETURNING last_number AS n`, [kind, Number(date.slice(0, 4))])
    const reference = `${QUALITY_FORMS[kind].prefix}-${date.slice(0, 4)}-${String(counter.rows[0].n).padStart(6, '0')}`
    if (!(await tx.query('SELECT id FROM quality_records WHERE kind = $1 AND lower(btrim(reference)) = lower($2)', [kind, reference])).rows.length) return reference
  }
  throw badRequest('Enter a report number.')
}

/**
 * A customer complaint raises its external NCR as it is saved: the order, the customer and the complaint's
 * description, raised by whoever saved it; the two point at each other. Returns the NCR's id.
 */
async function raiseExternalNcr(tx: Queryable, user: AuthUser, complaint: { id: string; reference: string; date: string; data: CustomerComplaintData }): Promise<string> {
  const base = emptyQualityData('ncr', complaint.date) as NcrData
  const description = `Customer complaint ${complaint.reference}${complaint.data.productName ? ` — ${complaint.data.productName}` : ''}: ${complaint.data.description}`.slice(0, 4000)
  const data: NcrData = { ...base, ncrType: 'external', orderNumber: complaint.data.orderNumber, customer: complaint.data.customer, raisedBy: user.name.slice(0, 200) || 'Customer complaint', sources: ['Customer complaint'], description }
  const parsed = parse(ncrDataSchema, data)
  const reference = await nextReference(tx, 'ncr', complaint.date)
  const inserted = await tx.query<{ id: string }>(`INSERT INTO quality_records (kind, reference, date, data, form, submission_id, request_hash, linked_record_id,
    created_by_id, created_by_name, updated_by_id, updated_by_name) VALUES ('ncr',$1,$2,$3,$4,gen_random_uuid(),$5,$6,$7,$8,$7,$8) RETURNING id`,
    [reference, complaint.date, JSON.stringify({ ...parsed, customer: data.customer, orderNumber: data.orderNumber, machines: [] }), JSON.stringify(QUALITY_FORMS.ncr.form), `linked:${complaint.id}`, complaint.id, user.id, user.name])
  const id = inserted.rows[0].id
  await tx.query('UPDATE quality_records SET linked_record_id = $2 WHERE id = $1', [complaint.id, id])
  await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'NCR', entityId: id, orderNumber: data.orderNumber })
  await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'CustomerComplaint', entityId: complaint.id, orderNumber: data.orderNumber }, { externalNcr: null }, { externalNcr: reference })
  return id
}

export function qualityRecordsRoutes(ctx: AppContext, kind: QualityKind): Router {
  const r = Router()
  const config = QUALITY_FORMS[kind]
  r.use(requirePermission(config.view))

  r.get('/options', async (_req, res) => {
    const [machines, historical] = await Promise.all([
      kind === 'ncr' ? ctx.db.query<ConcessionMachine>(`SELECT id, code, display_name AS "displayName", btrim(COALESCE(factory, '')) AS factory FROM machines WHERE deleted_at IS NULL ORDER BY factory, display_name, id`) : Promise.resolve({ rows: [] as ConcessionMachine[] }),
      kind === 'ncr' ? ctx.db.query<{ factory: string }>(`SELECT DISTINCT jsonb_array_elements_text(data->'factories') AS factory FROM quality_records WHERE kind = $1 AND deleted_at IS NULL`, [kind]) : Promise.resolve({ rows: [] as { factory: string }[] }),
    ])
    const body: QualityRecordOptions = { machines: machines.rows,
      factories: Array.from(new Set([...machines.rows.map((m) => m.factory), ...historical.rows.map((m) => m.factory)].filter(Boolean))).sort() }
    res.json(body)
  })
  r.get('/orders', async (req, res) => {
    const q = parse(searchSchema, req.query)
    const { rows } = await ctx.db.query<QualityOrder>(`SELECT btrim(order_number) AS "orderNumber", min(btrim(customer)) AS customer FROM production_orders
      WHERE deleted_at IS NULL AND btrim(order_number) <> '' AND order_number ILIKE $1 GROUP BY btrim(order_number) ORDER BY "orderNumber" LIMIT 100`, [contains(q.q)])
    res.json(rows)
  })
  r.get('/items', async (req, res) => {
    const q = parse(searchSchema.extend({ orderNumber: z.string().trim().min(1).max(500) }), req.query)
    const { rows } = await ctx.db.query<QualityItem>(`SELECT DISTINCT btrim(item_code) AS "itemCode", btrim(item) AS item FROM production_orders
      WHERE deleted_at IS NULL AND lower(btrim(order_number)) = lower($1) AND btrim(item) <> '' AND (item ILIKE $2 OR item_code ILIKE $2)
      ORDER BY item, "itemCode" LIMIT 100`, [q.orderNumber, contains(q.q)])
    res.json(rows)
  })
  /** A complaint's dimensions and colours are picked from these: the item's dimensions and the colours the orders carry (the order's first). */
  r.get('/item-options', async (req, res) => {
    const q = parse(z.object({ orderNumber: z.string().trim().max(500).default(''), itemCode: z.string().trim().max(500).default('') }), req.query)
    const [dimensions, colours, fixed] = await Promise.all([
      q.itemCode ? ctx.db.query<{ name: string }>(`SELECT btrim(dimension_name) AS name FROM item_dimension_order
          WHERE deleted_at IS NULL AND lower(item_code) = lower($1) GROUP BY 1 ORDER BY min(sequence), 1 LIMIT 200`, [q.itemCode]) : Promise.resolve({ rows: [] as { name: string }[] }),
      ctx.db.query<{ colour: string }>(`SELECT colour FROM (SELECT btrim(colour) AS colour, bool_or(lower(btrim(order_number)) = lower($1)) AS mine
          FROM production_orders WHERE deleted_at IS NULL AND btrim(colour) <> '' GROUP BY 1) c ORDER BY mine DESC, colour LIMIT 300`, [q.orderNumber]),
      ctx.db.query<{ value: string }>(`SELECT value FROM quality_list_values WHERE list = 'colour' AND deleted_at IS NULL ORDER BY position, lower(value)`),
    ])
    // The factory's colour list once it keeps one; until then, the colours the orders carry.
    const body: QualityItemOptions = { dimensions: dimensions.rows.map((r) => r.name), colours: fixed.rows.length ? fixed.rows.map((r) => r.value) : colours.rows.map((r) => r.colour) }
    res.json(body)
  })
  /**
   * The register's own filters as WHERE clauses over quality_records `q` ($1 the kind); with `columns`, Excel's
   * column filters too (a column's own values leave them to columnValues).
   */
  function listWhere(q: z.infer<typeof filterSchema>, columns = true) {
    if (q.from && q.to && q.from > q.to) throw badRequest('The range ends before it starts.')
    const params: unknown[] = [kind]
    const p = (v: unknown) => `$${params.push(v)}`
    const clauses = ['q.kind = $1', 'q.deleted_at IS NULL']
    if (q.q) clauses.push(`concat_ws(' ', q.reference, q.data->>'orderNumber', q.data->>'customer', q.data->>'description',
      q.data->>'productName', q.data->>'invoiceNumber', q.data->>'raisedBy', q.data->>'assignedTo', q.data->>'contactPerson',
      q.data->>'rootCause', q.data->>'effectivenessDetails', q.data->>'responsiblePerson', q.data->>'correctiveActions', q.data->>'nonComplianceDetails') ILIKE ${p(contains(q.q))}`)
    if (q.category) {
      const values: readonly string[] = kind === 'ncr' ? NCR_SOURCES : COMPLAINT_ISSUES
      if (!values.includes(q.category)) throw badRequest('Choose an existing category.')
      clauses.push(`q.data @> ${p(JSON.stringify({ [kind === 'ncr' ? 'sources' : 'issues']: [q.category] }))}::jsonb`)
    }
    if (q.factory) clauses.push(`q.data @> ${p(JSON.stringify({ factories: [q.factory] }))}::jsonb`)
    if (q.status) clauses.push(`q.status = ${p(q.status)}`)
    if (q.type && kind === 'ncr') clauses.push(`q.data @> ${p(JSON.stringify({ ncrType: q.type }))}::jsonb`)
    if (q.from) clauses.push(`q.date >= ${p(q.from)}::date`)
    if (q.to) clauses.push(`q.date <= ${p(q.to)}::date`)
    if (columns) clauses.push(...columnFilterClauses(qualityColumns(kind), q.cf, p))
    return { clauses, params, p }
  }
  r.get('/', async (req, res) => {
    const q = parse(listSchema, req.query)
    const { clauses, params, p } = listWhere(q)
    const where = clauses.join(' AND ')
    // Newest first; sorted by a column, by it, newest first among equals.
    const orderBy = columnOrderBy(qualityColumns(kind), q.sort, 'q.date DESC, q.created_at DESC, q.id DESC')
    const total = (await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM quality_records q WHERE ${where}`, params)).rows[0].n
    const limit = p(q.limit), offset = p(q.offset)
    const { rows } = await ctx.db.query<QualityRecord>(`SELECT ${SELECT} FROM quality_records q WHERE ${where} ORDER BY ${orderBy} LIMIT ${limit} OFFSET ${offset}`, params)
    const body: QualityRecordList = { records: rows, total, hasMore: q.offset + rows.length < total }
    res.json(body)
  })
  /** One column's values under every other filter, over the whole register, for its Excel menu. */
  r.get('/values', async (req, res) => {
    const q = parse(valuesSchema, req.query)
    const { clauses, params } = listWhere(q, false)
    res.json(await columnValues(ctx.db, { columns: qualityColumns(kind), column: q.column, from: 'FROM quality_records q', where: clauses, params, filters: q.cf, search: q.search }))
  })
  r.get('/:id', async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id)
    const { rows } = await ctx.db.query<QualityRecord>(`SELECT ${SELECT} FROM quality_records q WHERE q.id = $1 AND q.kind = $2 AND q.deleted_at IS NULL`, [id, kind])
    if (!rows[0]) throw notFound(config.singular)
    res.json(rows[0])
  })
  r.post('/', requirePermission(config.record), async (req, res) => {
    const user = requireUser(req)
    const body = parse(qualitySaveSchema.extend({ submissionId: z.string().uuid() }), req.body)
    const rawData = kind === 'ncr' ? parse(ncrDataSchema, body.data) : parse(complaintDataSchema, body.data)
    const images = placedImages(kind, body)
    const hash = createHash('sha256').update(JSON.stringify({ ...body, data: rawData })).digest('hex')
    const result = await withTransaction(ctx.db, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [body.submissionId])
      const prior = (await tx.query<QualityRecord & { hash: string }>(`SELECT ${SELECT}, q.request_hash AS hash FROM quality_records q WHERE q.submission_id = $1`, [body.submissionId])).rows[0]
      if (prior) {
        if (prior.createdById !== user.id || prior.hash !== hash || prior.kind !== kind) throw new HttpError(409, 'conflict', 'This submission was already saved with different values.')
        if (!(await tx.query('SELECT id FROM quality_records WHERE id = $1 AND deleted_at IS NULL', [prior.id])).rows.length) throw notFound(config.singular)
        const { hash: _hash, ...record } = prior
        return { record, created: false }
      }
      const data = await normalise(tx, kind, rawData)
      await checkImages(tx, user, images)
      const reference = body.reference || await nextReference(tx, kind, body.date)
      const inserted = await tx.query<{ id: string }>(`INSERT INTO quality_records (kind, reference, date, data, form, submission_id, request_hash, status, closed_at,
        created_by_id, created_by_name, updated_by_id, updated_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CASE WHEN $8 = 'closed' THEN now() END,$9,$10,$9,$10) RETURNING id`,
        [kind, reference, body.date, JSON.stringify(data), JSON.stringify(config.form), body.submissionId, hash, body.status, user.id, user.name])
      const id = inserted.rows[0].id
      await attachImages(tx, id, images)
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: entityOf(kind), entityId: id, orderNumber: data.orderNumber, item: kind === 'customer-complaint' ? (data as { productName: string }).productName : undefined })
      if (data.kind === 'customer-complaint') await raiseExternalNcr(tx, user, { id, reference, date: body.date, data })
      const record = (await tx.query<QualityRecord>(`SELECT ${SELECT} FROM quality_records q WHERE q.id = $1`, [id])).rows[0]
      return { record, created: true }
    })
    res.status(result.created ? 201 : 200).json(result.record)
  })
  r.put('/:id', requirePermission(config.record), async (req, res) => {
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const body = parse(qualitySaveSchema.extend({ version: z.number().int().min(0) }), req.body)
    const images = placedImages(kind, body)
    const record = await withTransaction(ctx.db, async (tx) => {
      const found = (await tx.query<QualityRecord & { linkedId: string | null }>(`SELECT ${SELECT}, q.linked_record_id AS "linkedId" FROM quality_records q WHERE q.id = $1 AND q.kind = $2 AND q.deleted_at IS NULL FOR UPDATE`, [id, kind])).rows[0]
      if (!found) throw notFound(config.singular)
      const { linkedId, ...old } = found
      if (old.version !== body.version) throw new ConflictError(old)
      const data = await normalise(tx, kind, body.data, old)
      await checkImages(tx, user, images)
      const reference = body.reference || old.reference
      const before: Record<string, unknown> = { ...old.data, reference: old.reference, date: old.date, status: old.status, ...imagesSnapshot(old) }
      const after: Record<string, unknown> = { ...data, reference, date: body.date, status: body.status, ...imagesSnapshot({ imageIds: images.filter((i) => !i.section).map((i) => i.id), sectionImageIds: Object.fromEntries(QUALITY_SECTIONS[kind].map((sec) => [sec, images.filter((i) => i.section === sec).map((i) => i.id)])) }) }
      for (const key of Object.keys(before)) if (!(key in after)) after[key] = []
      // JSONB does not retain object-key order. Equal action objects must
      // not become an audited correction merely because their keys moved.
      // A field the record was saved without (added to the form since) is no change while it stays blank.
      const blank = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
      for (const key of Object.keys(after)) if (isDeepStrictEqual(before[key], after[key]) || (blank(before[key]) && blank(after[key]))) { delete before[key]; delete after[key] }
      const changes = await auditChanges(tx, { userId: user.id, userName: user.name, entity: entityOf(kind), entityId: id, orderNumber: data.orderNumber }, before, after)
      if (changes) {
        await tx.query(`UPDATE quality_records SET reference = $2, date = $3, data = $4, updated_at = now(), updated_by_id = $5,
          updated_by_name = $6, version = version + 1, status = $7,
          closed_at = CASE WHEN $7 = 'closed' THEN COALESCE(closed_at, now()) END WHERE id = $1`, [id, reference, body.date, JSON.stringify(data), user.id, user.name, body.status])
        await attachImages(tx, id, images)
      }
      // A complaint saved without its NCR (recorded before they were tied) raises it now.
      // (Not one whose NCR was deleted on purpose.)
      if (data.kind === 'customer-complaint' && !linkedId) await raiseExternalNcr(tx, user, { id, reference, date: body.date, data })
      return (await tx.query<QualityRecord>(`SELECT ${SELECT} FROM quality_records q WHERE q.id = $1`, [id])).rows[0]
    })
    res.json(record)
  })
  /**
   * §29 — a link for the person responsible to answer an NCR without an account (as a supplier answers its
   * pre-assessment): shown this once, kept as its fingerprint only; a new one replaces the old.
   */
  r.post('/:id/response-link', requirePermission(config.record), async (req, res) => {
    if (kind !== 'ncr') throw notFound('That link')
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const body = parse(z.object({ version: z.number().int().min(0), days: z.number().int().min(1).max(NCR_RESPONSE_MAX_DAYS).default(NCR_RESPONSE_DEFAULT_DAYS), recipient: z.string().trim().max(200).default('') }), req.body)
    const out = await withTransaction(ctx.db, async (tx) => {
      const old = (await tx.query<QualityRecord>(`SELECT ${SELECT} FROM quality_records q WHERE q.id = $1 AND q.kind = 'ncr' AND q.deleted_at IS NULL FOR UPDATE`, [id])).rows[0]
      if (!old) throw notFound(config.singular)
      if (old.version !== body.version) throw new ConflictError(old)
      if (old.status === 'closed') throw badRequest('This NCR is closed: reopen it to ask for a response.')
      const token = newPortalToken()
      await tx.query(`UPDATE quality_records SET response_token_hash = $2, response_expires_at = now() + make_interval(days => $3), response_recipient = $4,
        response_sent_by_id = $5, response_opened_at = NULL, response_submitted_at = NULL, response_submitted_by = '', version = version + 1 WHERE id = $1`,
        [id, ncrResponseTokenHash(token), body.days, body.recipient, user.id])
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'NCR', entityId: id, orderNumber: old.data.orderNumber || undefined },
        { responseLink: old.responseLink ? `to ${old.responseLink.recipient || '—'}` : '' }, { responseLink: `new link to ${body.recipient || '—'}, ${body.days} days` })
      return { record: (await tx.query<QualityRecord>(`SELECT ${SELECT} FROM quality_records q WHERE q.id = $1`, [id])).rows[0], token }
    })
    res.json(out)
  })
  /** The link stops working (the NCR keeps what was answered). */
  r.delete('/:id/response-link', requirePermission(config.record), async (req, res) => {
    if (kind !== 'ncr') throw notFound('That link')
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const record = await withTransaction(ctx.db, async (tx) => {
      const old = (await tx.query<QualityRecord>(`SELECT ${SELECT} FROM quality_records q WHERE q.id = $1 AND q.kind = 'ncr' AND q.deleted_at IS NULL FOR UPDATE`, [id])).rows[0]
      if (!old) throw notFound(config.singular)
      if (old.responseLink && !old.responseLink.expired) {
        await tx.query('UPDATE quality_records SET response_token_hash = NULL, response_expires_at = LEAST(response_expires_at, now()), version = version + 1 WHERE id = $1', [id])
        await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'NCR', entityId: id }, { responseLink: 'open' }, { responseLink: 'withdrawn' })
      }
      return (await tx.query<QualityRecord>(`SELECT ${SELECT} FROM quality_records q WHERE q.id = $1`, [id])).rows[0]
    })
    res.json(record)
  })
  /**
   * Deleting one (soft, as everywhere: it stays in the audit log). With `withLinked`, the record tied to
   * it goes too — a complaint's external NCR — when the person may delete that kind as well.
   */
  r.delete('/:id', requirePermission(kind === 'ncr' ? 'delete-ncr' : 'delete-customer-complaint'), async (req, res) => {
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    const q = parse(z.object({ version: z.coerce.number().int().min(0), withLinked: z.enum(['true', 'false']).default('false') }), req.query)
    const deleted = await withTransaction(ctx.db, async (tx) => {
      const old = (await tx.query<QualityRecord & { linkedId: string | null }>(`SELECT ${SELECT}, q.linked_record_id AS "linkedId" FROM quality_records q WHERE q.id = $1 AND q.kind = $2 AND q.deleted_at IS NULL FOR UPDATE`, [id, kind])).rows[0]
      if (!old) throw notFound(config.singular)
      if (old.version !== q.version) throw new ConflictError(old)
      const ids = [id]
      if (q.withLinked === 'true' && old.linkedRecord) {
        if (!userCan(user, old.linkedRecord.kind === 'ncr' ? 'delete-ncr' : 'delete-customer-complaint')) throw forbidden(`You may not delete ${old.linkedRecord.reference}.`)
        const linked = (await tx.query(`SELECT id FROM quality_records WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [old.linkedRecord.id])).rows[0]
        if (linked) ids.push(old.linkedRecord.id)
      }
      for (const target of ids) {
        const row = (await tx.query<{ kind: QualityKind; orderNumber: string }>(`UPDATE quality_records SET deleted_at = now(), deleted_by_id = $2, version = version + 1
          WHERE id = $1 RETURNING kind, data->>'orderNumber' AS "orderNumber"`, [target, user.id])).rows[0]
        await auditDelete(tx, { userId: user.id, userName: user.name, entity: entityOf(row.kind), entityId: target, orderNumber: row.orderNumber || undefined })
      }
      return ids
    })
    res.json({ deleted })
  })
  return r
}

/** The lists the quality forms pick from (Configuration → Complaint colours): read by anyone signed in, kept by configuration. */
export function qualityListsRoutes(ctx: AppContext): Router {
  const r = Router()
  r.get('/', async (_req, res) => {
    const { rows } = await ctx.db.query<QualityListValue>(`SELECT id, list, value, position FROM quality_list_values WHERE deleted_at IS NULL ORDER BY list, position, lower(value)`)
    res.json(rows)
  })
  r.post('/', requirePermission('manage-configuration'), async (req, res) => {
    const user = requireUser(req)
    const v = parse(z.object({ list: z.enum(QUALITY_LISTS), value: z.string().trim().min(1).max(120) }), req.body)
    const row = await withTransaction(ctx.db, async (tx) => {
      const inserted = await tx.query<QualityListValue>(`INSERT INTO quality_list_values (list, value, position)
        VALUES ($1, $2, COALESCE((SELECT max(position) + 1 FROM quality_list_values WHERE list = $1 AND deleted_at IS NULL), 1))
        ON CONFLICT DO NOTHING RETURNING id, list, value, position`, [v.list, v.value])
      if (!inserted.rows[0]) throw duplicate(`${v.value} is already on the list.`)
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'QualityList', entityId: inserted.rows[0].id, item: `${v.list}: ${v.value}` })
      return inserted.rows[0]
    })
    res.status(201).json(row)
  })
  r.delete('/:id', requirePermission('manage-configuration'), async (req, res) => {
    const user = requireUser(req)
    const id = parse(z.string().uuid(), req.params.id)
    await withTransaction(ctx.db, async (tx) => {
      const old = (await tx.query<{ list: string; value: string }>('UPDATE quality_list_values SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING list, value', [id])).rows[0]
      if (!old) throw notFound('List value')
      await auditDelete(tx, { userId: user.id, userName: user.name, entity: 'QualityList', entityId: id, item: `${old.list}: ${old.value}` })
    })
    res.status(204).end()
  })
  return r
}

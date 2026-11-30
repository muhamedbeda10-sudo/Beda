// ============================================================================
// §7.7.2 — the order sheet's change history (migration 0104). Every upload of
// the order sheet, every Access sync run and every "Remove all current order
// lines" is a batch; what it did to each line — added, changed field by
// field, removed, or left out of a full upload — is written as it happens.
//
// The history only reads the order lines: it takes each line as it was
// before the import writes it and as it is after, and compares the two by
// value (shared/orderChanges.ts), so what it records is exactly what the
// import did. It never stops an import: each of its steps runs in a
// savepoint of the import's transaction, and a step that fails is undone
// alone, logged, and the import carries on as it would have without it.
// ============================================================================

import { diffOrderLine, linesLeftOut, type OrderChangeType, type OrderFieldValue } from '@qc/shared/orderChanges'
import { ORDER_UPLOAD_SUMMARY_MAX, type OrderChangeBatch, type OrderChangeRow, type OrderImportBatchFinishResponse, type OrderImportSource } from '@qc/shared/orderChangesApi'
import { STOCK_ORDER_NUMBER } from '@qc/shared/rules'
import type { Queryable } from '../db/pool'
import { detailSelect } from './orderDetails'

/**
 * Run one step of the history in a savepoint of the import's transaction. A failure undoes the step's own writes
 * only, is logged, and gives null: the import goes on as if the history were not there. Never throws.
 */
export async function safely<T>(tx: Queryable, step: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    await tx.query('SAVEPOINT order_history')
  } catch (e) {
    console.error(`[order history] ${step}: could not start; the import goes on without it`, e)
    return null
  }
  try {
    const out = await fn()
    await tx.query('RELEASE SAVEPOINT order_history')
    return out
  } catch (e) {
    console.error(`[order history] ${step} failed; the import goes on without it`, e)
    try {
      await tx.query('ROLLBACK TO SAVEPOINT order_history')
      await tx.query('RELEASE SAVEPOINT order_history')
    } catch (undo) {
      console.error('[order history] the failed step could not be undone', undo)
    }
    return null
  }
}

// ---- A line as stored --------------------------------------------------------

/** Each core field the history follows and its column in production_orders (the ERP details come from orderDetails). */
const CORE_COLUMNS: Readonly<Record<string, string>> = {
  orderNumber: 'order_number',
  itemCode: 'item_code',
  item: 'item',
  workCenterCode: 'work_center_code',
  requiredQty: 'required_qty',
  finishedQty: 'finished_qty',
  drawing: 'drawing',
  drawingAlt: 'drawing_alt',
  material: 'material',
  customer: 'customer',
  type: 'type',
  colour: 'colour',
  erpStatus: 'erp_status',
  date: 'order_date',
  expectedGrade: 'expected_grade',
  issue: 'issue',
}

/** A line's values by field key: every field of ORDER_HISTORY_FIELDS (a day as YYYY-MM-DD, a moment as an ISO instant). */
export const LINE_VALUES_SELECT = `${Object.entries(CORE_COLUMNS)
  .map(([key, column]) => `p.${column} AS "${key}"`)
  .join(', ')}, ${detailSelect('p')}`

const LINE_SELECT = `p.id AS "_id", lower(p.line_key) AS "_key", p.line_key AS "_lineKey", (p.deleted_at IS NOT NULL) AS "_deleted", ${LINE_VALUES_SELECT}`

export interface StoredLine {
  id: string
  lineKey: string
  deleted: boolean
  values: Record<string, OrderFieldValue>
}

/** The stored lines of these keys (lower case), by key. */
export async function readLines(q: Queryable, keys: readonly string[]): Promise<Map<string, StoredLine>> {
  const out = new Map<string, StoredLine>()
  if (keys.length === 0) return out
  const { rows } = await q.query<Record<string, OrderFieldValue> & { _id: string; _key: string; _lineKey: string; _deleted: boolean }>(
    `SELECT ${LINE_SELECT} FROM production_orders p WHERE lower(p.line_key) = ANY($1::text[])`,
    [keys],
  )
  for (const row of rows) {
    const { _id, _key, _lineKey, _deleted, ...values } = row
    out.set(_key, { id: _id, lineKey: _lineKey, deleted: _deleted, values })
  }
  return out
}

// ---- Writing the history -----------------------------------------------------

interface HistoryEntry {
  orderId: string | null
  lineKey: string
  orderNumber: string | null
  workCenterCode: string | null
  itemCode: string | null
  type: OrderChangeType
  field?: string | null
  oldValue?: string | null
  newValue?: string | null
  note?: string | null
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

/** How a line is named in its history rows. */
function named(line: { id: string; lineKey: string; values: Record<string, OrderFieldValue> }): Omit<HistoryEntry, 'type'> {
  return {
    orderId: line.id,
    lineKey: line.lineKey,
    orderNumber: text(line.values.orderNumber),
    workCenterCode: text(line.values.workCenterCode),
    itemCode: text(line.values.itemCode),
  }
}

export interface NamedLine {
  id: string
  lineKey: string
  orderNumber: string | null
  workCenterCode: string | null
  itemCode: string | null
}

/** How a line read by its columns is named in its history rows. */
const lineNamed = (l: NamedLine): Omit<HistoryEntry, 'type'> => ({
  orderId: l.id,
  lineKey: l.lineKey,
  orderNumber: text(l.orderNumber),
  workCenterCode: text(l.workCenterCode),
  itemCode: text(l.itemCode),
})

/** History rows, written in slices so one statement never carries an unbounded payload. */
async function writeEntries(q: Queryable, batchId: string, entries: readonly HistoryEntry[]): Promise<void> {
  for (let i = 0; i < entries.length; i += 5000) {
    const slice = entries.slice(i, i + 5000).map((e) => ({
      order_id: e.orderId,
      line_key: e.lineKey,
      order_number: e.orderNumber,
      work_center_code: e.workCenterCode,
      item_code: e.itemCode,
      change_type: e.type,
      field: e.field ?? null,
      old_value: e.oldValue ?? null,
      new_value: e.newValue ?? null,
      note: e.note ?? null,
    }))
    await q.query(
      `INSERT INTO order_change_history (batch_id, order_id, line_key, order_number, work_center_code, item_code, change_type, field, old_value, new_value, note)
       SELECT $1, x.order_id, x.line_key, x.order_number, x.work_center_code, x.item_code, x.change_type, x.field, x.old_value, x.new_value, x.note
         FROM jsonb_to_recordset($2::jsonb) AS x(order_id uuid, line_key text, order_number text, work_center_code text, item_code text,
                                                 change_type text, field text, old_value text, new_value text, note text)`,
      [batchId, JSON.stringify(slice)],
    )
  }
}

/** The latest kind of history row of each of these lines (keys in lower case). */
async function latestTypes(q: Queryable, keys: readonly string[]): Promise<Map<string, OrderChangeType>> {
  if (keys.length === 0) return new Map()
  const { rows } = await q.query<{ key: string; type: OrderChangeType }>(
    `SELECT k.key, h.change_type AS type
       FROM unnest($1::text[]) AS k(key)
       JOIN LATERAL (SELECT change_type FROM order_change_history WHERE lower(line_key) = k.key ORDER BY id DESC LIMIT 1) h ON true`,
    [keys],
  )
  return new Map(rows.map((r) => [r.key, r.type]))
}

const BACK_AFTER_REMOVED = 'Back in the sheet: the line had been removed.'
const BACK_AFTER_MISSING = 'Back in the sheet: an earlier upload had left it out.'

/**
 * What one import batch did to its lines: `before` is each line as it was before the upsert (read with readLines), and
 * the lines are read again now. A line that was not there is added; one marked deleted that is current again is added
 * back, as is one an earlier upload had left out; each field that differs by value is a change. Unchanged lines give
 * nothing. The batch's counts move on with it.
 */
export async function recordUpsert(q: Queryable, batchId: string, before: ReadonlyMap<string, StoredLine>, keys: readonly string[], rowsSent: number): Promise<void> {
  const after = await readLines(q, keys)
  const last = await latestTypes(q, keys)
  const entries: HistoryEntry[] = []
  let added = 0
  let changed = 0
  let fieldChanges = 0
  for (const [key, now] of after) {
    const was = before.get(key)
    const who = named(now)
    if (!was) {
      entries.push({ ...who, type: 'added' })
      added++
      continue
    }
    if (was.deleted && !now.deleted) {
      entries.push({ ...who, type: 'added', note: BACK_AFTER_REMOVED })
      added++
    } else if (!now.deleted && last.get(key) === 'missing') {
      entries.push({ ...who, type: 'added', note: BACK_AFTER_MISSING })
      added++
    }
    const changes = diffOrderLine(was.values, now.values)
    if (changes.length > 0) {
      changed++
      fieldChanges += changes.length
      for (const c of changes) entries.push({ ...who, type: 'changed', field: c.field, oldValue: c.oldValue, newValue: c.newValue })
    }
  }
  await writeEntries(q, batchId, entries)
  await q.query(
    `UPDATE order_import_batches SET rows_sent = rows_sent + $2, added = added + $3, changed = changed + $4, field_changes = field_changes + $5 WHERE id = $1`,
    [batchId, rowsSent, added, changed, fieldChanges],
  )
}

/** Lines that left the sheet (retired by a sync, or all removed at once), each a 'removed' row of the batch. */
export async function recordRemoved(
  q: Queryable,
  batchId: string,
  lines: readonly NamedLine[],
  note: string,
): Promise<void> {
  await writeEntries(
    q,
    batchId,
    lines.map((l) => ({ ...lineNamed(l), type: 'removed' as const, note })),
  )
  await q.query(`UPDATE order_import_batches SET removed = removed + $2 WHERE id = $1`, [batchId, lines.length])
}

// ---- Batches -----------------------------------------------------------------

export interface FileBatchRef {
  id: string
  fileName?: string
  fileRows?: number
}

/**
 * The batch of a file upload: the one the browser named for this file (its several requests share it), started on its
 * first request. A batch that is not this person's, or no batch named (an older page), gets a batch of its own request.
 */
export async function openFileBatch(q: Queryable, user: { id: string; name: string }, ref: FileBatchRef | undefined): Promise<string> {
  if (ref) {
    await q.query(
      `INSERT INTO order_import_batches (id, source, user_id, user_name, file_name, rows_in_file) VALUES ($1, 'file', $2, $3, $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      [ref.id, user.id, user.name, ref.fileName ?? null, ref.fileRows ?? null],
    )
    const { rows } = await q.query<{ userId: string | null; source: string; finished: boolean }>(
      `SELECT user_id AS "userId", source, finished_at IS NOT NULL AS finished FROM order_import_batches WHERE id = $1`,
      [ref.id],
    )
    if (rows[0] && rows[0].userId === user.id && rows[0].source === 'file' && !rows[0].finished) return ref.id
  }
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO order_import_batches (source, user_id, user_name, file_name, rows_in_file, finished_at) VALUES ('file', $1, $2, $3, $4, now()) RETURNING id`,
    [user.id, user.name, ref?.fileName ?? null, ref?.fileRows ?? null],
  )
  return rows[0].id
}

/** The batch of an Access sync run, started with the run's first rows (or at its finish, if none came). */
export async function openSyncBatch(q: Queryable, runId: string, caller: { name: string; createdById: string }): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO order_import_batches (source, user_id, user_name, file_name, sync_run_id, started_at)
     SELECT 'sync', $2, $3, NULLIF(btrim(r.source), ''), r.id, r.started_at FROM order_sync_runs r WHERE r.id = $1
     ON CONFLICT (sync_run_id) DO UPDATE SET sync_run_id = EXCLUDED.sync_run_id
     RETURNING id`,
    [runId, caller.createdById, `Access sync (${caller.name})`],
  )
  return rows[0].id
}

/** "Remove all current order lines": a batch of its own, each line it marked deleted a 'removed' row. */
export async function recordClear(
  q: Queryable,
  user: { id: string; name: string },
  lines: readonly NamedLine[],
): Promise<void> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO order_import_batches (source, user_id, user_name, finished_at, note) VALUES ('clear', $1, $2, now(), $3) RETURNING id`,
    [user.id, user.name, 'Remove all current order lines, before a fresh import.'],
  )
  await recordRemoved(q, rows[0].id, lines, 'Removed with "Remove all current order lines".')
}

/** A batch's line, as the change list shows it. */
export const BATCH_SELECT = `b.id, b.source, b.started_at AS "startedAt", b.finished_at AS "finishedAt", b.user_name AS "userName",
  b.file_name AS "fileName", b.rows_in_file AS "rowsInFile", b.rows_sent AS "rowsSent", b.added, b.changed, b.removed, b.missing,
  b.field_changes AS "fieldChanges", b.missing_not_listed AS "missingNotListed", b.note`

/**
 * A file upload is over: the browser sends every Order ID the file carried (its rows that changed nothing, and those
 * that could not be read, included). A current line it did not carry is left out ('missing'; the line is kept, as an
 * upload never removes one) — unless more than half the current lines are left out, when the file plainly was not the
 * whole sheet and they are counted, not listed. A line an earlier upload had left out and this one carries again is
 * added back. A line already listed as left out is not listed again. Done once: a second call gives the batch as it is.
 */
export async function finishFileBatch(q: Queryable, batchId: string, keys: readonly string[], fileRows: number | undefined): Promise<OrderChangeBatch> {
  const { rows: open } = await q.query<{ finished: boolean }>(`SELECT finished_at IS NOT NULL AS finished FROM order_import_batches WHERE id = $1 FOR UPDATE`, [batchId])
  if (open[0] && !open[0].finished) {
    const wanted = Array.from(new Set(keys.map((k) => k.trim().toLowerCase()).filter((k) => k !== '')))
    // Lines the file carries again after an earlier upload left them out.
    const { rows: back } = await q.query<NamedLine>(
      `SELECT p.id, p.line_key AS "lineKey", p.order_number AS "orderNumber", p.work_center_code AS "workCenterCode", p.item_code AS "itemCode"
         FROM unnest($1::text[]) AS k(key)
         JOIN production_orders p ON lower(p.line_key) = k.key AND p.deleted_at IS NULL
         JOIN LATERAL (SELECT change_type FROM order_change_history h WHERE lower(h.line_key) = k.key ORDER BY h.id DESC LIMIT 1) h ON true
        WHERE h.change_type = 'missing'`,
      [wanted],
    )
    // Current lines the file did not carry (the make-to-stock STOCK lines are the app's own, never in the sheet).
    const { rows: current } = await q.query<NamedLine & { key: string; alreadyLeftOut: boolean }>(
      `SELECT p.id, lower(p.line_key) AS key, p.line_key AS "lineKey", p.order_number AS "orderNumber",
              p.work_center_code AS "workCenterCode", p.item_code AS "itemCode",
              COALESCE(h.change_type = 'missing', false) AS "alreadyLeftOut"
         FROM production_orders p
         LEFT JOIN LATERAL (SELECT change_type FROM order_change_history h WHERE lower(h.line_key) = lower(p.line_key) ORDER BY h.id DESC LIMIT 1) h ON true
        WHERE p.deleted_at IS NULL AND upper(btrim(p.order_number)) <> $1`,
      [STOCK_ORDER_NUMBER],
    )
    const left = linesLeftOut(current, wanted)
    const note =
      left.notListed > 0
        ? `${left.notListed} of ${current.length} current lines were not in the file: more than half, so the file was taken as part of the sheet and they are not listed.`
        : null
    await writeEntries(
      q,
      batchId,
      left.list.map((l) => ({ ...lineNamed(l), type: 'missing' as const, note: 'Not in the uploaded file; the line is kept.' })),
    )
    const missing = left.list.length
    const notListed = left.notListed
    await writeEntries(
      q,
      batchId,
      back.map((l) => ({ ...lineNamed(l), type: 'added' as const, note: BACK_AFTER_MISSING })),
    )
    await q.query(
      `UPDATE order_import_batches
          SET finished_at = now(), rows_in_file = COALESCE($2, rows_in_file), added = added + $3, missing = missing + $4,
              missing_not_listed = $5, note = COALESCE($6, note)
        WHERE id = $1`,
      [batchId, fileRows ?? null, back.length, missing, notListed, note],
    )
  }
  const { rows } = await q.query<OrderChangeBatch>(`SELECT ${BATCH_SELECT} FROM order_import_batches b WHERE b.id = $1`, [batchId])
  return rows[0]
}

// ---- Reading the history -----------------------------------------------------

/** A history row as the API gives it (`h` the history, `b` its batch). */
const CHANGE_SELECT = `h.id, h.batch_id AS "batchId", h.at, b.source, b.user_name AS "userName", b.file_name AS "fileName", h.order_id AS "orderId",
            h.line_key AS "lineKey", h.order_number AS "orderNumber", h.work_center_code AS "workCenterCode", h.item_code AS "itemCode",
            h.change_type AS type, h.field, h.old_value AS "oldValue", h.new_value AS "newValue", h.note`

/**
 * One upload's changes for the summary shown when it ends: the material changes first, then the other fields, then the
 * lines added, removed and left out — each by order and line. At most ORDER_UPLOAD_SUMMARY_MAX; the rest are in
 * Planning → Changes.
 */
export async function uploadSummary(q: Queryable, batch: OrderChangeBatch): Promise<OrderImportBatchFinishResponse> {
  const { rows } = await q.query<OrderChangeRow>(
    `SELECT ${CHANGE_SELECT}
       FROM order_change_history h
       JOIN order_import_batches b ON b.id = h.batch_id
      WHERE h.batch_id = $1
      ORDER BY CASE WHEN h.field = 'material' THEN 0 WHEN h.change_type = 'changed' THEN 1 WHEN h.change_type = 'added' THEN 2
                    WHEN h.change_type = 'removed' THEN 3 ELSE 4 END,
               lower(h.order_number), lower(h.line_key), h.id
      LIMIT $2`,
    [batch.id, ORDER_UPLOAD_SUMMARY_MAX + 1],
  )
  const { rows: count } = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM order_change_history WHERE batch_id = $1 AND field = 'material'`,
    [batch.id],
  )
  return { batch, changes: rows.slice(0, ORDER_UPLOAD_SUMMARY_MAX), more: rows.length > ORDER_UPLOAD_SUMMARY_MAX, materialChanges: count[0]?.n ?? 0 }
}

export interface BatchFilter {
  /** One batch only (the one opened). */
  id?: string
  from?: string
  to?: string
  source?: OrderImportSource
  /** Batches that changed nothing too (a sync run every quarter of an hour mostly changes nothing). */
  all?: boolean
  limit: number
  offset: number
}

/** A factory day's start, and its end (the next day's start), as UTC instants in SQL: `param` is the day, `tz` the factory's zone. */
const zone = (tz: string) => `'${tz.replace(/'/g, "''")}'`
const dayStart = (param: string, tz: string) => `(${param}::date::timestamp AT TIME ZONE ${zone(tz)})`
const dayEnd = (param: string, tz: string) => `((${param}::date + 1)::timestamp AT TIME ZONE ${zone(tz)})`

export async function listBatches(q: Queryable, tz: string, f: BatchFilter): Promise<{ batches: OrderChangeBatch[]; more: boolean }> {
  const where: string[] = []
  const params: unknown[] = []
  const add = (v: unknown) => {
    params.push(v)
    return `$${params.length}`
  }
  if (f.id) where.push(`b.id = ${add(f.id)}`)
  if (f.from) where.push(`b.started_at >= ${dayStart(add(f.from), tz)}`)
  if (f.to) where.push(`b.started_at < ${dayEnd(add(f.to), tz)}`)
  if (f.source) where.push(`b.source = ${add(f.source)}`)
  if (!f.all) where.push(`(b.added + b.changed + b.removed + b.missing + b.missing_not_listed) > 0`)
  const { rows } = await q.query<OrderChangeBatch>(
    `SELECT ${BATCH_SELECT} FROM order_import_batches b
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY b.started_at DESC, b.id
      LIMIT ${add(f.limit + 1)} OFFSET ${add(f.offset)}`,
    params,
  )
  return { batches: rows.slice(0, f.limit), more: rows.length > f.limit }
}

export interface ChangeFilter {
  batchId?: string
  /** The start of an order number or an Order ID. */
  search?: string
  /** One order, or one line, exactly. */
  orderNumber?: string
  lineKey?: string
  orderId?: string
  field?: string
  workCenter?: string
  type?: OrderChangeType
  from?: string
  to?: string
  limit: number
  offset: number
}

/** A LIKE pattern matching values that start with `term`, wildcards escaped. */
const likePrefix = (term: string) => `${term.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`

export async function listChanges(q: Queryable, tz: string, f: ChangeFilter): Promise<{ changes: OrderChangeRow[]; more: boolean }> {
  const where: string[] = []
  const params: unknown[] = []
  const add = (v: unknown) => {
    params.push(v)
    return `$${params.length}`
  }
  if (f.batchId) where.push(`h.batch_id = ${add(f.batchId)}`)
  if (f.orderId) where.push(`h.order_id = ${add(f.orderId)}`)
  if (f.lineKey) where.push(`lower(h.line_key) = ${add(f.lineKey.toLowerCase())}`)
  if (f.orderNumber) where.push(`lower(h.order_number) = ${add(f.orderNumber.toLowerCase())}`)
  if (f.search) {
    const p = add(likePrefix(f.search))
    where.push(`(lower(h.order_number) LIKE ${p} OR lower(h.line_key) LIKE ${p})`)
  }
  if (f.field) where.push(`h.field = ${add(f.field)}`)
  if (f.workCenter) where.push(`lower(btrim(h.work_center_code)) = ${add(f.workCenter.trim().toLowerCase())}`)
  if (f.type) where.push(`h.change_type = ${add(f.type)}`)
  if (f.from) where.push(`h.at >= ${dayStart(add(f.from), tz)}`)
  if (f.to) where.push(`h.at < ${dayEnd(add(f.to), tz)}`)
  const { rows } = await q.query<OrderChangeRow>(
    `SELECT ${CHANGE_SELECT}
       FROM order_change_history h
       JOIN order_import_batches b ON b.id = h.batch_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY h.id DESC
      LIMIT ${add(f.limit + 1)} OFFSET ${add(f.offset)}`,
    params,
  )
  return { changes: rows.slice(0, f.limit), more: rows.length > f.limit }
}

// ============================================================================
// §7.7.2 — the order sheet's change history (migrations 0105, 0106). Every
// upload of the order sheet, every Access sync run and every "Remove all
// current order lines" is a batch; what it did to each line — added, changed
// field by field, removed, or left out of a full upload — is written as it
// happens.
//
// The history reads the order lines at the import's own write: each line is
// read, locked, before the import writes it, and only the lines the import
// actually wrote are read again after and compared by value
// (shared/orderChanges.ts) — so what it records is exactly what this import
// did, never another's. Every writer of the sheet (an upload's chunks and its
// end, the Access sync, "Remove all") takes the sheet's lock first
// (lockOrderSheet), so two never interleave.
//
// It never stops an import: each of its steps runs in a savepoint of the
// import's transaction with short lock and statement timeouts; a step that
// fails or waits too long is undone alone, logged, noted as a gap of its batch
// (order_history_gaps: the batch then says its record is incomplete), and the
// import carries on as it would have without it.
// ============================================================================

import { diffOrderLine, linesLeftOut, ORDER_QUANTITY_FIELDS, type OrderChangeType, type OrderFieldValue } from '@qc/shared/orderChanges'
import { ORDER_UPLOAD_SUMMARY_MAX, orderFileKeys, type OrderChangeBatch, type OrderChangeRow, type OrderImportBatchFinishResponse, type OrderImportSource } from '@qc/shared/orderChangesApi'
import { STOCK_ORDER_NUMBER } from '@qc/shared/rules'
import type { Queryable } from '../db/pool'
import { detailSelect } from './orderDetails'

/**
 * The order sheet's one lock, held to the end of the transaction: an upload's every chunk and its end, the Access
 * sync's rows and finish, and "Remove all" take it in turn, before any lock of a batch or a line. Taken again in the
 * same transaction it is granted at once.
 */
export async function lockOrderSheet(q: Queryable): Promise<void> {
  await q.query(`SELECT pg_advisory_xact_lock(hashtextextended('qc:order-sheet', 0))`)
}

/** How long a history step may wait for a lock, and run, before it is given up (the import goes on). Tests shorten it. */
export const HISTORY_TIMEOUTS = { lockMs: 5_000, statementMs: 60_000 }

/** A history step the import went on without: its batch's record is incomplete. `ref` is the batch's or the sync run's id. */
export async function noteGap(tx: Queryable, ref: string, step: string): Promise<void> {
  try {
    await tx.query('SAVEPOINT order_history_gap')
    await tx.query(`INSERT INTO order_history_gaps (ref, step) VALUES ($1, $2)`, [ref, step.slice(0, 200)])
    await tx.query('RELEASE SAVEPOINT order_history_gap')
  } catch (e) {
    console.error('[order history] the skipped step could not be noted', e)
    try {
      await tx.query('ROLLBACK TO SAVEPOINT order_history_gap')
      await tx.query('RELEASE SAVEPOINT order_history_gap')
    } catch (undo) {
      console.error('[order history] the note of the skipped step could not be undone', undo)
    }
  }
}

const SET_TIMEOUTS = `SELECT set_config('lock_timeout', $1, true), set_config('statement_timeout', $2, true)`

/**
 * Run one step of the history in a savepoint of the import's transaction, with short lock and statement timeouts
 * (HISTORY_TIMEOUTS; the import's own are back once it ends). A failure — a lock not got in time included — undoes the
 * step's own writes only, is logged, is noted as a gap of `gapRef` (the batch, or the sync run, when known), and gives
 * null: the import goes on as if the history were not there. Never throws.
 */
export async function safely<T>(tx: Queryable, step: string, fn: () => Promise<T>, gapRef?: string | null): Promise<T | null> {
  let saved: { lock: string; statement: string }
  try {
    const { rows } = await tx.query<{ lock: string; statement: string }>(
      `SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement`,
    )
    saved = rows[0]
    await tx.query('SAVEPOINT order_history')
  } catch (e) {
    console.error(`[order history] ${step}: could not start; the import goes on without it`, e)
    if (gapRef) await noteGap(tx, gapRef, step)
    return null
  }
  try {
    await tx.query(SET_TIMEOUTS, [`${HISTORY_TIMEOUTS.lockMs}ms`, `${HISTORY_TIMEOUTS.statementMs}ms`])
    const out = await fn()
    await tx.query(SET_TIMEOUTS, [saved.lock, saved.statement])
    await tx.query('RELEASE SAVEPOINT order_history')
    return out
  } catch (e) {
    console.error(`[order history] ${step} failed; the import goes on without it`, e)
    try {
      // Undoes the step's writes and its timeouts alike.
      await tx.query('ROLLBACK TO SAVEPOINT order_history')
      await tx.query('RELEASE SAVEPOINT order_history')
    } catch (undo) {
      console.error('[order history] the failed step could not be undone', undo)
      return null
    }
    if (gapRef) await noteGap(tx, gapRef, step)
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
/** The numeric columns, read as text: compared exactly as the database holds them, never as a JavaScript number. */
const NUMERIC_COLUMNS = new Set(['required_qty', 'finished_qty'])

/** A line's values by field key: every field of ORDER_HISTORY_FIELDS (a day as YYYY-MM-DD, a moment as an ISO instant, a number as its exact text). */
export const LINE_VALUES_SELECT = `${Object.entries(CORE_COLUMNS)
  .map(([key, column]) => (NUMERIC_COLUMNS.has(column) ? `p.${column}::text AS "${key}"` : `p.${column} AS "${key}"`))
  .join(', ')}, ${detailSelect('p', { numbersAsText: true })}`

const LINE_SELECT = `p.id AS "_id", lower(p.line_key) AS "_key", p.line_key AS "_lineKey", (p.deleted_at IS NOT NULL) AS "_deleted", ${LINE_VALUES_SELECT}`

export interface StoredLine {
  id: string
  lineKey: string
  deleted: boolean
  values: Record<string, OrderFieldValue>
}

type LineRow = Record<string, OrderFieldValue> & { _id: string; _key: string; _lineKey: string; _deleted: boolean }

function byKey(rows: LineRow[]): Map<string, StoredLine> {
  const out = new Map<string, StoredLine>()
  for (const row of rows) {
    const { _id, _key, _lineKey, _deleted, ...values } = row
    out.set(_key, { id: _id, lineKey: _lineKey, deleted: _deleted, values })
  }
  return out
}

/**
 * The stored lines of these keys (lower case), by key, locked until the import's transaction ends: what the import is
 * about to write is read as it is at the write, and nobody changes it in between.
 */
export async function readLinesForWrite(q: Queryable, keys: readonly string[]): Promise<Map<string, StoredLine>> {
  if (keys.length === 0) return new Map()
  const { rows } = await q.query<LineRow>(
    `SELECT ${LINE_SELECT} FROM production_orders p WHERE lower(p.line_key) = ANY($1::text[]) ORDER BY p.id FOR UPDATE`,
    [keys],
  )
  return byKey(rows)
}

/** The lines of these ids, by key (lower case). */
async function readLinesById(q: Queryable, ids: readonly string[]): Promise<Map<string, StoredLine>> {
  if (ids.length === 0) return new Map()
  const { rows } = await q.query<LineRow>(`SELECT ${LINE_SELECT} FROM production_orders p WHERE p.id = ANY($1::uuid[])`, [ids])
  return byKey(rows)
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

interface PriorRow {
  id: string
  key: string
  type: OrderChangeType
  field: string | null
  oldValue: string | null
  note: string | null
}

/** This batch's own earlier rows of these lines (a line a file sent in more than one request). */
async function batchRowsOf(q: Queryable, batchId: string, keys: readonly string[]): Promise<Map<string, PriorRow[]>> {
  const out = new Map<string, PriorRow[]>()
  if (keys.length === 0) return out
  const { rows } = await q.query<PriorRow>(
    `SELECT id::text, lower(line_key) AS key, change_type AS type, field, old_value AS "oldValue", note
       FROM order_change_history WHERE batch_id = $1 AND lower(line_key) = ANY($2::text[]) ORDER BY id`,
    [batchId, keys],
  )
  for (const r of rows) out.set(r.key, [...(out.get(r.key) ?? []), r])
  return out
}

/** A batch's counts, worked out again from its rows (a line counts once however many requests carried it). */
async function recount(q: Queryable, batchId: string, extra = ''): Promise<void> {
  await q.query(
    `UPDATE order_import_batches b
        SET added = c.added, changed = c.changed, field_changes = c.field_changes, removed = c.removed, missing = c.missing${extra}
       FROM (SELECT count(DISTINCT lower(line_key)) FILTER (WHERE change_type = 'added')::int AS added,
                    count(DISTINCT lower(line_key)) FILTER (WHERE change_type = 'changed')::int AS changed,
                    count(*) FILTER (WHERE change_type = 'changed')::int AS field_changes,
                    count(*) FILTER (WHERE change_type = 'removed')::int AS removed,
                    count(*) FILTER (WHERE change_type = 'missing')::int AS missing
               FROM order_change_history WHERE batch_id = $1) c
      WHERE b.id = $1`,
    [batchId],
  )
}

const BACK_AFTER_REMOVED = 'Back in the sheet: the line had been removed.'
const BACK_AFTER_MISSING = 'Back in the sheet: an earlier upload had left it out.'

/** What the upsert wrote: the ids it updated and those it inserted. */
export interface WrittenLines {
  updated: readonly string[]
  inserted: readonly string[]
}

/**
 * What one request of an import batch did to its lines. `before` is each line as it was at the write (read locked
 * with readLinesForWrite); only the lines the upsert wrote are read again and compared, so a line written by anyone
 * else is never taken as this import's. A line inserted is added; one marked deleted that is current again is added
 * back, as is one an earlier upload had left out; each field that differs by value is a change.
 *
 * A line the batch already holds (a file that carries an Order ID twice, in two requests) is kept as one: a field's
 * change keeps its first old value and takes the last new one, and is merged away when it ends as it began; a line
 * the batch added shows as added alone. The batch's counts are worked out again from its rows.
 */
export async function recordUpsert(q: Queryable, batchId: string, before: ReadonlyMap<string, StoredLine>, written: WrittenLines, rowsSent: number): Promise<void> {
  const inserted = new Set(written.inserted)
  const after = await readLinesById(q, [...written.updated, ...written.inserted])
  const keys = Array.from(after.keys())
  const last = await latestTypes(q, keys)
  const prior = await batchRowsOf(q, batchId, keys)
  const entries: HistoryEntry[] = []
  const merged: { id: string; newValue: string | null }[] = []
  const undone: string[] = []
  let unread = 0
  for (const [key, now] of after) {
    const was = before.get(key)
    const mine = prior.get(key) ?? []
    const addedHere = mine.some((r) => r.type === 'added')
    const who = named(now)
    if (inserted.has(now.id)) {
      if (!addedHere) entries.push({ ...who, type: 'added' })
      continue
    }
    if (!was || was.id !== now.id) {
      // Written, but not read before (another writer that does not take the sheet's lock): not guessed at.
      unread++
      continue
    }
    if (!addedHere && was.deleted && !now.deleted) entries.push({ ...who, type: 'added', note: BACK_AFTER_REMOVED })
    else if (!addedHere && !now.deleted && last.get(key) === 'missing') entries.push({ ...who, type: 'added', note: BACK_AFTER_MISSING })
    // A line new in this upload shows as added, with the values the file leaves it.
    if (mine.some((r) => r.type === 'added' && r.note === null)) continue
    for (const c of diffOrderLine(was.values, now.values)) {
      const earlier = mine.find((r) => r.type === 'changed' && r.field === c.field)
      if (!earlier) entries.push({ ...who, type: 'changed', field: c.field, oldValue: c.oldValue, newValue: c.newValue })
      else if (earlier.oldValue === c.newValue) undone.push(earlier.id)
      else merged.push({ id: earlier.id, newValue: c.newValue })
    }
  }
  await writeEntries(q, batchId, entries)
  if (merged.length > 0) {
    await q.query(
      `UPDATE order_change_history h SET new_value = x.new_value, at = now()
         FROM jsonb_to_recordset($2::jsonb) AS x(id bigint, new_value text)
        WHERE h.id = x.id AND h.batch_id = $1`,
      [batchId, JSON.stringify(merged.map((m) => ({ id: m.id, new_value: m.newValue })))],
    )
  }
  if (undone.length > 0) {
    // Only this batch's own rows, and only in this transaction (migration 0106's guard).
    await q.query(`SELECT set_config('qc.order_history_merge', $1, true)`, [batchId])
    await q.query(`DELETE FROM order_change_history WHERE batch_id = $1 AND id = ANY($2::bigint[])`, [batchId, undone])
    await q.query(`SELECT set_config('qc.order_history_merge', '', true)`)
  }
  await recount(
    q,
    batchId,
    `, rows_sent = b.rows_sent + ${Number(rowsSent)}, rows_after_finish = b.rows_after_finish + CASE WHEN b.finished_at IS NULL THEN 0 ELSE ${Number(rowsSent)} END`,
  )
  if (unread > 0) await noteGap(q, batchId, `${unread} line(s) written without being read first`)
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
 * The upload the browser named (made on its first request): its id when it is this person's upload of a file, else
 * null. A request that comes after the upload ended still belongs to it (recordUpsert counts it as late).
 */
export async function ownFileBatch(q: Queryable, user: { id: string; name: string }, ref: FileBatchRef): Promise<string | null> {
  await q.query(
    `INSERT INTO order_import_batches (id, source, user_id, user_name, file_name, rows_in_file) VALUES ($1, 'file', $2, $3, $4, $5)
     ON CONFLICT (id) DO NOTHING`,
    [ref.id, user.id, user.name, ref.fileName ?? null, ref.fileRows ?? null],
  )
  const { rows } = await q.query<{ userId: string | null; source: string }>(`SELECT user_id AS "userId", source FROM order_import_batches WHERE id = $1`, [ref.id])
  return rows[0] && rows[0].userId === user.id && rows[0].source === 'file' ? ref.id : null
}

/**
 * The batch of a file upload's request: the one the browser named for this file (its several requests share it).
 * A batch that is not this person's, or no batch named (an older page), gets a batch of its own request. Takes the
 * sheet's lock (the route has, before: then at once).
 */
export async function openFileBatch(q: Queryable, user: { id: string; name: string }, ref: FileBatchRef | undefined): Promise<string> {
  await lockOrderSheet(q)
  if (ref) {
    const own = await ownFileBatch(q, user, ref)
    if (own) return own
  }
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO order_import_batches (source, user_id, user_name, file_name, rows_in_file, finished_at, note) VALUES ('file', $1, $2, $3, $4, now(), $5) RETURNING id`,
    [user.id, user.name, ref?.fileName ?? null, ref?.fileRows ?? null, ref ? 'A request naming an upload that is not this person’s: recorded on its own.' : null],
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

/**
 * The batches of sync runs that ended without finishing (the agent gave up, or the run was left running too long and
 * closed as failed): over when their run ended, with its reason. `runId` limits it to one run.
 */
export async function sealEndedSyncBatches(q: Queryable, runId?: string): Promise<void> {
  await q.query(
    `UPDATE order_import_batches b
        SET finished_at = COALESCE(r.finished_at, now()), note = COALESCE(b.note, left(r.message, 1000))
       FROM order_sync_runs r
      WHERE b.sync_run_id = r.id AND b.finished_at IS NULL AND b.sync_run_id IS NOT NULL AND r.status <> 'running'
        AND ($1::uuid IS NULL OR r.id = $1::uuid)`,
    [runId ?? null],
  )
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

/** The gaps of a batch: its own, and its sync run's (a run whose batch could not be opened). */
const GAPS_OF_BATCH = `EXISTS (SELECT 1 FROM order_history_gaps g WHERE g.ref = b.id OR g.ref = b.sync_run_id)`

/** A batch's line, as the change list shows it. */
export const BATCH_SELECT = `b.id, b.source, b.started_at AS "startedAt", b.finished_at AS "finishedAt", b.user_name AS "userName",
  b.file_name AS "fileName", b.rows_in_file AS "rowsInFile", b.rows_sent AS "rowsSent", b.added, b.changed, b.removed, b.missing,
  b.field_changes AS "fieldChanges", b.missing_not_listed AS "missingNotListed", b.note,
  (SELECT count(*) FROM order_history_gaps g WHERE g.ref = b.id OR g.ref = b.sync_run_id)::int AS "historyGaps",
  b.rows_after_finish AS "rowsAfterFinish"`

/** An upload's Order IDs as compared (the browser counts them the same way). */
export const fileKeys = orderFileKeys

/** Order IDs of an upload not yet ended, kept until its end (sent in chunks, a chunk sent twice counting once). */
export async function stageFileKeys(q: Queryable, batchId: string, keys: readonly string[]): Promise<void> {
  const wanted = fileKeys(keys)
  for (let i = 0; i < wanted.length; i += 5000) {
    await q.query(
      `INSERT INTO order_import_batch_keys (batch_id, key) SELECT $1, k FROM unnest($2::text[]) AS k ON CONFLICT DO NOTHING`,
      [batchId, wanted.slice(i, i + 5000)],
    )
  }
}

/** Why an upload's end was refused: its Order IDs did not all arrive (sent in chunks; the end can be sent again). */
export class KeysMissingError extends Error {
  constructor(
    readonly arrived: number,
    readonly expected: number,
  ) {
    super(`Only ${arrived} of the file's ${expected} Order IDs arrived. Try again.`)
  }
}

/**
 * A file upload is over. The file's every Order ID (its rows that changed nothing, and those that could not be read,
 * included) are those sent before in chunks (stageFileKeys) and any sent with the end; `keyCount`, when given, is how
 * many distinct ones the browser sent, and an end short of them is refused (KeysMissingError) and can be retried.
 *
 * A current line the file did not carry is left out ('missing'; the line is kept, as an upload never removes one) —
 * unless more than half the current lines are left out, when the file plainly was not the whole sheet and they are
 * counted, not listed. The sheet is taken as it was when the upload began: a line another upload or a sync added
 * since is not one this file could carry. A line an earlier upload had left out and this one carries again is added
 * back. A line already listed as left out is not listed again. Done once, under the sheet's lock (the caller takes
 * it): a second end gives the batch as it is.
 */
export async function finishFileBatch(
  q: Queryable,
  batchId: string,
  opts: { keys?: readonly string[]; keyCount?: number; fileRows?: number; fileName?: string },
): Promise<OrderChangeBatch> {
  const { rows: open } = await q.query<{ finished: boolean; startedAt: Date }>(
    `SELECT finished_at IS NOT NULL AS finished, started_at AS "startedAt" FROM order_import_batches WHERE id = $1 FOR UPDATE`,
    [batchId],
  )
  if (open[0] && !open[0].finished) {
    if (opts.keys) await stageFileKeys(q, batchId, opts.keys)
    const { rows: staged } = await q.query<{ key: string }>(`SELECT key FROM order_import_batch_keys WHERE batch_id = $1`, [batchId])
    const wanted = staged.map((r) => r.key)
    if (opts.keyCount !== undefined && wanted.length < opts.keyCount) throw new KeysMissingError(wanted.length, opts.keyCount)
    // Lines the file carries again after an earlier upload left them out.
    const { rows: back } = await q.query<NamedLine>(
      `SELECT p.id, p.line_key AS "lineKey", p.order_number AS "orderNumber", p.work_center_code AS "workCenterCode", p.item_code AS "itemCode"
         FROM unnest($1::text[]) AS k(key)
         JOIN production_orders p ON lower(p.line_key) = k.key AND p.deleted_at IS NULL
         JOIN LATERAL (SELECT change_type FROM order_change_history h WHERE lower(h.line_key) = k.key ORDER BY h.id DESC LIMIT 1) h ON true
        WHERE h.change_type = 'missing'`,
      [wanted],
    )
    // Current lines the file did not carry (the make-to-stock STOCK lines are the app's own, never in the sheet), as
    // the sheet was when the upload began: not a line made since, nor one another batch has brought back since.
    const { rows: current } = await q.query<NamedLine & { key: string; alreadyLeftOut: boolean }>(
      `SELECT p.id, lower(p.line_key) AS key, p.line_key AS "lineKey", p.order_number AS "orderNumber",
              p.work_center_code AS "workCenterCode", p.item_code AS "itemCode",
              COALESCE(h.change_type = 'missing', false) AS "alreadyLeftOut"
         FROM production_orders p
         LEFT JOIN LATERAL (SELECT change_type FROM order_change_history h WHERE lower(h.line_key) = lower(p.line_key) ORDER BY h.id DESC LIMIT 1) h ON true
        WHERE p.deleted_at IS NULL AND upper(btrim(p.order_number)) <> $1
          AND p.created_at <= $2
          AND NOT EXISTS (SELECT 1 FROM order_change_history o
                           WHERE lower(o.line_key) = lower(p.line_key) AND o.change_type = 'added' AND o.batch_id <> $3 AND o.at > $2)`,
      [STOCK_ORDER_NUMBER, open[0].startedAt, batchId],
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
    await writeEntries(
      q,
      batchId,
      back.map((l) => ({ ...lineNamed(l), type: 'added' as const, note: BACK_AFTER_MISSING })),
    )
    await recount(q, batchId)
    await q.query(
      `UPDATE order_import_batches
          SET finished_at = now(), rows_in_file = COALESCE($2, rows_in_file), file_name = COALESCE(file_name, $3),
              missing_not_listed = $4, note = COALESCE($5, note)
        WHERE id = $1`,
      [batchId, opts.fileRows ?? null, opts.fileName ?? null, left.notListed, note],
    )
    await q.query(`DELETE FROM order_import_batch_keys WHERE batch_id = $1`, [batchId])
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
 * Administration → Order changes.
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
  if (!f.all) where.push(`((b.added + b.changed + b.removed + b.missing + b.missing_not_listed) > 0 OR ${GAPS_OF_BATCH})`)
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
  /** Leave out the changes of quantities (ORDER_QUANTITY_FIELDS); lines added, removed and missing stay. */
  hideQuantities?: boolean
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
  if (f.hideQuantities) where.push(`(h.field IS NULL OR h.field <> ALL(${add(ORDER_QUANTITY_FIELDS)}::text[]))`)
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

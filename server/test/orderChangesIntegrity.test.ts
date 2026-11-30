// ============================================================================
// §7.7.2 — the order sheet's change history under concurrency and at the
// edges: two uploads at once never take each other's changes, a chunk and the
// upload's end never race, two ends at once never list a line twice, a big
// sheet's Order IDs arrive in bounded chunks, a number is compared exactly, a
// line sent twice in one file counts once, a stuck history step never stalls
// the import, and a sync run that fails or is given up closes its batch.
// Two connections: the test's own (an import held open part way) and the API's.
// ============================================================================

import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CreateIntegrationKeyResponse, ImportResult, OrderSyncStartResponse } from '@qc/shared/api'
import type { OrderChangeBatch, OrderChangeBatchesResponse, OrderChangeRow, OrderChangesResponse, OrderImportBatchFinishResponse } from '@qc/shared/orderChangesApi'
import { HISTORY_TIMEOUTS, openFileBatch } from '../src/modules/orderHistory'
import { importRow, upsertOrderLines } from '../src/modules/orders.routes'
import { TestApp, type Session } from './harness'

const app = new TestApp()
let admin: Session
let secret: string

/** A line of the order sheet as the browser sends it. */
const line = (key: string, extra: Record<string, unknown> = {}) => ({
  lineKey: key,
  orderNumber: `ORD-${key}`,
  itemCode: `IT-${key}`,
  item: `Item ${key}`,
  workCenterCode: key.replace(/\D/g, ''),
  requiredQty: 1350,
  finishedQty: 0,
  material: 'A',
  customer: 'Alpha Racking',
  ...extra,
})

const importChunk = (rows: Record<string, unknown>[], batch?: { id: string; fileName?: string; fileRows?: number }) =>
  app.api<ImportResult>('POST', '/api/orders/import', { token: admin.token, body: batch ? { rows, batch } : { rows } })
const finish = (id: string, body: Record<string, unknown>) =>
  app.api<OrderImportBatchFinishResponse>('POST', `/api/orders/import/batches/${id}/finish`, { token: admin.token, body })

async function batchOf(id: string): Promise<OrderChangeBatch | undefined> {
  const res = await app.api<OrderChangeBatchesResponse>('GET', `/api/planning/order-changes/batches?id=${id}&all=true`, { token: admin.token })
  expect(res.status).toBe(200)
  return res.body.batches[0]
}
async function changesOf(query: string): Promise<OrderChangeRow[]> {
  const res = await app.api<OrderChangesResponse>('GET', `/api/planning/order-changes?${query}&limit=500`, { token: admin.token })
  expect(res.status).toBe(200)
  return res.body.changes
}
const fileBatches = async () => (await app.db.query<{ id: string }>(`SELECT id FROM order_import_batches WHERE source = 'file'`)).rows.map((r) => r.id)

/** Every current line's Order ID: a full upload's keys, less the lines a test leaves out. */
async function currentKeys(): Promise<string[]> {
  const { rows } = await app.db.query<{ key: string }>(`SELECT line_key AS key FROM production_orders WHERE deleted_at IS NULL ORDER BY line_key`)
  return rows.map((r) => r.key)
}

/** Waits until some backend of this database waits on a lock (the request under test is held), or gives up. */
async function someoneWaits(ms = 5000): Promise<boolean> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const { rows } = await app.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
    )
    if (rows[0].n > 0) return true
    await new Promise((r) => setTimeout(r, 20))
  }
  return false
}

/** Whether a promise settles within `ms`. */
const settlesWithin = (p: Promise<unknown>, ms: number) =>
  Promise.race([p.then(() => true, () => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))])

/** Another person's upload, held open part way on a connection of its own: its batch, its rows written, not committed. */
async function openUpload(c: PoolClient, who: { id: string; name: string }, rows: Record<string, unknown>[], batchId = randomUUID()) {
  await c.query('BEGIN')
  const id = await openFileBatch(c, who, { id: batchId, fileName: 'other.xlsx', fileRows: rows.length })
  await upsertOrderLines(c, rows.map((r) => importRow.parse(r)), null, { batchId: id })
  return id
}

const agent = <T>(method: string, path: string, body?: unknown) =>
  app.api<T>(method, `/api/agent/order-sync${path}`, { body, headers: { authorization: `Bearer ${secret}` } })

beforeAll(async () => {
  await app.start()
  await app.resetDatabase()
  admin = await app.register('admin', 'Admin Person')
  const created = await app.api<CreateIntegrationKeyResponse>('POST', '/api/integrations/keys', { token: admin.token, body: { name: 'Planning PC' } })
  expect(created.status).toBe(201)
  secret = created.body.secret
})
afterAll(() => app.stop())

/** Each test on a sheet of its own: the lines and the history of the one before are gone. */
beforeEach(async () => {
  await app.db.query(`
    ALTER TABLE order_change_history DISABLE TRIGGER order_change_history_no_delete;
    ALTER TABLE order_import_batches DISABLE TRIGGER order_import_batches_no_delete;
    ALTER TABLE production_orders DISABLE TRIGGER production_orders_no_delete;
    DELETE FROM order_change_history; DELETE FROM order_import_batches; DELETE FROM production_orders;
    ALTER TABLE order_change_history ENABLE TRIGGER order_change_history_no_delete;
    ALTER TABLE order_import_batches ENABLE TRIGGER order_import_batches_no_delete;
    ALTER TABLE production_orders ENABLE TRIGGER production_orders_no_delete;`)
  const seeded = await importChunk([line('L-1'), line('L-2'), line('L-3'), line('L-4'), line('L-5')])
  expect(seeded.status).toBe(200)
})

describe('§7.7.2 — two uploads at once', () => {
  it("never records another upload's change to a line as this one's (overlapping updates)", async () => {
    const c = await app.db.connect()
    try {
      const otherBatch = await openUpload(c, admin.user, [line('L-1', { material: 'B' })])
      // This upload sends the same value while the other one holds the line.
      const mine = randomUUID()
      const pending = importChunk([line('L-1', { material: 'B' })], { id: mine, fileName: 'mine.xlsx', fileRows: 1 })
      expect(await someoneWaits()).toBe(true)
      await c.query('COMMIT')
      const res = await pending
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ updated: 0, unchanged: 1 })
      expect(await changesOf(`batchId=${otherBatch}`)).toMatchObject([{ lineKey: 'L-1', field: 'material', oldValue: 'A', newValue: 'B' }])
      expect(await changesOf(`batchId=${mine}`)).toEqual([])
    } finally {
      await c.query('ROLLBACK').catch(() => undefined)
      c.release()
    }
  })

  it('takes a line the other upload is adding as there, not as a failed import (overlapping inserts)', async () => {
    const c = await app.db.connect()
    try {
      const otherBatch = await openUpload(c, admin.user, [line('L-99')])
      const mine = randomUUID()
      const pending = importChunk([line('L-99', { material: 'C' })], { id: mine, fileName: 'mine.xlsx', fileRows: 1 })
      expect(await someoneWaits()).toBe(true)
      await c.query('COMMIT')
      const res = await pending
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ inserted: 0, updated: 1 })
      expect((await changesOf(`batchId=${otherBatch}`)).map((r) => [r.lineKey, r.type])).toEqual([['L-99', 'added']])
      expect((await changesOf(`batchId=${mine}`)).map((r) => [r.lineKey, r.type, r.field, r.oldValue, r.newValue])).toEqual([['L-99', 'changed', 'material', 'A', 'C']])
    } finally {
      await c.query('ROLLBACK').catch(() => undefined)
      c.release()
    }
  })
})

describe("§7.7.2 — an upload's chunks and its end", () => {
  it('records a chunk that comes after the end in the same upload, and says so', async () => {
    const id = randomUUID()
    expect((await importChunk([line('L-1', { material: 'B' })], { id, fileName: 'f.xlsx', fileRows: 5 })).status).toBe(200)
    expect((await finish(id, { keys: await currentKeys(), fileRows: 5 })).status).toBe(200)
    const before = await fileBatches()
    expect((await importChunk([line('L-2', { material: 'B' })], { id, fileName: 'f.xlsx', fileRows: 5 })).status).toBe(200)
    expect(await fileBatches()).toEqual(before)
    expect((await changesOf(`batchId=${id}`)).map((r) => r.lineKey).sort()).toEqual(['L-1', 'L-2'])
    expect(await batchOf(id)).toMatchObject({ changed: 2, fieldChanges: 2, rowsAfterFinish: 1 })
  })

  it('waits for a chunk still being written before it ends the upload', async () => {
    const id = randomUUID()
    expect((await importChunk([line('L-1', { material: 'B' })], { id, fileName: 'f.xlsx', fileRows: 5 })).status).toBe(200)
    const c = await app.db.connect()
    try {
      await c.query('BEGIN')
      await openFileBatch(c, admin.user, { id, fileName: 'f.xlsx', fileRows: 5 })
      const ended = finish(id, { keys: await currentKeys(), fileRows: 5 })
      expect(await settlesWithin(ended, 700)).toBe(false)
      await upsertOrderLines(c, [importRow.parse(line('L-2', { material: 'B' }))], null, { batchId: id })
      await c.query('COMMIT')
      const res = await ended
      expect(res.status).toBe(200)
      expect(res.body.batch).toMatchObject({ changed: 2, fieldChanges: 2 })
      expect(res.body.changes.map((r) => r.lineKey).sort()).toEqual(['L-1', 'L-2'])
    } finally {
      await c.query('ROLLBACK').catch(() => undefined)
      c.release()
    }
  })

  it('ends an upload only once, however often the end is sent', async () => {
    const id = randomUUID()
    const keys = (await currentKeys()).filter((k) => k !== 'L-5')
    expect((await importChunk([line('L-1', { material: 'B' })], { id })).status).toBe(200)
    const [a, b] = await Promise.all([finish(id, { keys }), finish(id, { keys })])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(await changesOf(`batchId=${id}&type=missing`)).toHaveLength(1)
    expect(await batchOf(id)).toMatchObject({ missing: 1 })
  })
})

describe('§7.7.2 — two uploads ending at once', () => {
  it('lists a line left out by both once, not twice', async () => {
    const a = randomUUID()
    const b = randomUUID()
    expect((await importChunk([line('L-1', { material: 'B' })], { id: a })).status).toBe(200)
    expect((await importChunk([line('L-2', { material: 'B' })], { id: b })).status).toBe(200)
    const keys = (await currentKeys()).filter((k) => k !== 'L-5')
    // Both ends held at the same gate, then let go together.
    const c = await app.db.connect()
    try {
      await c.query('BEGIN')
      await c.query(`SELECT 1 FROM order_import_batches WHERE id = ANY($1::uuid[]) FOR UPDATE`, [[a, b]])
      const ends = Promise.all([finish(a, { keys }), finish(b, { keys })])
      await someoneWaits()
      await c.query('COMMIT')
      const [ra, rb] = await ends
      expect([ra.status, rb.status]).toEqual([200, 200])
    } finally {
      await c.query('ROLLBACK').catch(() => undefined)
      c.release()
    }
    expect((await changesOf('type=missing')).map((r) => r.lineKey)).toEqual(['L-5'])
  })

  it('does not take a line another upload added after this one began as left out of this file', async () => {
    const mine = randomUUID()
    expect((await importChunk([line('L-1', { material: 'B' })], { id: mine })).status).toBe(200)
    const fileKeys = await currentKeys()
    // Meanwhile another upload adds L-6, which this file (made before) cannot carry.
    expect((await importChunk([line('L-6')], { id: randomUUID() })).status).toBe(200)
    const res = await finish(mine, { keys: fileKeys })
    expect(res.status).toBe(200)
    expect(res.body.batch).toMatchObject({ missing: 0 })
    expect(await changesOf(`batchId=${mine}&type=missing`)).toEqual([])
  })
})

describe("§7.7.2 — a big sheet's Order IDs", () => {
  it('ends an upload whose file carries an Order ID too long to be a line, the rest still compared', async () => {
    const id = randomUUID()
    expect((await importChunk([line('L-1', { material: 'B' })], { id })).status).toBe(200)
    const keys = [...(await currentKeys()).filter((k) => k !== 'L-5'), 'x'.repeat(201)]
    const res = await finish(id, { keys })
    expect(res.status).toBe(200)
    expect(res.body.batch).toMatchObject({ missing: 1 })
  })

  it('takes the Order IDs in chunks, and refuses to end on fewer than were sent', async () => {
    const id = randomUUID()
    expect((await importChunk([line('L-1', { material: 'B' })], { id, fileName: 'big.xlsx', fileRows: 4 })).status).toBe(200)
    const keys = (await currentKeys()).filter((k) => k !== 'L-5')
    const sendKeys = (slice: string[]) => app.api('POST', `/api/orders/import/batches/${id}/keys`, { token: admin.token, body: { keys: slice } })
    expect((await sendKeys(keys.slice(0, 2))).status).toBe(204)
    // A chunk sent twice (a retry) counts once.
    expect((await sendKeys(keys.slice(0, 2))).status).toBe(204)
    const short = await finish(id, { keyCount: keys.length, fileRows: 4 })
    expect(short.status).toBe(409)
    expect((await batchOf(id))?.finishedAt).toBeFalsy()
    expect((await sendKeys(keys.slice(2))).status).toBe(204)
    const res = await finish(id, { keyCount: keys.length, fileRows: 4 })
    expect(res.status).toBe(200)
    expect(res.body.batch).toMatchObject({ missing: 1, rowsInFile: 4 })
    expect((await app.db.query(`SELECT 1 FROM order_import_batch_keys WHERE batch_id = $1`, [id])).rowCount).toBe(0)
  })

  it('ends an upload that wrote nothing: the lines the file left out are still known', async () => {
    const id = randomUUID()
    const keys = (await currentKeys()).filter((k) => k !== 'L-5')
    const res = await finish(id, { keys, fileRows: keys.length, fileName: 'same-as-before.xlsx' })
    expect(res.status).toBe(200)
    expect(res.body.batch).toMatchObject({ id, source: 'file', fileName: 'same-as-before.xlsx', rowsSent: 0, missing: 1 })
    expect(res.body.changes.map((r) => [r.lineKey, r.type])).toEqual([['L-5', 'missing']])
  })
})

describe('§7.7.2 — values compared exactly, a line sent twice counted once', () => {
  it('records a change in the third decimal of a large quantity', async () => {
    expect((await importChunk([line('L-1', { requiredQty: 1000000000.001 })])).status).toBe(200)
    const id = randomUUID()
    expect((await importChunk([line('L-1', { requiredQty: 1000000000.002 })], { id })).status).toBe(200)
    expect((await changesOf(`batchId=${id}`)).map((r) => [r.field, r.oldValue, r.newValue])).toEqual([['requiredQty', '1000000000.001', '1000000000.002']])
  })

  it('takes a line sent in two chunks of one file by its first old value and its last new one', async () => {
    const id = randomUUID()
    expect((await importChunk([line('L-1', { material: 'B' }), line('L-2', { material: 'B' })], { id })).status).toBe(200)
    expect((await importChunk([line('L-1', { material: 'A' }), line('L-2', { material: 'C' })], { id })).status).toBe(200)
    const res = await finish(id, { keys: await currentKeys() })
    expect(res.status).toBe(200)
    expect(res.body.changes.map((r) => [r.lineKey, r.field, r.oldValue, r.newValue])).toEqual([['L-2', 'material', 'A', 'C']])
    expect(res.body.batch).toMatchObject({ changed: 1, fieldChanges: 1 })
  })

  it('shows a line added by the file as added, not also changed by a later chunk', async () => {
    const id = randomUUID()
    expect((await importChunk([line('L-7')], { id })).status).toBe(200)
    expect((await importChunk([line('L-7', { material: 'B' })], { id })).status).toBe(200)
    const res = await finish(id, { keys: await currentKeys() })
    expect(res.body.changes.map((r) => [r.lineKey, r.type])).toEqual([['L-7', 'added']])
    expect(res.body.batch).toMatchObject({ added: 1, changed: 0, fieldChanges: 0 })
  })
})

describe('§7.7.2 — the history never stalls the import', () => {
  it('lets the import go on when a history step cannot get its lock, and marks the upload incomplete', async () => {
    const id = randomUUID()
    expect((await importChunk([line('L-1', { material: 'B' })], { id })).status).toBe(200)
    const saved = { ...HISTORY_TIMEOUTS }
    HISTORY_TIMEOUTS.lockMs = 300
    const c = await app.db.connect()
    try {
      await c.query('BEGIN')
      await c.query(`SELECT 1 FROM order_import_batches WHERE id = $1 FOR UPDATE`, [id])
      const chunk = importChunk([line('L-2', { material: 'B' })], { id })
      expect(await settlesWithin(chunk, 4000)).toBe(true)
      expect((await chunk).status).toBe(200)
      expect((await chunk).body).toMatchObject({ updated: 1 })
      await c.query('COMMIT')
    } finally {
      Object.assign(HISTORY_TIMEOUTS, saved)
      await c.query('ROLLBACK').catch(() => undefined)
      c.release()
    }
    const res = await finish(id, { keys: await currentKeys() })
    expect(res.status).toBe(200)
    expect(res.body.batch.historyGaps).toBeGreaterThan(0)
  })
})

describe('§7.7.2 — a sync run that does not finish', () => {
  async function startWithRows() {
    const start = await agent<OrderSyncStartResponse>('POST', '/runs', { source: 'PLANNING-PC · Orders' })
    expect(start.status).toBe(201)
    expect((await agent('POST', `/runs/${start.body.runId}/rows`, { rows: [{ 'Order ID': 'L-1', Material: 'Z' }] })).status).toBe(200)
    const { rows } = await app.db.query<{ id: string; finished: boolean }>(
      `SELECT id, finished_at IS NOT NULL AS finished FROM order_import_batches WHERE sync_run_id = $1`,
      [start.body.runId],
    )
    expect(rows[0]).toMatchObject({ finished: false })
    return { runId: start.body.runId, batchId: rows[0].id }
  }

  it('closes the batch of a run the agent gave up on', async () => {
    const { runId, batchId } = await startWithRows()
    expect((await agent('POST', `/runs/${runId}/fail`, { message: 'The Access file is locked.' })).status).toBe(204)
    expect(await batchOf(batchId)).toMatchObject({ note: 'The Access file is locked.' })
    expect((await batchOf(batchId))?.finishedAt).toBeTruthy()
  })

  it('closes the batch of a run left running too long', async () => {
    const { runId, batchId } = await startWithRows()
    await app.db.query(`UPDATE order_sync_runs SET started_at = now() - interval '3 hours' WHERE id = $1`, [runId])
    expect((await agent('GET', '/due')).status).toBe(200)
    expect((await batchOf(batchId))?.finishedAt).toBeTruthy()
  })
})

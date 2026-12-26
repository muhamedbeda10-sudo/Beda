// ============================================================================
// §7.7.2 — the order sheet's change history: each upload, Access sync run and
// "Remove all" is a batch; what it did to each line is recorded by value
// (who, when, which file, field by field), unchanged lines give nothing, and
// the history never stops an import. Read under Administration → Order changes.
// ============================================================================

import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CreateIntegrationKeyResponse, ImportResult, OrderSyncRun, OrderSyncStartResponse } from '@qc/shared/api'
import type { OrderChangeBatch, OrderChangeBatchesResponse, OrderChangesResponse, OrderImportBatchFinishResponse } from '@qc/shared/orderChangesApi'
import { calendarDay, TestApp, type Session } from './harness'

const app = new TestApp()
let admin: Session
let other: Session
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
  material: 'XYZ',
  customer: 'Alpha Racking',
  date: '2026-01-31T08:00:00.000Z',
  dueDate: '2026-02-25',
  ...extra,
})

/** One upload: the rows in one request of the file's batch, then the file's every Order ID. */
async function upload(rows: Record<string, unknown>[], opts: { keys?: string[]; fileName?: string; token?: string; finish?: boolean } = {}) {
  const token = opts.token ?? admin.token
  const id = randomUUID()
  const keys = opts.keys ?? rows.map((r) => String(r.lineKey))
  const batch = { id, fileName: opts.fileName ?? 'orders.xlsx', fileRows: keys.length }
  const imported = await app.api<ImportResult>('POST', '/api/orders/import', { token, body: { rows, batch } })
  expect(imported.status).toBe(200)
  let finished: OrderChangeBatch | null = null
  let summary: OrderImportBatchFinishResponse | null = null
  if (opts.finish !== false) {
    const res = await app.api<OrderImportBatchFinishResponse>('POST', `/api/orders/import/batches/${id}/finish`, { token, body: { keys, fileRows: keys.length } })
    expect(res.status).toBe(200)
    finished = res.body.batch
    summary = res.body
  }
  return { id, imported: imported.body, batch: finished, summary }
}

const changes = async (query: string, token = admin.token) => {
  const res = await app.api<OrderChangesResponse>('GET', `/api/planning/order-changes?${query}`, { token })
  expect(res.status).toBe(200)
  return res.body.changes
}
const batches = async (query = '') => {
  const res = await app.api<OrderChangeBatchesResponse>('GET', `/api/planning/order-changes/batches?${query}`, { token: admin.token })
  expect(res.status).toBe(200)
  return res.body.batches
}

const agent = <T>(method: string, path: string, body?: unknown) =>
  app.api<T>(method, `/api/agent/order-sync${path}`, { body, headers: { authorization: `Bearer ${secret}` } })

async function sync(rows: Record<string, unknown>[]): Promise<{ runId: string; run: OrderSyncRun }> {
  const start = await agent<OrderSyncStartResponse>('POST', '/runs', { source: 'PLANNING-PC · Orders' })
  expect(start.status).toBe(201)
  expect((await agent('POST', `/runs/${start.body.runId}/rows`, { rows })).status).toBe(200)
  const done = await agent<OrderSyncRun>('POST', `/runs/${start.body.runId}/finish`, { total: rows.length })
  expect(done.status).toBe(200)
  return { runId: start.body.runId, run: done.body }
}

beforeAll(async () => {
  await app.start()
  await app.resetDatabase()
  admin = await app.register('admin', 'Admin Person')
  other = await app.register('other', 'Other Person')
  const created = await app.api<CreateIntegrationKeyResponse>('POST', '/api/integrations/keys', { token: admin.token, body: { name: 'Planning PC' } })
  expect(created.status).toBe(201)
  secret = created.body.secret
})
afterAll(() => app.stop())

describe('§7.7.2 — the order sheet change history', () => {
  let first: string
  let second: string

  it('records an upload as one batch: who, which file, its lines added', async () => {
    const { id, imported, batch } = await upload([line('L-15'), line('L-16'), line('L-17')], { fileName: 'orders-monday.xlsx' })
    first = id
    expect(imported).toMatchObject({ inserted: 3, updated: 0 })
    expect(batch).toMatchObject({ id, source: 'file', userName: 'Admin Person', fileName: 'orders-monday.xlsx', rowsInFile: 3, rowsSent: 3 })
    expect(batch).toMatchObject({ added: 3, changed: 0, removed: 0, missing: 0, fieldChanges: 0, missingNotListed: 0 })
    expect(batch?.finishedAt).toBeTruthy()
    const rows = await changes(`batchId=${id}`)
    expect(rows.map((r) => [r.lineKey, r.type, r.field]).sort()).toEqual([
      ['L-15', 'added', null],
      ['L-16', 'added', null],
      ['L-17', 'added', null],
    ])
    expect(rows.find((r) => r.lineKey === 'L-17')).toMatchObject({ orderNumber: 'ORD-L-17', workCenterCode: '17', itemCode: 'IT-L-17', userName: 'Admin Person', fileName: 'orders-monday.xlsx' })
  })

  it('records the material XYZ → XZY on line 15, and nothing for format noise or unchanged lines', async () => {
    const { id, imported, batch } = await upload(
      [
        // The material changes; the rest is the same by value: a number written otherwise, the same instant in another
        // zone, the same day spelled otherwise, a run of spaces in the customer.
        line('L-15', { material: 'XZY', requiredQty: '1350.000', date: '2026-01-31T10:00:00+02:00', dueDate: '25/02/2026', customer: 'Alpha   Racking' }),
        line('L-16'),
      ],
      { keys: ['L-15', 'L-16', 'L-17'], fileName: 'orders-tuesday.xlsx' },
    )
    second = id
    // The import itself is as before: the run of spaces is a change of the stored text, so the line is written.
    expect(imported).toMatchObject({ inserted: 0, updated: 1, unchanged: 1 })
    expect(batch).toMatchObject({ added: 0, changed: 1, fieldChanges: 1, missing: 0, rowsSent: 2 })
    const rows = await changes(`batchId=${id}`)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      lineKey: 'L-15',
      orderNumber: 'ORD-L-15',
      workCenterCode: '15',
      type: 'changed',
      field: 'material',
      oldValue: 'XYZ',
      newValue: 'XZY',
      userName: 'Admin Person',
      fileName: 'orders-tuesday.xlsx',
      source: 'file',
    })
    expect(new Date(rows[0].at).getTime()).toBeGreaterThan(Date.now() - 60_000)
  })

  it('records a line a whole upload left out (the line is kept), and its return', async () => {
    const left = await upload([line('L-15', { material: 'XZY', finishedQty: 10 })], { keys: ['L-15', 'L-16'] })
    expect(left.batch).toMatchObject({ changed: 1, missing: 1, missingNotListed: 0 })
    const missing = (await changes(`batchId=${left.id}&type=missing`))[0]
    expect(missing).toMatchObject({ lineKey: 'L-17', type: 'missing', note: 'Not in the uploaded file; the line is kept.' })
    const stillThere = await app.db.query(`SELECT 1 FROM production_orders WHERE line_key = 'L-17' AND deleted_at IS NULL`)
    expect(stillThere.rowCount).toBe(1)

    // Left out again: not listed twice.
    const again = await upload([line('L-15', { material: 'XZY', finishedQty: 20 })], { keys: ['L-15', 'L-16'] })
    expect(again.batch).toMatchObject({ missing: 0 })

    // Carried again, unchanged (so the browser did not send its row): back in the sheet.
    const back = await upload([line('L-15', { material: 'XZY', finishedQty: 30 })], { keys: ['L-15', 'L-16', 'L-17'] })
    expect(back.batch).toMatchObject({ added: 1, missing: 0 })
    expect((await changes(`batchId=${back.id}&type=added`))[0]).toMatchObject({ lineKey: 'L-17', note: 'Back in the sheet: an earlier upload had left it out.' })
  })

  it('counts, without listing, the lines left out by a file that is plainly part of the sheet', async () => {
    const part = await upload([line('L-15', { material: 'XZY', finishedQty: 40 })], { keys: ['L-15'] })
    expect(part.batch).toMatchObject({ missing: 0, missingNotListed: 2 })
    expect(part.batch?.note).toContain('2 of 3 current lines were not in the file')
    expect(await changes(`batchId=${part.id}&type=missing`)).toEqual([])
  })

  it('finishes a batch once, and only its own uploader', async () => {
    expect((await app.api('POST', `/api/orders/import/batches/${first}/finish`, { token: other.token, body: { keys: [] } })).status).toBe(403)
    await app.api('PUT', `/api/users/${other.user.id}/permissions`, { token: admin.token, body: { overrides: [{ permission: 'import-data', granted: true }] } })
    expect((await app.api('POST', `/api/orders/import/batches/${first}/finish`, { token: other.token, body: { keys: [] } })).status).toBe(404)
    // A second finish changes nothing.
    const again = await app.api<OrderImportBatchFinishResponse>('POST', `/api/orders/import/batches/${first}/finish`, { token: admin.token, body: { keys: [] } })
    expect(again.status).toBe(200)
    expect(again.body.batch).toMatchObject({ added: 3, missing: 0, missingNotListed: 0 })
    await app.api('PUT', `/api/users/${other.user.id}/permissions`, { token: admin.token, body: { overrides: [] } })
  })

  it('gives an upload from an older page (no batch named) a batch of its own request', async () => {
    const res = await app.api<ImportResult>('POST', '/api/orders/import', { token: admin.token, body: { rows: [line('L-16', { colour: 'RAL7016' })] } })
    expect(res.status).toBe(200)
    const rows = await changes('lineKey=L-16&field=colour')
    expect(rows).toHaveLength(1)
    const [batch] = (await batches()).filter((b) => b.id === rows[0].batchId)
    expect(batch).toMatchObject({ source: 'file', fileName: null, changed: 1, fieldChanges: 1 })
    expect(batch.finishedAt).toBeTruthy()
  })

  it('lists the batches newest first with their counts, and filters the changes', async () => {
    const list = await batches()
    expect(list[list.length - 1].id).toBe(first)
    expect(list.find((b) => b.id === second)).toMatchObject({ userName: 'Admin Person', added: 0, changed: 1 })
    // One batch by its id (the one opened), however old.
    expect((await batches(`id=${first}&all=true&limit=1`)).map((b) => b.id)).toEqual([first])

    // By order number (the start of it), field, line (machine), type and the factory's dates.
    expect((await changes('search=ord-l-15&field=material')).map((r) => [r.oldValue, r.newValue])).toEqual([['XYZ', 'XZY']])
    expect((await changes('workCenter=15&field=material')).length).toBe(1)
    expect((await changes('workCenter=16&field=material')).length).toBe(0)
    expect((await changes('orderNumber=ORD-L-17')).map((r) => r.type)).toEqual(['added', 'missing', 'added'])
    const today = calendarDay()
    expect((await changes(`from=${today}&to=${today}&field=material`)).length).toBe(1)
    expect((await changes(`from=${calendarDay(1)}&field=material`)).length).toBe(0)
    expect((await changes(`to=${calendarDay(-1)}`)).length).toBe(0)
    expect((await batches(`to=${calendarDay(-1)}`)).length).toBe(0)

    // A line's whole history, newest first.
    const history = await changes('lineKey=l-15')
    expect(history[history.length - 1]).toMatchObject({ type: 'added', batchId: first })
    expect(history.filter((r) => r.field === 'finishedQty').map((r) => [r.oldValue, r.newValue])).toEqual([
      ['30', '40'],
      ['20', '30'],
      ['10', '20'],
      ['0', '10'],
    ])

    // The quantities left out: everything else of the same list stays, the lines added and removed too.
    const everything = await changes('limit=500')
    const quiet = await changes('limit=500&hideQuantities=true')
    expect(quiet).toEqual(everything.filter((r) => !r.field?.endsWith('Qty')))
    expect(quiet.length).toBeLessThan(everything.length)
    expect(quiet.some((r) => r.type === 'added')).toBe(true)
    expect(await changes('limit=500&hideQuantities=false')).toEqual(everything)

    // Paging.
    const page = await app.api<OrderChangesResponse>('GET', '/api/planning/order-changes?lineKey=L-15&limit=2', { token: admin.token })
    expect(page.body.changes).toHaveLength(2)
    expect(page.body.more).toBe(true)
  })

  it('records an Access sync run: the fields it changed, and the lines it retired', async () => {
    const access = (id: string, material: string, finished: number) => ({
      'Order ID': id,
      Order: `ORD-${id}`,
      'Item ID': `IT-${id}`,
      Item: `Item ${id}`,
      'Work Center': id.replace(/\D/g, ''),
      'Req Q': '1,350',
      'Finished Q': finished,
      'Raw Material Description': material,
    })
    const { runId, run } = await sync([access('L-15', 'ABC', 40), access('L-16', 'XYZ', 0)])
    expect(run).toMatchObject({ status: 'success', retired: 1 })
    const [batch] = (await batches('source=sync')).filter((b) => b.fileName === 'PLANNING-PC · Orders')
    expect(batch).toMatchObject({ source: 'sync', userName: 'Access sync (Planning PC)', rowsInFile: 2, removed: 1 })
    expect(batch.finishedAt).toBeTruthy()
    const synced = await app.db.query<{ sync_run_id: string }>(`SELECT sync_run_id FROM order_import_batches WHERE id = $1`, [batch.id])
    expect(synced.rows[0].sync_run_id).toBe(runId)
    const rows = await changes(`batchId=${batch.id}`)
    expect(rows.find((r) => r.field === 'material')).toMatchObject({ lineKey: 'L-15', oldValue: 'XZY', newValue: 'ABC', userName: 'Access sync (Planning PC)' })
    // The same value read again (1,350 as text) is no change.
    expect(rows.filter((r) => r.field === 'requiredQty' || r.field === 'finishedQty')).toEqual([])
    expect(rows.find((r) => r.type === 'removed')).toMatchObject({ lineKey: 'L-17', note: 'Retired by the Access sync: no longer in the Access table.' })

    // A run that changes nothing is a batch, but not listed unless asked for.
    await sync([access('L-15', 'ABC', 40), access('L-16', 'XYZ', 0)])
    const quiet = (await batches('source=sync&all=true')).length
    expect(quiet).toBe((await batches('source=sync')).length + 1)
  })

  it('records "Remove all current order lines", and the lines that come back after it', async () => {
    const cleared = await app.api<{ removed: number }>('POST', '/api/orders/clear', { token: admin.token })
    expect(cleared.status).toBe(200)
    expect(cleared.body.removed).toBe(2)
    const [batch] = await batches('source=clear')
    expect(batch).toMatchObject({ source: 'clear', userName: 'Admin Person', removed: 2 })
    expect((await changes(`batchId=${batch.id}`)).map((r) => [r.lineKey, r.type]).sort()).toEqual([
      ['L-15', 'removed'],
      ['L-16', 'removed'],
    ])

    const back = await upload([line('L-15', { material: 'ABC', finishedQty: 40 })], { keys: ['L-15'] })
    expect(back.batch).toMatchObject({ added: 1 })
    expect((await changes(`batchId=${back.id}&type=added`))[0]).toMatchObject({ lineKey: 'L-15', note: 'Back in the sheet: the line had been removed.' })
  })

  it('gives the uploader, when the upload ends, what it changed: the material first, then the other fields, then the lines added', async () => {
    // The uploader needs no Planning permission for it: it comes with the finish of the upload itself.
    const res = await upload([line('L-20'), line('L-15', { material: 'QRS', finishedQty: 40, customer: 'Gamma' })], { keys: ['L-15', 'L-20'], fileName: 'orders-friday.xlsx' })
    expect(res.summary?.batch).toMatchObject({ id: res.id, added: 1, changed: 1, fieldChanges: 2, missing: 0 })
    expect(res.summary?.materialChanges).toBe(1)
    expect(res.summary?.more).toBe(false)
    expect(res.summary?.changes.map((c) => [c.lineKey, c.type, c.field, c.oldValue, c.newValue])).toEqual([
      ['L-15', 'changed', 'material', 'ABC', 'QRS'],
      ['L-15', 'changed', 'customer', 'Alpha Racking', 'Gamma'],
      ['L-20', 'added', null, null, null],
    ])
    expect(res.summary?.changes[0]).toMatchObject({ orderNumber: 'ORD-L-15', workCenterCode: '15', fileName: 'orders-friday.xlsx', userName: 'Admin Person' })
    // Finishing again gives the same summary.
    const again = await app.api<OrderImportBatchFinishResponse>('POST', `/api/orders/import/batches/${res.id}/finish`, { token: admin.token, body: { keys: [] } })
    expect(again.body.changes).toEqual(res.summary?.changes)
  })

  it('never stops an import: a history that cannot be written is skipped, the lines are written', async () => {
    await app.db.query('ALTER TABLE order_change_history RENAME TO order_change_history_away')
    try {
      const res = await upload([line('L-15', { material: 'DEF' }), line('L-99')], { finish: false })
      expect(res.imported).toMatchObject({ inserted: 1, updated: 1 })
      const finish = await app.api('POST', `/api/orders/import/batches/${res.id}/finish`, { token: admin.token, body: { keys: ['L-15', 'L-99'] } })
      expect(finish.status).toBe(500)
      const sync1 = await agent<OrderSyncStartResponse>('POST', '/runs', { source: 'x' })
      expect((await agent('POST', `/runs/${sync1.body.runId}/rows`, { rows: [{ 'Order ID': 'L-98', Order: 'ORD-L-98' }] })).status).toBe(200)
      expect((await agent<OrderSyncRun>('POST', `/runs/${sync1.body.runId}/fail`, { message: 'test' })).status).toBe(204)
      expect((await app.api('POST', '/api/orders/clear', { token: admin.token })).status).toBe(200)
    } finally {
      await app.db.query('ALTER TABLE order_change_history_away RENAME TO order_change_history')
    }
    const written = await app.db.query<{ line_key: string; material: string }>(`SELECT line_key, material FROM production_orders WHERE line_key IN ('L-15', 'L-98', 'L-99') ORDER BY line_key`)
    expect(written.rows).toEqual([
      { line_key: 'L-15', material: 'DEF' },
      { line_key: 'L-98', material: '' },
      { line_key: 'L-99', material: 'XYZ' },
    ])
  })

  it('is read with the Planning screen only', async () => {
    expect((await app.api('GET', '/api/planning/order-changes', { token: other.token })).status).toBe(403)
    expect((await app.api('GET', '/api/planning/order-changes/batches', { token: other.token })).status).toBe(403)
    await app.api('PUT', `/api/users/${other.user.id}/permissions`, { token: admin.token, body: { overrides: [{ permission: 'view-planning', granted: true }] } })
    expect((await changes('field=material', other.token)).length).toBeGreaterThan(0)
    await app.api('PUT', `/api/users/${other.user.id}/permissions`, { token: admin.token, body: { overrides: [] } })
  })

  it('keeps its rows: they cannot be deleted', async () => {
    await expect(app.db.query('DELETE FROM order_change_history')).rejects.toThrow()
    await expect(app.db.query('DELETE FROM order_import_batches')).rejects.toThrow()
  })
})

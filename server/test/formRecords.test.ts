// ============================================================================
// Forms: the lines of the Forms page. One item, machine, CUS number and
// factory day to a line, whatever sessions it was inspected in, with the
// production record's quantity of that day; and what was made with no
// inspection is a line too.
// ============================================================================

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { SessionWithOrder } from '@qc/shared/api'
import type { FormRecord, FormRecordsResponse } from '@qc/shared/inspectionSheets'
import type { ProductionOrder } from '@qc/shared/types'
import { TestApp, factoryDay, type Session } from './harness'

const app = new TestApp()
let admin: Session
let inspector: Session
let warehouse: Session
const today = factoryDay()
const before = factoryDay(-3)

const read = (query: Record<string, string>, token = admin.token) => app.api<FormRecordsResponse>('GET', `/api/sessions/form-records?${new URLSearchParams(query)}`, { token })
const find = (rows: FormRecord[], item: string, day = today) => rows.find((r) => r.item === item && r.day === day)

beforeAll(async () => {
  await app.start()
  await app.resetDatabase()
  admin = await app.register('admin', 'Admin')
  inspector = await app.register('insp', 'Inspector One')
  await app.api('POST', '/api/users', { token: admin.token, body: { username: 'store', password: 'Password#1', name: 'Store Keeper', role: 'warehouse' } })
  warehouse = await app.login('store')
  for (const [code, name, process, factory] of [['8', 'Upright line', 'forming', 'Factory 2'], ['31', 'Press', 'forming', 'Factory 2'], ['24', 'Upright line', 'forming', 'Factory 4']]) {
    expect((await app.api('POST', '/api/master/machines', { token: admin.token, body: { code, name, line: 'L', displayName: `${code}-${name}`, process, factory } })).status).toBeLessThan(300)
  }
  await app.api('POST', '/api/orders/import', {
    token: admin.token,
    body: {
      rows: [
        { lineKey: 'S-1', orderNumber: '50001-A', item: 'Upright one', itemCode: 'U1', workCenterCode: '8', customer: 'Beta', drawing: 'D-1' },
        { lineKey: 'S-1b', orderNumber: '50001-A', item: 'Upright one', itemCode: 'U1', workCenterCode: '8', customer: 'Beta', drawing: 'D-1' },
        { lineKey: 'S-2', orderNumber: '50002-B', item: 'Plate two', itemCode: 'P2', workCenterCode: '31', customer: 'Gamma', drawing: 'D-2' },
        { lineKey: 'S-3', orderNumber: '50002-B', item: 'Plate three', itemCode: 'P3', workCenterCode: '31', customer: 'Gamma', drawing: 'D-3' },
        { lineKey: 'S-5', orderNumber: '50001-A', item: 'Upright one', itemCode: 'U1-other', workCenterCode: '8', customer: 'Beta', drawing: 'D-5' },
        { lineKey: 'S-6', orderNumber: '50006-F', item: 'Staged plate', itemCode: 'P6', workCenterCode: '31', customer: 'Beta', drawing: 'D-6' },
        { lineKey: 'S-4', orderNumber: '50004-D', item: 'Upright four', itemCode: 'U4', workCenterCode: '24', customer: 'Delta', drawing: 'D-4' },
      ],
    },
  })
  const lines = (await app.api<ProductionOrder[]>('GET', '/api/orders', { token: admin.token })).body
  const open = async (key: string) => (await app.api<SessionWithOrder>('POST', '/api/sessions', { token: inspector.token, body: { orderId: lines.find((o) => o.lineKey === key)!.id, startQty: 0 } })).body.id
  const sample = async (sessionId: string, actual: number) =>
    expect((await app.api('POST', `/api/sessions/${sessionId}/samples`, {
      token: inspector.token,
      body: {
        submissionId: randomUUID(), drawing: 'D-1', sampleQty: 5, defects: [], coils: [{ coilNumber: 'C-1', thickness: 2 }],
        dimensions: [{ name: 'A', sequence: 1, nominal: 100, tolPlus: 1, tolMinus: 1, actual, unit: 'mm', source: 'manual' }],
      },
    })).status).toBe(201)
  const one = await open('S-1')
  await sample(one, 100.1)
  await sample(one, 100.2)
  // The same item's other order line, in a session of its own.
  const other = await open('S-1b')
  await sample(other, 100.3)
  // Its first sample was three days ago.
  await app.db.query(`UPDATE inspection_samples SET created_at = created_at - interval '3 days' WHERE id = (SELECT id FROM inspection_samples WHERE session_id = $1 ORDER BY index LIMIT 1)`, [one])
  const two = await open('S-2')
  await sample(two, 100)
  await app.db.query(`UPDATE inspection_sessions SET final_qty = 70 WHERE id = $1`, [two])
  await app.db.query(`UPDATE inspection_sessions SET final_qty = 999 WHERE id = $1`, [one])
  await app.db.query(
    `INSERT INTO production_task_records (line_key, erp_record_id, order_number, item, week, work_center_code, work_day, produced_qty, stage_no, stage_qty) VALUES
       ('S-1', '1', 'x', 'x', '51/2026', '08', $1, 40, NULL, NULL),
       ('S-1', '2', 'x', 'x', '51/2026', '8', $1, 25, NULL, NULL),
       ('s-1B', '3', 'x', 'x', '51/2026', '8', $1, 10, NULL, NULL),
       ('S-3', '4', 'x', 'x', '51/2026', '31', $1, 0, 1, 30),
       ('S-3', '5', 'x', 'x', '51/2026', '31', $1, 0, 1, 20),
       ('S-3', '6', 'x', 'x', '51/2026', '31', $1, 0, 2, 45),
       ('S-3', '10', 'x', 'x', '51/2026', '31', $1, 0, 1, 15),
       ('S-9', '7', '50009-Z', 'Not on the order sheet', '50/2026', '24', $1, 12, NULL, NULL),
       ('S-5', '9', 'x', 'x', '51/2026', '8', $1, 33, NULL, NULL),
       ('S-4', '8', 'x', 'x', '50/2026', '24', $1, 0, NULL, NULL)`,
    [today],
  )
  // Stage 1.5 is a stage of its own: its pieces are not added to stage 1's.
  await app.db.query(`UPDATE production_task_records SET stage_fraction = 0.5 WHERE erp_record_id = '10'`)
  await app.db.query(
    `INSERT INTO production_task_records (line_key, erp_record_id, work_center_code, work_day, produced_qty, deleted_at) VALUES ('S-1', '99', '8', $1, 5000, now())`,
    [today],
  )
})
afterAll(() => app.stop())

describe('the lines of the Forms page', () => {
  it('is for whoever reads History', async () => {
    expect((await read({ from: today, to: today }, warehouse.token)).status).toBe(403)
    expect((await read({ from: today, to: today }, inspector.token)).status).toBe(200)
  })

  it('asks for real days, in order, a month at most', async () => {
    for (const [from, to] of [['', ''], ['2026-02-30', '2026-03-01'], [today, before], ['2026-01-01', '2026-02-01']]) expect((await read({ from, to })).status, `${from} ${to}`).toBe(400)
    expect((await read({ from: '2026-01-01', to: '2026-01-31' })).status).toBe(200)
  })

  it('makes one line of an item’s sessions on a machine and day, with that day’s samples', async () => {
    const { body } = await read({ from: today, to: today })
    const r = body.records.find((x) => x.itemCode === 'U1')!
    expect(body.records.filter((x) => x.itemCode === 'U1')).toHaveLength(1)
    expect(r.sessionIds).toHaveLength(2)
    expect(r.samples.map((x) => x.dimensions[0].actual)).toEqual([100.2, 100.3])
    expect(r).toMatchObject({ orderNumber: '50001-A', workCenterCode: '8', factory: 'Factory 2', drawing: 'D-1', inspectorName: 'Inspector One' })
    expect(body.timeZone).toBeTruthy()
    expect(body.truncated).toBe(false)
  })

  it('keeps two items of one name and two codes apart', async () => {
    const { records } = (await read({ from: today, to: today, workCenterCode: '8' })).body
    expect(records.map((r) => [r.itemCode, r.quantity, r.samples.length]).sort()).toEqual([['U1', 75, 2], ['U1-other', 33, 0]])
  })

  it('gives each day of a session a line of its own', async () => {
    const { body } = await read({ from: before, to: today })
    expect(body.records.filter((r) => r.itemCode === 'U1').map((r) => [r.day, r.samples.map((x) => x.dimensions[0].actual)])).toEqual([[today, [100.2, 100.3]], [before, [100.1]]])
  })

  it('counts the pieces from the production record of the day, machine codes and line keys as they are written', async () => {
    const { records } = (await read({ from: before, to: today })).body
    expect(find(records.filter((r) => r.itemCode === 'U1'), 'Upright one')).toMatchObject({ quantity: 75, quantityFrom: 'production', pivot: '51/2026' })
    // Three days ago the record has no row, and the session's closing quantity is of more than that day.
    expect(find(records.filter((r) => r.itemCode === 'U1'), 'Upright one', before)).toMatchObject({ quantity: null, quantityFrom: null })
  })

  it('falls back on the closing quantity when it is of that day alone', async () => {
    expect(find((await read({ from: today, to: today })).body.records, 'Plate two')).toMatchObject({ quantity: 70, quantityFrom: 'closing' })
  })

  it('lists what was made with no inspection, a staged piece counted once', async () => {
    const { records } = (await read({ from: today, to: today })).body
    expect(find(records, 'Plate three')).toMatchObject({ quantity: 50, sessionIds: [], samples: [], orderNumber: '50002-B', drawing: 'D-3' })
    expect(find(records, 'Not on the order sheet')).toMatchObject({ quantity: 12, orderNumber: '50009-Z', factory: 'Factory 4', pivot: '50/2026' })
    // A row that made nothing is no line.
    expect(find(records, 'Upright four')).toBeUndefined()
  })

  it('narrows to a factory, a machine and a CUS number, both records alike', async () => {
    const items = async (q: Record<string, string>) => (await read({ from: today, to: today, ...q })).body.records.map((r) => r.item).sort()
    expect(await items({ factory: 'factory 4' })).toEqual(['Not on the order sheet'])
    expect(await items({ workCenterCode: '31' })).toEqual(['Plate three', 'Plate two'])
    expect(await items({ orderNumber: '50002' })).toEqual(['Plate three', 'Plate two'])
    expect(await items({ orderNumber: '%' })).toEqual([])
    expect(await items({ factory: 'Factory 2', workCenterCode: '08', orderNumber: '-a' })).toEqual(['Upright one', 'Upright one'])
  })

  it('says what stands against the item on its other days, and before its release', async () => {
    await app.db.query(`UPDATE dimension_results SET status = 'Fail' WHERE sample_id = (SELECT x.id FROM inspection_samples x JOIN production_orders o ON o.id = x.order_id WHERE o.line_key = 'S-1' ORDER BY x.created_at LIMIT 1)`)
    await app.db.query(`UPDATE inspection_sessions SET start_qty = 4 WHERE order_id = (SELECT id FROM production_orders WHERE line_key = 'S-1b')`)
    const { records } = (await read({ from: before, to: today })).body
    expect(records.find((r) => r.itemCode === 'U1' && r.day === today)).toMatchObject({ rejectedBefore: 4, otherDays: [{ day: before, what: 'Fail' }] })
    expect(records.find((r) => r.itemCode === 'U1' && r.day === before)).toMatchObject({ rejectedBefore: 0, otherDays: [] })
  })

  it('gives no closing quantity for two sessions of a staged item', async () => {
    const line = (await app.api<ProductionOrder[]>('GET', '/api/orders', { token: admin.token })).body.find((o) => o.lineKey === 'S-6')!
    const add = (seq: number) => app.db.query(
      `WITH s AS (INSERT INTO inspection_sessions (seq, order_id, work_center_code, inspector_id, inspector_name, status, closed_at, final_qty, universal_kind)
                  SELECT $2::int, $1::uuid, '31', id, name, 'Closed', now(), 20, 'staged' FROM users WHERE username = 'insp' RETURNING id, order_id, inspector_id, inspector_name)
       INSERT INTO inspection_samples (session_id, order_id, index, shift, inspector_id, inspector_name, drawing, sample_qty, submission_id)
       SELECT id, order_id, 1, 'A', inspector_id, inspector_name, '', 1, gen_random_uuid() FROM s`, [line.id, seq])
    const got = async () => find((await read({ from: today, to: today })).body.records, 'Staged plate')
    await add(1)
    expect(await got()).toMatchObject({ quantity: 20, quantityFrom: 'closing' })
    await add(2)
    expect(await got()).toMatchObject({ quantity: null, quantityFrom: null })
  })

  it('gives a welding sample its penetrant test, without what was deleted', async () => {
    const sampleId = (await app.db.query<{ id: string }>(`SELECT x.id FROM inspection_samples x JOIN production_orders o ON o.id = x.order_id WHERE o.line_key = 'S-1b'`)).rows[0].id
    const add = async (lot: string, deleted: boolean) =>
      (await app.db.query<{ id: string }>(`INSERT INTO pt_records (sample_id, cleaner_lot, penetrant_lot, developer_lot, connector_coil_number, deleted_at) VALUES ($1, $2, 'PN', 'DV', NULL, CASE WHEN $3 THEN now() END) RETURNING id`, [sampleId, lot, deleted])).rows[0].id
    await add('OLD', true)
    const test = await add(' CL ', false)
    await app.db.query(`INSERT INTO pt_tested_lengths (pt_record_id, seq, length_mm, verdict, deleted_at) VALUES ($1, 2, 80.5, 'Reject / Repair', NULL), ($1, 1, 70, 'Accept', NULL), ($1, 3, 90, 'Accept', now())`, [test])
    await app.db.query(`INSERT INTO pt_consumables (kind, product_name, lot_batch) VALUES ('Cleaner', 'Made-up cleaner', 'cl'), ('Penetrant', 'Not this one', 'CL')`)
    const { records } = (await read({ from: today, to: today, workCenterCode: '8' })).body
    const samples = records.find((r) => r.itemCode === 'U1')!.samples
    expect(samples.map((x) => x.pt)).toEqual([undefined, {
      cleanerLot: 'CL', penetrantLot: 'PN', developerLot: 'DV', cleanerName: 'Made-up cleaner', penetrantName: '', developerName: '', connectorCoil: '', sampleSize: '', indicationType: '', indicationSize: '', finalResult: '', notes: '',
      lengths: [{ lengthMm: 70, accepted: true }, { lengthMm: 80.5, accepted: false }],
    }])
  })

  it('leaves out a deleted session', async () => {
    await app.db.query(`UPDATE inspection_sessions SET deleted_at = now() WHERE order_id = (SELECT id FROM production_orders WHERE line_key = 'S-2')`)
    expect(find((await read({ from: today, to: today })).body.records, 'Plate two')).toBeUndefined()
  })
})

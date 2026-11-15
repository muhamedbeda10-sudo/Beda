// ============================================================================
// Reports — what fills the factory's controlled forms: one session whole, or
// the sessions sampled on one factory day with that day's samples only; each
// sample with its readings, defects and coils. For whoever reads History.
// ============================================================================

import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { SessionWithOrder } from '@qc/shared/api'
import type { InspectionSheetsResponse } from '@qc/shared/inspectionSheets'
import type { ProductionOrder } from '@qc/shared/types'
import { TestApp, type Session, factoryDay } from './harness'

const app = new TestApp()
let admin: Session
let inspector: Session
let warehouse: Session
let first: string
let second: string

const sheets = (query: string, token: string) => app.api<InspectionSheetsResponse>('GET', `/api/sessions/sheets?${query}`, { token })

beforeAll(async () => {
  await app.start()
  await app.resetDatabase()
  admin = await app.register('admin', 'Admin')
  inspector = await app.register('insp', 'Inspector One')
  await app.api('POST', '/api/users', { token: admin.token, body: { username: 'store', password: 'Password#1', name: 'Store Keeper', role: 'warehouse' } })
  warehouse = await app.login('store')
  await app.api('POST', '/api/master/machines', { token: admin.token, body: { code: '31', name: 'Roll Forming', line: 'LM2', displayName: '31-Roll Forming-LM2', process: 'forming', factory: 'Factory 2' } })
  await app.api('POST', '/api/master/machines', { token: admin.token, body: { code: '58', name: 'A. Welding Line', line: 'LM4', displayName: '58-A. Welding Line-LM4', process: 'welding', factory: 'Factory 4' } })
  await app.api('POST', '/api/orders/import', {
    token: admin.token,
    body: {
      rows: [
        { lineKey: 'S-1', orderNumber: '50001-A', item: 'XL Upright 100x70', itemCode: 'UP10070', workCenterCode: '31', customer: 'Beta', drawing: 'D-1' },
        { lineKey: 'S-2', orderNumber: '50002-B', item: 'Base Plate', itemCode: 'BP-1', workCenterCode: '31', customer: 'Gamma', drawing: 'D-2' },
      ],
    },
  })
  const lines = (await app.api<ProductionOrder[]>('GET', '/api/orders', { token: admin.token })).body
  const line = (key: string) => lines.find((o) => o.lineKey === key)!
  const sample = (sessionId: string, actual: number, defects: unknown[] = []) =>
    app.api('POST', `/api/sessions/${sessionId}/samples`, {
      token: inspector.token,
      body: {
        submissionId: randomUUID(),
        drawing: 'D-1',
        sampleQty: 5,
        dimensions: [
          { name: 'A', sequence: 1, nominal: 100, tolPlus: 1, tolMinus: 1, actual, unit: 'mm', source: 'manual' as const },
          { name: 'B', sequence: 2, nominal: 70, tolPlus: 2, tolMinus: 0.5, actual: 70.4, unit: 'mm', source: 'manual' as const },
        ],
        defects,
        coils: [{ coilNumber: 'C-4401', thickness: 2 }],
      },
    })
  first = (await app.api<SessionWithOrder>('POST', '/api/sessions', { token: inspector.token, body: { orderId: line('S-1').id, startQty: 0 } })).body.id
  expect((await sample(first, 100.2)).status).toBe(201)
  expect((await sample(first, 103, [{ defectName: 'Scratch', qty: 2, disposition: 'Hold', notes: '', imageIds: [] }])).status).toBe(201)
  second = (await app.api<SessionWithOrder>('POST', '/api/sessions', { token: inspector.token, body: { orderId: line('S-2').id, startQty: 0 } })).body.id
  expect((await sample(second, 100)).status).toBe(201)
  // The first session's first sample was recorded three days ago: a day's sheet leaves it out.
  await app.db.query(
    `UPDATE inspection_samples SET created_at = created_at - interval '3 days'
      WHERE id = (SELECT id FROM inspection_samples WHERE session_id = $1 ORDER BY index LIMIT 1)`,
    [first],
  )
})
afterAll(() => app.stop())

describe('Reports — the data of a form', () => {
  it('is for whoever reads History', async () => {
    expect((await sheets(`sessionId=${first}`, warehouse.token)).status).toBe(403)
    expect((await sheets(`sessionId=${first}`, inspector.token)).status).toBe(200)
  })

  it('asks for a session or a day, not both and not neither', async () => {
    expect((await sheets('', admin.token)).status).toBe(400)
    expect((await sheets(`sessionId=${first}&day=${factoryDay()}`, admin.token)).status).toBe(400)
    expect((await sheets('day=yesterday', admin.token)).status).toBe(400)
  })

  it('reads one session whole: every sample with its readings, defects and coils', async () => {
    const res = await sheets(`sessionId=${first}`, admin.token)
    expect(res.body.timeZone).toBeTruthy()
    expect(res.body.sessions).toHaveLength(1)
    const s = res.body.sessions[0]
    expect(s).toMatchObject({ orderNumber: '50001-A', item: 'XL Upright 100x70', itemCode: 'UP10070', workCenterCode: '31', machine: '31-Roll Forming-LM2', factory: 'Factory 2', process: 'forming', drawing: 'D-1' })
    expect(s.samples.map((x) => x.index)).toEqual([1, 2])
    expect(s.samples[0].dimensions.map((d) => [d.name, d.nominal, d.tolPlus, d.tolMinus, d.actual, d.status])).toEqual([
      ['A', 100, 1, 1, 100.2, 'Pass'],
      ['B', 70, 2, 0.5, 70.4, 'Pass'],
    ])
    expect(s.samples[1].dimensions[0]).toMatchObject({ name: 'A', actual: 103, status: 'Fail' })
    expect(s.samples[1].defects).toEqual([{ defectName: 'Scratch', qty: 2, disposition: 'Hold', notes: '' }])
    expect(s.samples[0].coils).toEqual([{ coilNumber: 'C-4401', thickness: 2 }])
    expect(s.samples[0].sampleQty).toBe(5)
  })

  it('reads a day: the sessions sampled on it, with that day’s samples only', async () => {
    const today = await sheets(`day=${factoryDay()}`, admin.token)
    expect(today.body.truncated).toBe(false)
    expect(today.body.sessions.map((s) => s.orderNumber).sort()).toEqual(['50001-A', '50002-B'])
    expect(today.body.sessions.find((s) => s.id === first)!.samples.map((x) => x.index)).toEqual([2])
    const before = await sheets(`day=${factoryDay(-3)}`, admin.token)
    expect(before.body.sessions.map((s) => s.id)).toEqual([first])
    expect(before.body.sessions[0].samples.map((x) => x.index)).toEqual([1])
    expect((await sheets(`day=${factoryDay(-10)}`, admin.token)).body.sessions).toEqual([])
  })

  it('narrows a day to a factory or a machine', async () => {
    expect((await sheets(`day=${factoryDay()}&factory=${encodeURIComponent('factory 2')}`, admin.token)).body.sessions).toHaveLength(2)
    expect((await sheets(`day=${factoryDay()}&factory=${encodeURIComponent('Factory 4')}`, admin.token)).body.sessions).toEqual([])
    expect((await sheets(`day=${factoryDay()}&workCenterCode=58`, admin.token)).body.sessions).toEqual([])
  })

  it('leaves out a deleted session', async () => {
    await app.db.query(`UPDATE inspection_sessions SET deleted_at = now() WHERE id = $1`, [second])
    expect((await sheets(`sessionId=${second}`, admin.token)).body.sessions).toEqual([])
    expect((await sheets(`day=${factoryDay()}`, admin.token)).body.sessions.map((s) => s.id)).toEqual([first])
  })
})

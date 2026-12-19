import { randomUUID } from 'node:crypto'
import { beforeAll, afterAll, it, expect } from 'vitest'
import type { ScreenContext } from '@qc/shared/ai'
import type { SavedCustomSheet } from '@qc/shared/inspectionSheets'
import { TestApp, type Session } from './harness'
import { text, runSql } from './aiFake'
import { checkEdit } from '../src/ai/screenTools'

const app = new TestApp()
let admin: Session
beforeAll(async () => {
  await app.start()
  await app.resetDatabase()
  admin = await app.register('admin', 'Admin')
  const saved = await app.api('PUT', '/api/ai/key', { token: admin.token, body: { apiKey: 'sk-ant-api03-' + 'abc9'.repeat(22) } })
  expect(saved.status).toBe(200)
})
afterAll(() => app.stop())

const screen: ScreenContext = {
  token: randomUUID(), page: 'outsource', ids: { itemId: randomUUID() },
  values: { inspectedOn: '2026-01-01', process: 'painting', inspected: 5, counts: { accepted: 5, rejected: 0, hold: 0, concession: 0 }, notes: '', concessionBy: '' },
}

it('validates edits against each save schema and protects ids, counts and versions', () => {
  expect(() => checkEdit(screen, { changes: { version: 8 } })).toThrow()
  expect(() => checkEdit(screen, { changes: { inspected: 4 } })).toThrow()
  expect(() => checkEdit(screen, { changes: { process: 'unknown' } })).toThrow()
  const receiving: ScreenContext = { ...screen, page: 'receiving', values: { poId: randomUUID(), deliveredOn: '2025-05-02', factory: 'A', lines: [{ poLineId: randomUUID(), quantity: 5, notes: '' }], notes: '', supplierDnNo: '', imageIds: [], coils: [] } }
  expect(checkEdit(receiving, { changes: { notes: ' Check ' } })).toEqual({ notes: 'Check' })
  expect(() => checkEdit(receiving, { changes: { poId: randomUUID() } })).toThrow()
  const concession: ScreenContext = { ...screen, page: 'concession', values: { date: '2025-01-01', factories: ['A'], machineIds: [randomUUID()], orderNumber: '1', itemCode: '', item: 'A', description: 'Bent', quantity: '5', categoryId: randomUUID(), concessionBy: 'A', imageIds: [] } }
  expect(checkEdit(concession, { changes: { quantity: '6' } })).toEqual({ quantity: '6' })
  const calibration: ScreenContext = { ...screen, page: 'calibration', values: { name: 'Gauge', kind: 'external', intervalMonths: 3, range: '', deviceCode: '', unit: '', calibrationCode: '', holder: '', resolution: '', manufacturer: '', notes: '' } }
  expect(checkEdit(calibration, { changes: { intervalMonths: 4 } })).toMatchObject({ intervalMonths: 4 })
  expect(() => checkEdit(calibration, { changes: { intervalMonths: 0 } })).toThrow()
})

const sheet = { name: 'Checks', label: 'Weekly', definition: { columns: [{ field: 'coil', label: 'Coil' }] } }
it('streams both previews and only saves an audited version on a separate user request', async () => {
  const token = admin.token
  for (const [name, input, event] of [
    ['propose_edit', { changes: { notes: 'Ready' } }, 'edit_preview'],
    ['propose_sheet', sheet, 'sheet_preview'],
  ] as const) {
    app.model.reply({ content: [{ ...runSql('toolu_01', '', ''), name, input } as ReturnType<typeof runSql>] }, { content: [text('Review the preview.')] })
    const answer = await app.api<string>('POST', '/api/ai/chat', { token, body: { message: name, clientId: randomUUID(), supportsPreviews: true, screen } })
    expect(answer.status).toBe(200)
    expect(answer.body).toContain('event: ' + event)
  }
  expect((await app.db.query('SELECT id FROM ai_turns WHERE screen_context IS NOT NULL')).rows).toHaveLength(0)
  const path = '/api/sessions/custom-sheets'
  expect((await app.api('GET', path, { token })).body).toEqual([])
  expect((await app.api('POST', path, { token, body: { ...sheet, definition: { columns: [{ field: 'sql', label: 'x' }] } } })).status).toBe(400)
  for (const version of [1,2]) {
    const res = await app.api<SavedCustomSheet>('POST', path, { token, body: sheet })
    expect(res.status).toBe(201)
    expect(res.body.version).toBe(version)
  }
  expect((await app.db.query("SELECT id FROM audit_log WHERE entity='CustomSheet'")).rows).toHaveLength(2)
  expect((await app.api('GET', path, { token })).body).toMatchObject([{ version: 2 }, { version: 1 }])
})

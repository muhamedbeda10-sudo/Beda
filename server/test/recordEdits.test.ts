import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { RecordProposal } from '@qc/shared/ai'
import type { ConcessionOptions } from '@qc/shared/concessions'
import { emptyQualityData, type CustomerComplaintData, type NcrData } from '@qc/shared/qualityRecords'
import type { DeliveryNote, PurchaseOrder } from '@qc/shared/receiving'
import { calendarDay } from '@qc/shared/rules'
import type { Machine } from '@qc/shared/types'
import { recordEditTools } from '../src/ai/recordEdits'
import { runSql, text } from './aiFake'
import { TestApp, type Session } from './harness'

// §20 — records changed from the chat: found and drafted by the assistant for
// whoever may change them, saved only by the record's own route on Apply.

const app = new TestApp()
let admin: Session, inspector: Session
const today = calendarDay(new Date())
const day = '2026-10-20'

const post = async <T>(path: string, body: object): Promise<T> => {
  const res = await app.api<T>('POST', path, { token: admin.token, body })
  expect([200, 201], `${path} ${JSON.stringify(res.body)}`).toContain(res.status)
  return res.body
}
/** One tool of a person's assistant, run as an answer runs it. */
async function use(person: Session, name: 'find_records' | 'propose_change', input: object) {
  const proposals: RecordProposal[] = []
  const { handlers } = await recordEditTools(app.db, person.user.id, { timeZone: app.config.FACTORY_TIMEZONE }, (e) => proposals.push(e.proposal))
  const { result } = await handlers[name].run({ type: 'tool_use', id: `toolu_${randomUUID()}`, name, input } as never, {} as never)
  return { content: String(result.content), error: !!result.is_error, proposal: proposals[0] as RecordProposal | undefined }
}
const find = async (kind: string, search: string, person = admin) => {
  const { content, error } = await use(person, 'find_records', { kind, search })
  expect(error, content).toBe(false)
  return (JSON.parse(content) as { records: { id: string; label: string; values: Record<string, unknown>; locked?: string }[] }).records
}
const propose = (kind: string, id: string, changes: object, person = admin) => use(person, 'propose_change', { kind, id, changes })
const apply = (p: RecordProposal, person = admin) => app.api('POST' === p.method ? 'POST' : 'PUT', `/api${p.path}`, { token: person.token, body: p.body })
/** Drafts a change, checks that nothing was saved, applies it and reads the record again. */
async function change(kind: string, search: string, changes: object) {
  const [before] = await find(kind, search)
  const drafted = await propose(kind, before.id, changes)
  expect(drafted.error, drafted.content).toBe(false)
  if (kind !== 'inspection-hold') expect((await find(kind, search))[0].values).toEqual(before.values)
  const saved = await apply(drafted.proposal!)
  expect(saved.status, JSON.stringify(saved.body)).toBe(200)
  // Applied twice, the second meets the version check.
  expect((await apply(drafted.proposal!)).status).toBeGreaterThanOrEqual(400)
  return drafted.proposal!
}

let note: DeliveryNote

beforeAll(async () => {
  await app.start(); await app.resetDatabase()
  admin = await app.register('admin', 'Administrator')
  expect((await app.api('PUT', '/api/ai/key', { token: admin.token, body: { apiKey: 'sk-ant-api03-' + 'abc9'.repeat(22) } })).status).toBe(200)
  expect((await app.api('POST', '/api/users', { token: admin.token, body: { username: 'insp', password: 'Password#1', name: 'insp', role: 'inspector' } })).status).toBe(201)
  inspector = await app.login('insp')

  const po = await post<PurchaseOrder>('/api/receiving/purchase-orders', { poNumber: 'PO-1', supplier: 'Ezz Steel', poDate: '', notes: '', lines: [
    { lineNo: 10, itemCode: 'BRK-100', description: 'Bracket', drawing: '', dimensions: '', quantity: 500, unit: 'pcs', notes: '' }, { lineNo: 20, itemCode: 'COIL-1', description: 'Coil', drawing: '', dimensions: '', quantity: 40, unit: 'ton', notes: '' }] })
  note = await post<DeliveryNote>('/api/receiving/notes', { poId: po.id, factory: 'Factory 1', deliveredOn: day, supplierDnNo: 'S-1', notes: '', submissionId: randomUUID(), imageIds: [],
    lines: po.lines.map((l) => ({ poLineId: l.id, quantity: 10, notes: '' })), coils: [{ coilNumber: 'C-1', weight: 1200, heatNumber: 'H1' }] })
})
afterAll(() => app.stop())

describe('§20 records changed from the chat', () => {
  it('drafts and applies a delivery note’s head, keeping its items and coils', async () => {
    const p = await change('receiving-note', 'PO-1', { supplierDnNo: 'S-2', notes: 'Second truck' })
    expect(p.rows).toEqual([{ label: 'Supplier’s note no.', before: 'S-1', after: 'S-2' }, { label: 'Notes', before: '—', after: 'Second truck' }])
    note = (await app.api<DeliveryNote>('GET', `/api/receiving/notes/${note.id}`, { token: admin.token })).body
    expect([note.supplierDnNo, note.lineItems.length, note.coilList[0].weight]).toEqual(['S-2', 2, 1200])
  })

  it('puts a received item on Hold, then accepts it, each with the decision’s own rules and history', async () => {
    const [line] = await find('receiving-decision', 'BRK-100')
    expect(line).toMatchObject({ label: 'DN-26-0001 · BRK-100', values: { decision: 'pending' } })
    expect((await propose('receiving-decision', line.id, { decision: 'rejected' })).content).toContain('ask the person')
    expect((await propose('receiving-decision', line.id, { decision: 'hold', holdReason: 'Made up' })).content).toContain('holdReason is one of')
    expect((await propose('receiving-decision', line.id, { version: 9 })).content).toContain('Not changed here: version')
    await change('receiving-decision', 'BRK-100', { decision: 'hold', holdReason: 'Missing MTC' })
    const p = await change('receiving-decision', 'BRK-100', { decision: 'accepted', notes: 'MTC came' })
    expect(p.rows).toEqual([{ label: 'Decision', before: 'Hold', after: 'Accepted' }, { label: 'Quantity accepted', before: '—', after: '10' }, { label: 'Why on Hold', before: 'Missing MTC', after: '—' }, { label: 'Notes', before: '—', after: 'MTC came' }])
    note = (await app.api<DeliveryNote>('GET', `/api/receiving/notes/${note.id}`, { token: admin.token })).body
    expect(note.events.filter((e) => e.kind === 'decided').map((e) => [e.fromStatus, e.status])).toEqual([['pending', 'hold'], ['hold', 'accepted']])
    // Its head is the warehouse's no more.
    expect((await find('receiving-note', 'DN-26-0001'))[0].locked).toBeTruthy()
    expect((await propose('receiving-note', note.id, { notes: 'x' })).error).toBe(true)
  })

  it('drafts and applies an outsource visit, an instrument, an NCR, a complaint, a concession and an inspection Hold', async () => {
    const project = await post<{ id: string }>('/api/outsource/projects', { name: 'Tower 7', supplier: 'El Nasr', submissionId: randomUUID() })
    const item = await post<{ id: string }>(`/api/outsource/projects/${project.id}/items`, { submissionId: randomUUID(), name: 'Leg' })
    await post(`/api/outsource/items/${item.id}/inspections`, { inspectedOn: day > today ? today : day, process: 'painting', submissionId: randomUUID(), inspected: 10, counts: { accepted: 8, rejected: 0, hold: 2, concession: 0 }, concessionBy: '', notes: '' })
    const [visit] = await find('outsource-inspection', 'el nasr')
    expect((await propose('outsource-inspection', visit.id, { counts: { accepted: 9 } })).error).toBe(true)
    expect((await change('outsource-inspection', 'Tower', { counts: { accepted: 10, hold: 0 } })).rows).toEqual([{ label: 'Decision', before: 'Accepted: 8, Rejected: 0, Hold: 2, Concession: 0', after: 'Accepted: 10, Rejected: 0, Hold: 0, Concession: 0' }])

    await post('/api/calibration/items', { submissionId: randomUUID(), categoryId: null, name: 'Vernier 150mm', deviceCode: 'D1', manufacturer: '', range: '', resolution: '', tolerance: 0.03, unit: 'mm', departmentId: null, holder: 'Gerges',
      receivedOn: null, kind: 'internal', calibrationCode: 'V.01', lastCalibratedOn: '2025-09-01', intervalMonths: 12, notes: '' })
    await change('calibration-item', 'vernier', { holder: 'Ahmed', intervalMonths: 6 })
    expect((await find('calibration-item', 'V.01'))[0].values).toMatchObject({ holder: 'Ahmed', intervalMonths: 6, tolerance: 0.03 })

    const machine = await post<Machine>('/api/master/machines', { code: '31', name: 'Forming', line: 'LM1', displayName: '31 Forming', process: 'forming', factory: 'Factory 1' })
    await post('/api/orders/import', { rows: [{ lineKey: 'C-1', orderNumber: 'C100', item: 'Upright', itemCode: 'UP80', workCenterCode: '31', customer: 'Alpha Customer' }] })
    await post('/api/ncr', { submissionId: randomUUID(), reference: '', date: day, imageIds: [], data: { ...emptyQualityData('ncr', day) as NcrData, raisedBy: 'Quality', sources: ['Internal audit'], description: 'Burrs on the punched holes', factories: ['Factory 1'], machineIds: [machine.id] } })
    const [ncr] = await find('ncr', 'burrs')
    expect((await propose('ncr', ncr.id, { effectiveness: 'Effective' })).content).toContain('effectivenessDate')
    await change('ncr', 'burrs', { status: 'closed', rootCause: 'Worn punch' })
    expect((await find('ncr', 'burrs'))[0].values).toMatchObject({ status: 'closed', rootCause: 'Worn punch' })
    await post('/api/customer-complaints', { submissionId: randomUUID(), reference: '', date: day, imageIds: [], data: { ...emptyQualityData('customer-complaint', day) as CustomerComplaintData, orderNumber: 'C100', productName: 'Upright', itemCode: 'UP80', issues: ['Dimensions'], description: 'Too short' } })
    await change('customer-complaint', 'too short', { issues: ['Dimensions', 'Packaging'] })
    expect((await find('customer-complaint', 'Alpha'))[0].values.issues).toEqual(['Dimensions', 'Packaging'])

    const category = (await app.api<ConcessionOptions>('GET', '/api/concessions/options', { token: admin.token })).body.categories[0]
    await post('/api/concessions', { submissionId: randomUUID(), date: day, factories: ['Factory 1'], machineIds: [machine.id], orderNumber: 'C100', itemCode: 'UP80', item: 'Upright', description: 'Material approved', quantity: 'all stock', categoryId: category.id, concessionBy: 'محمد مجدي', imageIds: [] })
    expect((await change('concession', 'upright', { quantity: '250 pcs' })).rows).toEqual([{ label: 'Quantity', before: 'all stock', after: '250 pcs' }])

    await app.db.query(`WITH s AS (INSERT INTO inspection_sessions (seq, order_id, work_center_code, inspector_id, inspector_name) SELECT 1, id, '31', $1, 'Admin' FROM production_orders WHERE order_number = 'C100' RETURNING id, order_id),
        m AS (INSERT INTO inspection_samples (session_id, order_id, index, shift, inspector_id, inspector_name, drawing, sample_qty, submission_id) SELECT id, order_id, 1, 'A', $1, 'Admin', '', 10, gen_random_uuid() FROM s RETURNING id)
      INSERT INTO defect_results (sample_id, defect_name, qty, disposition) SELECT id, 'Burr', 10, 'Hold' FROM m`, [admin.user.id])
    const [hold] = await find('inspection-hold', 'C100')
    expect((await propose('inspection-hold', hold.id, { lines: [{ disposition: 'Repair', qty: 4 }] })).content).toContain('add up to the 10 pieces')
    await change('inspection-hold', 'burr', { lines: [{ disposition: 'Repair', qty: 4, notes: 'reworked' }, { disposition: 'Scrap', qty: 6 }] })
    expect(await find('inspection-hold', 'burr')).toEqual([])
    expect((await app.db.query(`SELECT 1 FROM audit_log WHERE action = 'update'`)).rowCount).toBeGreaterThan(8)
  })

  it('offers each person only the records they may change, with an assistant that may read their data', async () => {
    const kindsFor = async (s: Session) => {
      const { tools } = await recordEditTools(app.db, s.user.id, { timeZone: 'UTC' }, () => undefined)
      return tools.length ? ((tools[0].input_schema as unknown as { properties: { kind: { enum: string[] } } }).properties.kind.enum) : []
    }
    expect(await kindsFor(inspector)).toEqual([]) // Not given the assistant.
    const give = (domains: string[]) => app.db.query(`INSERT INTO ai_access (user_id, enabled, domains, monthly_cap_usd) VALUES ($1, true, $2, 10)
      ON CONFLICT (user_id) DO UPDATE SET domains = EXCLUDED.domains`, [inspector.user.id, domains])
    await give(['materials'])
    expect(await kindsFor(inspector)).toEqual(['outsource-inspection'])
    await give(['materials', 'inspection'])
    expect(await kindsFor(inspector)).toEqual(['outsource-inspection', 'inspection-hold'])
    expect((await use(inspector, 'find_records', { kind: 'ncr', search: '' })).error).toBe(true)
    expect((await use(inspector, 'propose_change', { kind: 'receiving-decision', id: note.lineItems[0].id, changes: { decision: 'accepted' } })).error).toBe(true)
  })

  it('streams the draft in an answer and tells the model it only drafts', async () => {
    const [line] = await find('receiving-decision', 'COIL-1')
    app.model.reply({ content: [{ ...runSql('toolu_01', '', ''), name: 'propose_change', input: { kind: 'receiving-decision', id: line.id, changes: { decision: 'accepted' } } } as ReturnType<typeof runSql>] }, { content: [text('Press Apply.')] })
    const answer = await app.api<string>('POST', '/api/ai/chat', { token: admin.token, body: { message: 'accept the coil', clientId: randomUUID(), supportsPreviews: true } })
    expect(answer.status).toBe(200)
    expect(answer.body).toContain('event: record_preview')
    expect(answer.body).toContain('DN-26-0001 · COIL-1')
    expect(app.model.calls.at(-1)!.body).toContain('# Changing records')
    expect((await find('receiving-decision', 'COIL-1'))[0].values.decision).toBe('pending')
  })
})

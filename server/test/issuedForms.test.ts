// ============================================================================
// Forms: issuing a form. Administrators alone; once for one press; with the
// records as they are now; and never changed or removed after. The assistant
// proposes, and a figure it made up is held back.
// ============================================================================

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { SessionWithOrder } from '@qc/shared/api'
import type { GPage } from '@qc/shared/formPages'
import type { FormRecord, FormRecordsResponse } from '@qc/shared/inspectionSheets'
import type { FormAssistResponse, IssuedForm, IssuedFormsResponse, IssueFormRequest } from '@qc/shared/issuedForms'
import type { ProductionOrder } from '@qc/shared/types'
import { text } from './aiFake'
import { setUp, type People } from './automationsKit'
import { TestApp, factoryDay } from './harness'

const app = new TestApp()
let p: People
let record: FormRecord
const today = factoryDay()
const PATH = '/api/issued-forms'

const page = (qty = '40'): GPage => ({
  name: 'F-Q-02-04', cols: [1, 1], rows: [1, 1],
  images: [{ src: '/forms/upright-section.png', w: 1480, h: 920, r: 0, c: 0, rs: 1, cs: 1 }],
  cells: [
    { r: 0, c: 0, v: 'Total Quantity', bold: true },
    { r: 0, c: 1, v: qty, name: 'Total Quantity' },
    { r: 1, c: 0, cs: 2, v: 'Remarks : checked', name: 'Remarks', lead: 'Remarks : ' },
  ],
})
const source = (r = record) => ({ from: today, to: today, keys: [r.key] })
const body = (over: Partial<IssueFormRequest> = {}): IssueFormRequest => ({ submissionId: randomUUID(), codes: ['F-Q-02-04'], source: source(), records: [record], pages: [page()], edits: [], ...over })
const issue = (b: IssueFormRequest, token = p.owner.token) => app.api<IssuedForm & { message?: string }>('POST', PATH, { token, body: b })
const read = async () => (await app.api<FormRecordsResponse>('GET', `/api/sessions/form-records?from=${today}&to=${today}`, { token: p.owner.token })).body.records.find((r) => r.item === 'Plate two')!
const count = async () => Number((await app.db.query('SELECT count(*) AS n FROM issued_forms')).rows[0].n)

beforeAll(async () => {
  await app.start()
  p = await setUp(app)
  await app.api('POST', '/api/orders/import', { token: p.owner.token, body: { rows: [{ lineKey: 'S-1', orderNumber: '50002-B', item: 'Plate two', itemCode: 'P2', workCenterCode: '31', customer: 'Gamma', drawing: 'D-2' }, { lineKey: 'S-2', orderNumber: '50002-b', item: 'Plate three', itemCode: 'P3', workCenterCode: '31', customer: 'Gamma', drawing: 'D-3' }] } })
  await app.db.query(`INSERT INTO production_task_records (line_key, erp_record_id, order_number, item, week, work_center_code, work_day, produced_qty) VALUES ('S-2', '1', 'x', 'x', '51/2026', '31', $1, 12)`, [today])
  const order = (await app.api<ProductionOrder[]>('GET', '/api/orders', { token: p.owner.token })).body.find((o) => o.lineKey === 'S-1')!
  const session = (await app.api<SessionWithOrder>('POST', '/api/sessions', { token: p.creator.token, body: { orderId: order.id, startQty: 0 } })).body.id
  expect((await app.api('POST', `/api/sessions/${session}/samples`, {
    token: p.creator.token,
    body: { submissionId: randomUUID(), drawing: 'D-2', sampleQty: 5, defects: [], coils: [{ coilNumber: 'C-1', thickness: 2 }], dimensions: [{ name: 'A', sequence: 1, nominal: 100, tolPlus: 1, tolMinus: 1, actual: 100.2, unit: 'mm', source: 'manual' }] },
  })).status).toBe(201)
  record = await read()
  expect(record).toBeDefined()
})
afterAll(() => app.stop())

describe('who may', () => {
  it('administrators only, by role', async () => {
    const { rows } = await app.db.query(`SELECT role FROM role_permissions WHERE permission = 'issue-forms'`)
    expect(rows).toEqual([{ role: 'admin' }])
    for (const someone of [p.plain, p.creator, p.viewer]) {
      expect((await issue(body(), someone.token)).status).toBe(403)
      expect((await app.api('GET', PATH, { token: someone.token })).status).toBe(403)
      expect((await app.api('GET', `${PATH}/${randomUUID()}`, { token: someone.token })).status).toBe(403)
      expect((await app.api('POST', `${PATH}/assist`, { token: someone.token, body: {} })).status).toBe(403)
    }
    expect(await count()).toBe(0)
  })
})

describe('issuing', () => {
  it('keeps the pages, the records, the changes, the person and the time, and gives them back', async () => {
    const edits = [{ cell: '0:0:1', name: 'Total Quantity', from: '40', to: '45', by: 'hand' as const }]
    const made = await issue(body({ pages: [page('45')], edits }))
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(made.body).toMatchObject({ codes: ['F-Q-02-04'], day: today, orderNumber: '50002-B', items: ['Plate two'], editCount: 1, issuedByName: p.owner.user.name, edits, pages: [page('45')] })
    expect(made.body.records).toEqual([record])
    const again = await app.api<IssuedForm>('GET', `${PATH}/${made.body.id}`, { token: p.admin2.token })
    expect(again.body).toEqual(made.body)
    // The production and the quality records are as they were.
    expect(await read()).toEqual(record)
  })

  it('one press is one issue, however often it arrives', async () => {
    const before = await count()
    const b = body()
    const answers = await Promise.all([issue(b), issue(b), issue(b)])
    expect(new Set(answers.map((a) => a.body.id)).size).toBe(1)
    expect(answers.map((a) => a.status).sort()).toEqual([200, 200, 201])
    expect(await count()).toBe(before + 1)
    expect((await issue(b, p.admin2.token)).status).toBe(409)
  })

  it('refuses a change that the pages do not show, that is not of a value, or a cell changed twice', async () => {
    const e = { cell: '0:0:1', name: 'Total Quantity', from: '40', to: '45', by: 'hand' as const }
    const before = await count()
    expect((await issue(body({ edits: [e] }))).status).toBe(400)
    expect((await issue(body({ edits: [{ ...e, cell: '0:0:0', to: 'Total Quantity' }] }))).status).toBe(400)
    expect((await issue(body({ pages: [page('45')], edits: [e, e] }))).status).toBe(400)
    expect((await issue(body({ edits: [{ cell: '0:1:0', name: 'Remarks', from: '', to: 'checked', by: 'assistant' }] }))).status).toBe(201)
    expect(await count()).toBe(before + 1)
  })

  it('refuses drawings from elsewhere, a form that is not the app’s, and what a page does not hold', async () => {
    const img = { src: 'https://example.com/x.png', w: 1, h: 1, r: 0, c: 0, rs: 1, cs: 1 }
    expect((await issue(body({ pages: [{ ...page(), images: [img] }] }))).status).toBe(400)
    expect((await issue(body({ codes: ['F-X-99-99'] }))).status).toBe(400)
    expect((await issue(body({ codes: ['F-PD-03-11'] }))).status).toBe(400)
    expect((await issue(body({ pages: [{ ...page(), html: '<b>' } as GPage] }))).status).toBe(400)
  })

  it('takes the longest texts and names a form can have', async () => {
    const long = page()
    long.cells[2] = { ...long.cells[2], v: 'Remarks : …', cut: `Remarks : ${'ط'.repeat(15_000)}`, name: 'n'.repeat(900) }
    expect((await issue(body({ pages: [long] }))).status).toBe(201)
  })

  it('takes together what the page lets be ticked together: a CUS number written in another case', async () => {
    const both = (await app.api<FormRecordsResponse>('GET', `/api/sessions/form-records?from=${today}&to=${today}`, { token: p.owner.token })).body.records.filter((r) => r.orderNumber.toLowerCase() === '50002-b')
    expect(new Set(both.map((r) => r.orderNumber)).size).toBe(2)
    const made = await issue(body({ records: both, source: { from: today, to: today, keys: both.map((r) => r.key) } }))
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    expect(made.body.items).toEqual(expect.arrayContaining(['Plate two', 'Plate three']))
  })

  it('refuses a record that changed since the form was opened', async () => {
    const before = await count()
    const old = body({ records: [{ ...record, quantity: 7 }] })
    const answer = await issue(old)
    expect(answer.status).toBe(409)
    expect((await issue(body({ source: { ...source(), keys: ['gone'] } }))).status).toBe(409)
    expect(await count()).toBe(before)
  })

  it('an issued form is never changed or removed', async () => {
    await expect(app.db.query(`UPDATE issued_forms SET machine = 'x'`)).rejects.toThrow(/not changed/)
    await expect(app.db.query('DELETE FROM issued_forms')).rejects.toThrow()
  })

  it('is in the audit log', async () => {
    const { rows } = await app.db.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity = 'IssuedForm'`)
    expect(rows[0].n).toBe(await count())
  })
})

describe('the list', () => {
  const list = async (q: string) => (await app.api<IssuedFormsResponse>('GET', `${PATH}?${q}`, { token: p.owner.token })).body.forms
  it('is newest first, searched by words, number and day', async () => {
    const all = await list('')
    expect(all.map((f) => f.number)).toEqual(all.map((f) => f.number).sort((a, b) => b - a))
    expect(await list('q=50002')).toHaveLength(all.length)
    expect(await list('q=plate')).toHaveLength(all.length)
    expect(await list('q=%25')).toEqual([])
    expect((await list(`q=%23${all[0].number}`)).map((f) => f.id)).toContain(all[0].id)
    expect(await list(`from=${factoryDay(1)}`)).toEqual([])
    expect((await list(`before=${all[0].number}`)).map((f) => f.id)).toEqual(all.slice(1).map((f) => f.id))
  })
})

describe('the assistant', () => {
  beforeEach(() => app.model.reset())
  const fields = [{ cell: '0:0:1', name: 'Total Quantity', value: '40' }, { cell: '0:1:0', name: 'Remarks', value: 'checked' }]
  const ask = (request: string, over = {}) => app.api<FormAssistResponse>('POST', `${PATH}/assist`, { token: p.owner.token, body: { source: source(), fields, request, before: [], ...over } })
  const says = (changes: { cell: string; to: string }[]) => app.model.reply({ content: [text(JSON.stringify({ reply: 'Done.', changes }))], usage: { input_tokens: 100, output_tokens: 50 } })

  it('is sent the form and its own records alone; what it proposes is given back, and nothing is saved', async () => {
    const before = await count()
    says([{ cell: '0:0:1', to: '45' }, { cell: '0:1:0', to: 'checked' }, { cell: '9:9:9', to: 'x' }])
    const answer = await ask('اكتب الكمية ٤٥')
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(answer.body).toEqual({ reply: 'Done.', changes: [{ cell: '0:0:1', to: '45' }], refused: [] })
    const sent = JSON.stringify(app.model.calls[0].params.messages)
    expect(sent).toContain('Plate two')
    expect(await count()).toBe(before)
  })

  it('a figure from nowhere is held back; one from the records is not', async () => {
    says([{ cell: '0:0:1', to: '77' }, { cell: '0:1:0', to: 'A is 100.2' }])
    expect((await ask('fill what is missing')).body).toMatchObject({ changes: [{ cell: '0:1:0', to: 'A is 100.2' }], refused: [{ cell: '0:0:1', to: '77' }] })
  })

  it('the digits of an id or of a raw time are no figure of the record, and the assistant is not sent them', async () => {
    const id = record.sessionIds[0]
    const digits = /\d{2,}/.exec(id.replace(/^0+/, ''))![0]
    const known = [today, '50002', '100.2', '40', '45', '31'].join(' ')
    if (!known.includes(digits)) {
      says([{ cell: '0:0:1', to: digits }])
      expect((await ask('do it')).body.refused).toHaveLength(1)
    } else says([])
    if (!app.model.calls.length) await ask('do it')
    expect(JSON.stringify(app.model.calls[0].params.messages)).not.toContain(id)
  })

  it('its own earlier words do not make a figure known', async () => {
    says([{ cell: '0:0:1', to: '77' }])
    expect((await ask('do it', { before: [{ request: 'how many?', reply: 'Perhaps 77.' }] })).body.refused).toHaveLength(1)
  })

  it('an administrator who was not given the assistant is refused', async () => {
    const answer = await app.api('POST', `${PATH}/assist`, { token: p.admin2.token, body: { source: source(), fields, request: 'x', before: [] } })
    expect(answer.status).toBeGreaterThanOrEqual(400)
    expect(app.model.calls).toHaveLength(0)
  })
})

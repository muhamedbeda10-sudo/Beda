import { randomUUID, createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ColumnValuesResponse } from '@qc/shared/api'
import type { Concession, ConcessionListResponse, ConcessionOptions, CreateConcessionRequest } from '@qc/shared/concessions'
import { emptyLabTest, type LabTestData, type LabTestList } from '@qc/shared/lab'
import type { DeliveryNoteList, PurchaseOrder, PurchaseOrderList, ReceivedItemList } from '@qc/shared/receiving'
import type { CreateScrapRequest, ScrapListResponse, ScrapOptions } from '@qc/shared/scrap'
import type { Supplier, SupplierList, SupplierRatingList } from '@qc/shared/suppliers'
import type { ImageAsset, Machine } from '@qc/shared/types'
import { TestApp, tinyJpeg, type Session } from './harness'

// Excel's column filter and sort on the plain logs (concessions, lab tests,
// scrap, suppliers, periodic ratings): a column's ticked values and its text
// search filter the whole record on the server, a header sorts it either way,
// and a column's menu lists its values with their counts under every other
// filter but its own. A column a list does not have is refused.

const app = new TestApp()
let admin: Session
let inspector: Session
let seed = 1

const cf = (filters: Record<string, { values?: string[]; except?: string[]; contains?: string; search?: string }>) => `cf=${encodeURIComponent(JSON.stringify(filters))}`
const get = async <T>(path: string) => {
  const res = await app.api<T>('GET', path, { token: admin.token })
  expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(200)
  return res.body
}
const values = async (path: string) => (await get<ColumnValuesResponse>(path)).values

async function upload(user: Session) {
  const bytes = tinyJpeg(seed++)
  const form = new FormData()
  form.append('file', new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg')
  for (const [k, v] of Object.entries({ originalFilename: 'photo.jpg', width: '10', height: '10', sha256: createHash('sha256').update(bytes).digest('hex'), thumbnailDataUrl: 'data:image/jpeg;base64,AAAA' })) form.append(k, v)
  const res = await app.api<ImageAsset>('POST', '/api/images', { token: user.token, raw: form })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body.id
}

let press: Machine
beforeAll(async () => {
  await app.start()
  await app.resetDatabase()
  admin = await app.register('admin', 'Administrator')
  expect((await app.api('POST', '/api/users', { token: admin.token, body: { username: 'inspector', password: 'Password#1', name: 'inspector', role: 'inspector' } })).status).toBe(201)
  inspector = await app.login('inspector')
  press = (await app.api<Machine>('POST', '/api/master/machines', { token: admin.token, body: { code: '21', name: 'Press 400 T', line: 'LM3', displayName: '3-Press 400 T-ID-21', process: 'forming', factory: 'LM3' } })).body
  expect((await app.api('POST', '/api/orders/import', { token: admin.token, body: { rows: [
    { lineKey: 'F-1', orderNumber: 'C100', item: 'Upright', itemCode: 'UP80', workCenterCode: '21', customer: 'Alpha Customer' },
  ] } })).status).toBe(200)
})
afterAll(() => app.stop())

describe('concessions', () => {
  beforeAll(async () => {
    const category = (await get<ConcessionOptions>('/api/concessions/options')).categories.find((c) => c.name === 'Material Change')!
    const rows: Array<Partial<CreateConcessionRequest>> = [
      { date: '2026-10-20', quantity: '12 pcs', concessionBy: 'Ali' },
      { date: '2026-10-22', quantity: 'all stock', concessionBy: 'Mona' },
      { date: '2026-10-21', quantity: '5 pcs', concessionBy: 'Ali' },
    ]
    for (const row of rows) {
      const body: CreateConcessionRequest = {
        submissionId: randomUUID(), date: '2026-10-22', factories: ['LM3'], machineIds: [press.id], orderNumber: 'C100', itemCode: 'UP80', item: 'Upright',
        description: 'Material approved by customer email', quantity: '', categoryId: category.id, concessionBy: '', imageIds: [], ...row,
      }
      const res = await app.api<Concession>('POST', '/api/concessions', { token: admin.token, body })
      expect(res.status, JSON.stringify(res.body)).toBe(201)
    }
  })

  it('filters by ticked values and by text, over the whole record', async () => {
    const byAli = await get<ConcessionListResponse>(`/api/concessions?${cf({ concessionBy: { values: ['Ali'] } })}`)
    expect(byAli.total).toBe(2)
    expect(byAli.concessions.map((c) => c.quantity).sort()).toEqual(['12 pcs', '5 pcs'])
    expect((await get<ConcessionListResponse>(`/api/concessions?${cf({ quantity: { contains: 'STOCK' } })}`)).concessions.map((c) => c.concessionBy)).toEqual(['Mona'])
    expect((await get<ConcessionListResponse>(`/api/concessions?${cf({ concessionBy: { except: ['Ali'] } })}`)).total).toBe(1)
    expect((await get<ConcessionListResponse>(`/api/concessions?${cf({ concessionBy: { values: [] } })}`)).total).toBe(0)
    // One row a page, sorted so Mona's is last: the filter is the whole record's, not the first page's.
    const page = await get<ConcessionListResponse>(`/api/concessions?limit=1&sort=date:asc&${cf({ concessionBy: { values: ['Mona'] } })}`)
    expect([page.total, page.concessions.map((c) => c.quantity)]).toEqual([1, ['all stock']])
  })

  it('sorts by a column either way', async () => {
    expect((await get<ConcessionListResponse>('/api/concessions?sort=date:asc')).concessions.map((c) => c.date)).toEqual(['2026-10-20', '2026-10-21', '2026-10-22'])
    expect((await get<ConcessionListResponse>('/api/concessions?sort=date:desc')).concessions.map((c) => c.date)).toEqual(['2026-10-22', '2026-10-21', '2026-10-20'])
    expect((await get<ConcessionListResponse>('/api/concessions?sort=quantity:asc')).concessions.map((c) => c.quantity)).toEqual(['12 pcs', '5 pcs', 'all stock'])
  })

  it('lists a column’s values with counts, leaving its own filter out but keeping the others', async () => {
    expect(await values('/api/concessions/values?column=concessionBy')).toEqual([{ value: 'Ali', count: 2 }, { value: 'Mona', count: 1 }])
    expect(await values(`/api/concessions/values?column=concessionBy&${cf({ concessionBy: { values: ['Ali'] } })}`)).toEqual([{ value: 'Ali', count: 2 }, { value: 'Mona', count: 1 }])
    expect(await values(`/api/concessions/values?column=concessionBy&${cf({ quantity: { values: ['all stock'] } })}`)).toEqual([{ value: 'Mona', count: 1 }])
    expect(await values('/api/concessions/values?column=date')).toEqual([{ value: '2026-10-20', count: 1 }, { value: '2026-10-21', count: 1 }, { value: '2026-10-22', count: 1 }])
    expect(await values('/api/concessions/values?column=quantity&search=pcs')).toEqual([{ value: '12 pcs', count: 1 }, { value: '5 pcs', count: 1 }])
  })

  it('refuses a column the list does not have, and filters it cannot read', async () => {
    expect((await app.api('GET', '/api/concessions?sort=password:asc', { token: admin.token })).status).toBe(400)
    expect((await app.api('GET', `/api/concessions?${cf({ password: { values: ['x'] } })}`, { token: admin.token })).status).toBe(400)
    expect((await app.api('GET', '/api/concessions?cf=not-json', { token: admin.token })).status).toBe(400)
    expect((await app.api('GET', '/api/concessions/values?column=password', { token: admin.token })).status).toBe(400)
  })
})

describe('lab tests', () => {
  beforeAll(async () => {
    const test = (patch: Partial<LabTestData>): LabTestData => ({
      ...emptyLabTest('2026-07-16', 'Awny Erian', 'GALDABINI - Quasar 200 T'),
      specimenType: 'Black Sheet', specimenCode: '456596-0-0-0', size: '2.4 mm', grade: 'S420MC', certificate: 'Link Misr', cusNo: '20121',
      specimens: [{ tensile: 511.7, yield: 423.6, elongation: 31.6 }, { tensile: 509.5, yield: 408.9, elongation: 33.2 }, { tensile: 510.8, yield: 405.7, elongation: 25.1 }],
      indenter: '120° Diamond Indenter', hardnessScale: 'HRC', hardness: 2, mtcTensile: 524, mtcYield: 430, mtcElongation: 23, ...patch,
    })
    for (const patch of [{ specimenCode: 'B-2', size: '3 mm' }, { specimenCode: 'A-1' }, { specimenCode: 'C-3' }]) {
      const res = await app.api('POST', '/api/lab', { token: admin.token, body: { ...test(patch), submissionId: randomUUID() } })
      expect(res.status, JSON.stringify(res.body)).toBe(201)
    }
  })

  it('filters, sorts and lists a column’s values', async () => {
    const thin = await get<LabTestList>(`/api/lab?${cf({ size: { values: ['2.4 mm'] } })}`)
    expect(thin.tests.map((t) => t.specimenCode).sort()).toEqual(['A-1', 'C-3'])
    expect((await get<LabTestList>('/api/lab?sort=specimenCode:desc')).tests.map((t) => t.specimenCode)).toEqual(['C-3', 'B-2', 'A-1'])
    expect((await get<LabTestList>('/api/lab?sort=specimenCode:asc')).tests.map((t) => t.specimenCode)).toEqual(['A-1', 'B-2', 'C-3'])
    expect(await values('/api/lab/values?column=size')).toEqual([{ value: '2.4 mm', count: 2 }, { value: '3 mm', count: 1 }])
    expect(await values(`/api/lab/values?column=specimenCode&${cf({ size: { values: ['3 mm'] } })}`)).toEqual([{ value: 'B-2', count: 1 }])
    expect((await app.api('GET', '/api/lab/values?column=nope', { token: admin.token })).status).toBe(400)
  })
})

describe('scrap', () => {
  beforeAll(async () => {
    const type = (await app.api<ScrapOptions>('GET', '/api/scrap/options', { token: inspector.token })).body.types.find((t) => t.name === 'Coarse scrap')!
    for (const [date, weightKg] of [['2026-10-20', 513.25], ['2026-10-21', 80], ['2026-10-22', 1200.5]] as const) {
      const body: CreateScrapRequest = {
        submissionId: randomUUID(), date, factory: 'LM3', machineId: press.id, scrapTypeId: type.id, weightKg, responsiblePerson: '',
        inspectorId: inspector.user.id, cardImageId: await upload(inspector), boxImageId: await upload(inspector),
      }
      const res = await app.api('POST', '/api/scrap', { token: inspector.token, body })
      expect(res.status, JSON.stringify(res.body)).toBe(201)
    }
  })

  it('sorts a figure as a number and filters by its text as shown', async () => {
    expect((await get<ScrapListResponse>('/api/scrap?sort=weight:asc')).records.map((r) => r.weightKg)).toEqual([80, 513.25, 1200.5])
    expect((await get<ScrapListResponse>('/api/scrap?sort=weight:desc')).records.map((r) => r.weightKg)).toEqual([1200.5, 513.25, 80])
    const two = await get<ScrapListResponse>(`/api/scrap?${cf({ weight: { values: ['80', '1200.5'] } })}`)
    expect(two.records.map((r) => r.weightKg).sort((a, b) => a - b)).toEqual([80, 1200.5])
    expect(await values('/api/scrap/values?column=weight')).toEqual([{ value: '80', count: 1 }, { value: '513.25', count: 1 }, { value: '1200.5', count: 1 }])
    expect(await values(`/api/scrap/values?column=date&${cf({ weight: { values: ['80'] } })}`)).toEqual([{ value: '2026-10-21', count: 1 }])
  })
})

describe('suppliers and periodic ratings', () => {
  let steel: Supplier
  beforeAll(async () => {
    const add = async (name: string, contactName: string) => {
      const res = await app.api<Supplier>('POST', '/api/suppliers', { token: admin.token, body: { name, supplies: 'Coils', info: { contactName }, notes: '', submissionId: randomUUID() } })
      expect(res.status, JSON.stringify(res.body)).toBe(201)
      return res.body
    }
    steel = await add('Steel Co', 'Ahmed')
    const bolts = await add('Bolts Co', 'Sara')
    await add('Paint Co', 'Ahmed')
    for (const [s, period, quality] of [[steel, '2025', 90], [bolts, '2025', 60], [steel, '2024', 70]] as const) {
      const res = await app.api('POST', `/api/suppliers/${s.id}/ratings`, { token: admin.token, body: { period, ratedOn: `${period}-12-31`, quality, price: 70, delivery: 80, terms: null, ratedBy: 'Yasser', notes: '', submissionId: randomUUID() } })
      expect(res.status, JSON.stringify(res.body)).toBe(201)
    }
  })

  it('filters and sorts the suppliers, and the status cards follow the column filters', async () => {
    const ahmed = await get<SupplierList>(`/api/suppliers?${cf({ contact: { values: ['Ahmed'] } })}`)
    expect(ahmed.suppliers.map((s) => s.name)).toEqual(['Paint Co', 'Steel Co'])
    expect(ahmed.total).toBe(2)
    expect(ahmed.counts.total).toBe(2)
    expect((await get<SupplierList>('/api/suppliers?sort=name:desc')).suppliers.map((s) => s.name)).toEqual(['Steel Co', 'Paint Co', 'Bolts Co'])
    expect(await values('/api/suppliers/values?column=contact')).toEqual([{ value: 'Ahmed', count: 2 }, { value: 'Sara', count: 1 }])
    expect(await values(`/api/suppliers/values?column=name&${cf({ contact: { values: ['Sara'] } })}`)).toEqual([{ value: 'Bolts Co', count: 1 }])
    expect((await app.api('GET', '/api/suppliers/values?column=nope', { token: admin.token })).status).toBe(400)
  })

  it('filters and sorts the periodic ratings', async () => {
    expect((await get<SupplierRatingList>('/api/suppliers/ratings?sort=quality:asc')).ratings.map((r) => r.quality)).toEqual([60, 70, 90])
    expect((await get<SupplierRatingList>('/api/suppliers/ratings?sort=quality:desc')).ratings.map((r) => r.quality)).toEqual([90, 70, 60])
    const ofSteel = await get<SupplierRatingList>(`/api/suppliers/ratings?${cf({ supplier: { values: ['Steel Co'] } })}`)
    expect(ofSteel.ratings.map((r) => r.period)).toEqual(['2025', '2024'])
    expect(await values('/api/suppliers/ratings/values?column=period')).toEqual([{ value: '2024', count: 1 }, { value: '2025', count: 2 }])
    expect(await values('/api/suppliers/ratings/values?column=ratedOn')).toEqual([{ value: '2024-12-31', count: 1 }, { value: '2025-12-31', count: 2 }])
    expect(await values(`/api/suppliers/ratings/values?column=supplier&${cf({ period: { values: ['2024'] } })}`)).toEqual([{ value: 'Steel Co', count: 1 }])
    expect(steel.id).toBeTruthy()
  })
})

describe('receiving: purchase orders, delivery notes and their items', () => {
  // Three POs, each with one delivery: on a page of one row, the value asked for is on the last page unfiltered.
  const suppliers = ['Ezz Steel', 'Arab Steel', 'Zamil Coils']
  beforeAll(async () => {
    for (const [n, supplier] of suppliers.entries()) {
      const po = await app.api<PurchaseOrder>('POST', '/api/receiving/purchase-orders', { token: admin.token, body: {
        poNumber: `PO-CF-${n}`, supplier, poDate: `2026-10-0${n + 1}`, notes: '',
        lines: [{ lineNo: 10, itemCode: `ITEM-${n}`, description: 'Bracket', drawing: '', dimensions: '', quantity: [500, 40, 1200][n], unit: 'pcs', notes: '' }],
      } })
      expect(po.status, JSON.stringify(po.body)).toBe(201)
      const note = await app.api('POST', '/api/receiving/notes', { token: admin.token, body: {
        poId: po.body.id, factory: `Factory ${n + 1}`, deliveredOn: `2026-10-1${n}`, supplierDnNo: `DN-${n}`, notes: '',
        lines: [{ poLineId: po.body.lines[0].id, quantity: 10 * (n + 1), notes: '' }], coils: [], imageIds: [], submissionId: randomUUID(),
      } })
      expect(note.status, JSON.stringify(note.body)).toBe(201)
    }
  })

  it('finds a value past the first page of the purchase orders, sorts a figure as a number, and lists the values', async () => {
    const first = await get<PurchaseOrderList>('/api/receiving/purchase-orders?limit=1&sort=poNumber:asc')
    expect([first.total, first.orders.map((o) => o.supplier)]).toEqual([3, ['Ezz Steel']])
    const last = await get<PurchaseOrderList>(`/api/receiving/purchase-orders?limit=1&sort=poNumber:asc&${cf({ supplier: { values: ['Zamil Coils'] } })}`)
    expect([last.total, last.orders.map((o) => o.poNumber)]).toEqual([1, ['PO-CF-2']])
    expect((await get<PurchaseOrderList>('/api/receiving/purchase-orders?sort=quantity:asc')).orders.map((o) => o.quantity)).toEqual([40, 500, 1200])
    expect(await values('/api/receiving/purchase-orders/values?column=supplier&search=steel')).toEqual([{ value: 'Arab Steel', count: 1 }, { value: 'Ezz Steel', count: 1 }])
  })

  it('finds a value past the first page of the delivery notes and of their items', async () => {
    const notes = await get<DeliveryNoteList>(`/api/receiving/notes?limit=1&sort=deliveredOn:desc&${cf({ factory: { values: ['Factory 1'] } })}`)
    expect([notes.total, notes.notes.map((d) => d.supplier)]).toEqual([1, ['Ezz Steel']])
    const items = await get<ReceivedItemList>(`/api/receiving/items?limit=1&sort=deliveredOn:desc&${cf({ supplier: { search: 'steel', except: ['Arab Steel'] } })}`)
    expect([items.total, items.items.map((i) => i.itemCode)]).toEqual([1, ['ITEM-0']])
    expect(await values(`/api/receiving/items/values?column=factory&${cf({ supplier: { contains: 'steel' } })}`)).toEqual([{ value: 'Factory 1', count: 1 }, { value: 'Factory 2', count: 1 }])
  })
})

import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { standardDimensions, uprightModel, uprightParams, type SaveThreeDPartRequest, type ThreeDItem, type ThreeDItemDimension, type ThreeDMeasurement, type ThreeDMeasurementListResponse, type ThreeDPart } from '@qc/shared/threeD'
import { TestApp, type Session } from './harness'

const app = new TestApp()
let admin: Session
let technician: Session
let other: Session
let reader: Session
let outsider: Session

const model = uprightModel('UP1005025R')!
const partBody = (overrides: Partial<SaveThreeDPartRequest> = {}): SaveThreeDPartRequest => {
  const params = uprightParams({ ...model, length: 3000 })
  return { name: 'Upright 100×2.5 R', template: 'upright', modelCode: model.code, itemCode: '', item: '', drawing: 'H/B-1223 Rev. G', params, dimensions: standardDimensions(params), ...overrides }
}
const start = (partId: string, user = technician, extra: Record<string, unknown> = {}) =>
  app.api<ThreeDMeasurement>('POST', '/api/3d/measurements', { token: user.token, body: { submissionId: randomUUID(), partId, orderNumber: 'SO-1', pieceLabel: '1', notes: '', ...extra } })
const read = (m: ThreeDMeasurement, name: string, actual: number | null, user = technician) =>
  app.api<ThreeDMeasurement>('PUT', `/api/3d/measurements/${m.id}/readings/${m.readings.find((r) => r.name === name)!.id}`, { token: user.token, body: { actual } })

let part: ThreeDPart

beforeAll(async () => {
  await app.start()
  await app.resetDatabase()
  admin = await app.register('admin', 'Administrator')
  for (const username of ['technician', 'other', 'reader', 'outsider']) {
    expect((await app.api('POST', '/api/users', { token: admin.token, body: { username, password: 'Password#1', name: username, role: 'viewer' } })).status).toBe(201)
  }
  technician = await app.login('technician')
  other = await app.login('other')
  reader = await app.login('reader')
  outsider = await app.login('outsider')
  for (const [person, recording] of [[technician, true], [other, true], [reader, false]] as const) {
    expect((await app.api('PUT', `/api/users/${person.user.id}/permissions`, { token: admin.token, body: { overrides: [
      { permission: 'view-3d', granted: true }, ...(recording ? [{ permission: 'record-3d', granted: true }] : []),
    ] } })).status).toBe(200)
  }
  const created = await app.api<ThreeDPart>('POST', '/api/3d/parts', { token: admin.token, body: partBody() })
  expect(created.status).toBe(201)
  part = created.body
})
afterAll(() => app.stop())

describe('§30 3D parts', () => {
  it('keeps the screen and its actions to those given them', async () => {
    for (const path of ['/parts', `/parts/${part.id}`, '/measurements']) {
      expect((await app.api('GET', `/api/3d${path}`, { token: outsider.token })).status).toBe(403)
      expect((await app.api('GET', `/api/3d${path}`, { token: reader.token })).status).toBe(200)
    }
    expect((await app.api('POST', '/api/3d/parts', { token: technician.token, body: partBody({ name: 'Mine' }) })).status).toBe(403)
    expect((await app.api('GET', '/api/3d/items', { token: technician.token })).status).toBe(403)
    expect((await start(part.id, reader)).status).toBe(403)
  })

  it('saves a part with the drawing’s sizes and its standard dimensions, audited', async () => {
    expect(part.params).toMatchObject({ a: 100, b: 51.5, c: 51, d: 84.5, th: 2.5, flange: true, e: 15, length: 3000 })
    expect(part.dimensions.map((d) => [d.name, d.feature, d.nominal, d.tolPlus, d.tolMinus])).toEqual([
      ['A', 'A', 100, 1, 1], ['B', 'B', 51.5, 1, 0.5], ['C', 'C', 51, 1.5, 0.5], ['D', 'D', 84.5, 1.5, 1.5], ['Thickness', 'TH', 2.5, 0.15, 0.15],
      ['E', 'E', 15, 5, 0], ['Groove depth', 'G', 8, 1, 1], ['Hole pitch', 'HP', 50, 0.5, 0.5], ['Slot pitch', 'SP', 50, 0.1, 0.1], ['Length', 'L', 3000, 1.5, 1.5],
    ])
    expect((await app.db.query("SELECT action FROM audit_log WHERE entity = 'ThreeDPart' AND entity_id = $1", [part.id])).rows).toEqual([{ action: 'create' }])
  })

  it('refuses a section that cannot be drawn, a name taken, two dimensions of one name and a flange dimension on a profile without one', async () => {
    const post = (body: SaveThreeDPartRequest) => app.api<{ error: { message: string } }>('POST', '/api/3d/parts', { token: admin.token, body })
    const wide = await post(partBody({ name: 'Wide', params: { ...part.params, c: 99 } }))
    expect(wide.status).toBe(400)
    expect(wide.body.error.message).toMatch(/C is too wide/)
    expect((await post(partBody({ name: ' upright 100×2.5 r ' }))).status).toBe(409)
    const twice = partBody({ name: 'Twice' })
    twice.dimensions[1] = { ...twice.dimensions[1], name: 'a' }
    expect((await post(twice)).status).toBe(400)
    const plain = uprightParams({ ...uprightModel('UP1005025P')!, length: 3000 })
    expect((await post(partBody({ name: 'Plain', params: plain }))).status).toBe(400)
    expect((await post(partBody({ name: 'Plain', params: plain, dimensions: standardDimensions(plain) }))).status).toBe(201)
  })

  it('takes an item’s dimension names from Configuration, each once, the general row before a machine’s', async () => {
    for (const row of [
      { itemCode: 'UP100', item: 'Upright 100', dimensionName: 'Width A', sequence: 1, nominal: 100, tolPlus: 1, tolMinus: 1, unit: 'mm' },
      { itemCode: 'UP100', item: 'Upright 100', dimensionName: 'Width A', workCenterCode: '31', sequence: 1, nominal: 101, tolPlus: 2, tolMinus: 2, unit: 'mm' },
      { itemCode: 'UP100', item: 'Upright 100', dimensionName: 'Twist', sequence: 2, nominal: 0, tolPlus: 1, tolMinus: 0, unit: '°/m' },
    ]) expect((await app.api('POST', '/api/master/item-dimension-order', { token: admin.token, body: row })).status).toBe(201)
    const items = await app.api<ThreeDItem[]>('GET', '/api/3d/items?q=up1', { token: admin.token })
    expect(items.body).toEqual([{ itemCode: 'UP100', item: 'Upright 100', dimensions: 2 }])
    const dims = await app.api<ThreeDItemDimension[]>('GET', '/api/3d/items/dimensions?itemCode=up100', { token: admin.token })
    expect(dims.body).toEqual([
      { name: 'Width A', sequence: 1, nominal: 100, tolPlus: 1, tolMinus: 1, unit: 'mm' },
      { name: 'Twist', sequence: 2, nominal: 0, tolPlus: 1, tolMinus: 0, unit: '°/m' },
    ])
  })
})

describe('§30 measuring a piece', () => {
  it('starts a piece with every dimension waiting, once however often it is sent', async () => {
    const body = { submissionId: randomUUID(), partId: part.id, orderNumber: 'SO-7', pieceLabel: 'first off', notes: '' }
    const [a, b] = await Promise.all([1, 2].map(() => app.api<ThreeDMeasurement>('POST', '/api/3d/measurements', { token: technician.token, body })))
    expect([a.status, b.status].sort()).toEqual([200, 201])
    expect(a.body.id).toBe(b.body.id)
    expect(a.body).toMatchObject({ partName: part.name, status: 'open', result: 'Incomplete', total: 10, measured: 0, failed: 0, orderNumber: 'SO-7' })
    expect(a.body.readings.map((r) => r.status)).toEqual(Array(10).fill('Pending'))
    expect((await app.api('POST', '/api/3d/measurements', { token: other.token, body })).status).toBe(409)
  })

  it('judges each actual by the inspection’s rule, keeps the counts, and audits a correction but not the first value', async () => {
    const m = (await start(part.id)).body
    const pass = await read(m, 'A', 100.2)
    expect(pass.body.readings.find((r) => r.name === 'A')).toMatchObject({ actual: 100.2, status: 'Pass', measuredByName: 'technician' })
    expect(pass.body).toMatchObject({ measured: 1, failed: 0, result: 'Incomplete' })
    // On the limit: in tolerance, in the warning band.
    expect((await read(m, 'B', 52.5)).body.readings.find((r) => r.name === 'B')!.status).toBe('Warning')
    const fail = await read(m, 'C', 50.4)
    expect(fail.body.readings.find((r) => r.name === 'C')!.status).toBe('Fail')
    expect(fail.body).toMatchObject({ measured: 3, failed: 1, result: 'Fail' })
    const audit = () => app.db.query<{ field: string; old_value: string; new_value: string }>(
      "SELECT field, old_value, new_value FROM audit_log WHERE entity = 'ThreeDReading' ORDER BY at, id")
    expect((await audit()).rows).toEqual([])
    const corrected = await read(m, 'C', 51.2)
    expect(corrected.body).toMatchObject({ measured: 3, failed: 0, result: 'Incomplete' })
    expect((await audit()).rows).toEqual([{ field: 'C', old_value: '50.4', new_value: '51.2' }])
    // The same value again writes nothing; cleared, it waits again.
    const version = corrected.body.version
    expect((await read(m, 'C', 51.2)).body.version).toBe(version)
    const cleared = await read(m, 'C', null)
    expect(cleared.body.readings.find((r) => r.name === 'C')).toMatchObject({ actual: null, status: 'Pending', measuredAt: null })
    expect(cleared.body.measured).toBe(2)
  })

  it('lets only its recorder or the setup holder write on a piece', async () => {
    const m = (await start(part.id)).body
    expect((await read(m, 'A', 100, other)).status).toBe(403)
    expect((await read(m, 'A', 100, reader)).status).toBe(403)
    expect((await read(m, 'A', 100, admin)).status).toBe(200)
  })

  it('finishes only with every dimension measured, then is read-only until reopened', async () => {
    const m = (await start(part.id)).body
    const early = await app.api<{ error: { message: string } }>('POST', `/api/3d/measurements/${m.id}/complete`, { token: technician.token, body: { version: m.version } })
    expect(early.status).toBe(400)
    expect(early.body.error.message).toMatch(/10 dimensions are not measured/)
    let last = m
    for (const r of m.readings) last = (await read(m, r.name, r.nominal)).body
    expect(last).toMatchObject({ measured: 10, failed: 0, result: 'Pass' })
    expect((await app.api('POST', `/api/3d/measurements/${m.id}/complete`, { token: technician.token, body: { version: m.version } })).status).toBe(409)
    const done = await app.api<ThreeDMeasurement>('POST', `/api/3d/measurements/${m.id}/complete`, { token: technician.token, body: { version: last.version } })
    expect(done.body).toMatchObject({ status: 'done', result: 'Pass' })
    expect(done.body.completedAt).not.toBeNull()
    expect((await read(m, 'A', 99)).status).toBe(409)
    const reopened = await app.api<ThreeDMeasurement>('POST', `/api/3d/measurements/${m.id}/reopen`, { token: technician.token, body: { version: done.body.version } })
    expect(reopened.body).toMatchObject({ status: 'open', completedAt: null })
    expect((await read(m, 'A', 98)).body).toMatchObject({ result: 'Fail', failed: 1 })
  })

  it('corrects a piece’s details against the version read, audited field by field', async () => {
    const m = (await start(part.id)).body
    const put = (version: number, orderNumber: string) => app.api<ThreeDMeasurement>('PUT', `/api/3d/measurements/${m.id}`, { token: technician.token, body: { orderNumber, pieceLabel: m.pieceLabel, notes: 'after setup', version } })
    const saved = await put(m.version, 'SO-9')
    expect(saved.body).toMatchObject({ orderNumber: 'SO-9', notes: 'after setup' })
    expect((await put(m.version, 'SO-10')).status).toBe(409)
    const fields = await app.db.query<{ field: string }>("SELECT field FROM audit_log WHERE entity = 'ThreeDMeasurement' AND entity_id = $1 AND action = 'update' ORDER BY field", [m.id])
    expect(fields.rows.map((r) => r.field)).toEqual(['notes', 'orderNumber'])
  })

  it('lists the pieces newest first, by part, verdict and words', async () => {
    const list = (query: string) => app.api<ThreeDMeasurementListResponse>('GET', `/api/3d/measurements${query}`, { token: reader.token })
    const all = await list('')
    expect(all.body.total).toBe(all.body.measurements.length)
    expect(all.body.measurements.map((m) => m.createdAt)).toEqual([...all.body.measurements.map((m) => m.createdAt)].sort().reverse())
    expect((await list('?result=Fail')).body.measurements.every((m) => m.result === 'Fail')).toBe(true)
    expect((await list('?q=first%20off')).body.measurements.map((m) => m.pieceLabel)).toEqual(['first off'])
    expect((await list(`?partId=${part.id}&limit=2`)).body).toMatchObject({ hasMore: true })
  })

  it('discards one’s own empty piece; a measured one only by the setup holder; both stay in the audit log', async () => {
    const empty = (await start(part.id)).body
    const measured = (await read((await start(part.id)).body, 'A', 100)).body
    const remove = (m: ThreeDMeasurement, user: Session) => app.api('DELETE', `/api/3d/measurements/${m.id}?version=${m.version}`, { token: user.token })
    expect((await remove(empty, other)).status).toBe(403)
    expect((await remove(empty, technician)).status).toBe(200)
    expect((await remove(measured, technician)).status).toBe(403)
    expect((await remove(measured, admin)).status).toBe(200)
    expect((await app.api('GET', `/api/3d/measurements/${measured.id}`, { token: admin.token })).status).toBe(404)
    expect((await app.db.query("SELECT 1 FROM audit_log WHERE entity = 'ThreeDMeasurement' AND action = 'delete' AND entity_id = ANY($1::text[])", [[empty.id, measured.id]])).rows).toHaveLength(2)
  })
})

describe('§30 correcting a part', () => {
  it('keeps the pieces already started as they were, and the dimensions’ ids through a rename and a reorder', async () => {
    const before = (await start(part.id)).body
    const current = (await app.api<ThreeDPart>('GET', `/api/3d/parts/${part.id}`, { token: admin.token })).body
    const [a, b, ...rest] = current.dimensions
    const body: SaveThreeDPartRequest = {
      ...partBody(), version: current.version, params: { ...current.params, length: 6000 },
      // B first, A renamed and widened, the last one taken off, one added that is no place on the model.
      dimensions: [b, { ...a, name: 'Width A', tolPlus: 2 }, ...rest.slice(0, -1), { name: 'Twist', feature: null, nominal: 0, tolPlus: 1, tolMinus: 0, unit: '°/m' }],
    }
    const saved = await app.api<ThreeDPart>('PUT', `/api/3d/parts/${part.id}`, { token: admin.token, body })
    expect(saved.status).toBe(200)
    expect(saved.body.version).toBe(current.version + 1)
    expect(saved.body.dimensions.slice(0, 2).map((d) => [d.id, d.name, d.sequence, d.tolPlus])).toEqual([[b.id, 'B', 1, 1], [a.id, 'Width A', 2, 2]])
    expect(saved.body.dimensions.at(-1)).toMatchObject({ name: 'Twist', feature: null, sequence: 10 })
    expect(saved.body.dimensions.some((d) => d.name === 'Length')).toBe(false)
    expect((await app.api('PUT', `/api/3d/parts/${part.id}`, { token: admin.token, body })).status).toBe(409)
    const fields = await app.db.query<{ field: string }>("SELECT field FROM audit_log WHERE entity = 'ThreeDPart' AND entity_id = $1 AND action = 'update' ORDER BY field", [part.id])
    expect(fields.rows.map((r) => r.field)).toEqual(['dimensions', 'params'])

    const old = (await app.api<ThreeDMeasurement>('GET', `/api/3d/measurements/${before.id}`, { token: reader.token })).body
    expect(old.readings.map((r) => r.name)).toEqual(before.readings.map((r) => r.name))
    expect(old.params.length).toBe(3000)
    const fresh = (await start(part.id)).body
    expect(fresh.readings.map((r) => r.name).slice(0, 2)).toEqual(['B', 'Width A'])
    expect(fresh.params.length).toBe(6000)
  })

  it('swaps two dimensions’ names in one save', async () => {
    const current = (await app.api<ThreeDPart>('GET', `/api/3d/parts/${part.id}`, { token: admin.token })).body
    const [first, second, ...rest] = current.dimensions
    const saved = await app.api<ThreeDPart>('PUT', `/api/3d/parts/${part.id}`, { token: admin.token, body: {
      ...partBody(), params: current.params, version: current.version, dimensions: [{ ...first, name: second.name }, { ...second, name: first.name }, ...rest],
    } })
    expect(saved.status).toBe(200)
    expect(saved.body.dimensions.slice(0, 2).map((d) => d.name)).toEqual([second.name, first.name])
  })

  it('deletes a part softly: it leaves the list, its pieces stay readable, nothing new starts on it', async () => {
    const extra = (await app.api<ThreeDPart>('POST', '/api/3d/parts', { token: admin.token, body: partBody({ name: 'To delete' }) })).body
    const piece = (await start(extra.id)).body
    expect((await app.api('DELETE', `/api/3d/parts/${extra.id}?version=${extra.version}`, { token: technician.token })).status).toBe(403)
    expect((await app.api('DELETE', `/api/3d/parts/${extra.id}?version=${extra.version}`, { token: admin.token })).status).toBe(200)
    expect((await app.api<ThreeDPart[]>('GET', '/api/3d/parts', { token: reader.token })).body.some((p) => p.id === extra.id)).toBe(false)
    expect((await app.api('GET', `/api/3d/measurements/${piece.id}`, { token: reader.token })).status).toBe(200)
    expect((await start(extra.id)).status).toBe(400)
    // The name is free again.
    expect((await app.api('POST', '/api/3d/parts', { token: admin.token, body: partBody({ name: 'To delete' }) })).status).toBe(201)
  })
})

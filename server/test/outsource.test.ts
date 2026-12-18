import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  OutsourceFile, OutsourceInspection, OutsourceItem, OutsourceItemDetail, OutsourcePerson, OutsourceProject, OutsourceProjectDetail, OutsourceProjectList,
} from '@qc/shared/outsource'
import type { ApiErrorBody } from '@qc/shared/api'
import { runReadOnlyQuery } from '../src/ai/runQuery'
import { calendarDay, TestApp, type Session } from './harness'

// §31 — outsource inspection: projects at outside suppliers, their items
// (nothing required, Open/Hold/Closed), the inspection visits on each item
// whose counts add up to the pieces inspected (a concession naming who gave
// it), the visits' files and photos, who may do what, and the assistant's views.

const app = new TestApp()
let admin: Session, inspector: Session, viewer: Session
const today = calendarDay()
const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n')
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)])

type R<T> = T & ApiErrorBody
const post = <T>(path: string, body: unknown, as: Session | null = inspector) => app.api<R<T>>('POST', path, { token: as?.token, body })
const put = <T>(path: string, body: unknown, as: Session | null = inspector) => app.api<R<T>>('PUT', path, { token: as?.token, body })
const get = <T>(path: string, as: Session | null = inspector) => app.api<R<T>>('GET', path, { token: as?.token })
const del = (path: string, as: Session | null = admin) => app.api<ApiErrorBody>('DELETE', path, { token: as?.token })
const upload = (inspectionId: string, bytes: Buffer, name: string, as: Session | null = inspector) => {
  const form = new FormData()
  form.append('file', new Blob([bytes]), name)
  return app.api<R<OutsourceFile>>('POST', `/api/outsource/inspections/${inspectionId}/files`, { token: as?.token, raw: form })
}
const ai = async (sql: string) => {
  const res = await runReadOnlyQuery(app.aiReader.poolFor(['materials'])!, sql, { maxRows: 100, timeoutMs: 10_000, timeZone: app.config.FACTORY_TIMEZONE })
  if (!res.ok) throw new Error(res.error)
  return res.rows.map((r) => Object.fromEntries(res.columns.map((c, i) => [c, (r as unknown[])[i]])))
}
const newProject = async (name: string, extra: Record<string, unknown> = {}) => {
  const res = await post<OutsourceProject>('/api/outsource/projects', { name, submissionId: randomUUID(), ...extra })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body
}
const newItem = async (projectId: string, body: Record<string, unknown> = {}) => {
  const res = await post<OutsourceItem>(`/api/outsource/projects/${projectId}/items`, { submissionId: randomUUID(), ...body })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body
}
const visit = (itemId: string, body: Record<string, unknown>) =>
  post<OutsourceInspection>(`/api/outsource/items/${itemId}/inspections`, { inspectedOn: today, process: 'painting', submissionId: randomUUID(), ...body })

beforeAll(async () => {
  await app.start(); await app.resetDatabase()
  admin = await app.register('admin', 'Administrator')
  const sessions: Session[] = []
  for (const [username, role] of [['osinspector', 'inspector'], ['osviewer', 'viewer']] as const) {
    expect((await app.api('POST', '/api/users', { token: admin.token, body: { username, password: 'Password#1', name: username, role } })).status).toBe(201)
    sessions.push(await app.login(username))
  }
  ;[inspector, viewer] = sessions
})
afterAll(() => app.stop())

describe('§31 outsource inspection', () => {
  it('opens to whoever may see it, records for inspectors and supervisors, and deletes only for whoever manages it', async () => {
    expect((await get('/api/outsource/projects', viewer)).status).toBe(403)
    expect((await get('/api/outsource/projects', null)).status).toBe(401)
    expect((await post('/api/outsource/projects', { name: 'X' }, viewer)).status).toBe(403)
    const p = await newProject('Tower 7', { processes: ['painting', 'manufacturing'], plannedItems: 12, estimatedWeightKg: 4500.5, startDate: today, supplier: 'El Nasr Workshop' })
    // The processes keep their own order, whatever order they were ticked in.
    expect(p.processes).toEqual(['manufacturing', 'painting'])
    expect(p).toMatchObject({ plannedItems: 12, estimatedWeightKg: 4500.5, startDate: today, status: 'open', items: 0, totals: { inspections: 0, inspected: 0 } })
    expect((await del(`/api/outsource/projects/${p.id}`, inspector)).status).toBe(403)
    expect((await del(`/api/outsource/projects/${p.id}`)).status).toBe(204)
    expect((await get(`/api/outsource/projects/${p.id}`)).status).toBe(404)
  })

  it('names a project once, takes a submission once, refuses a stale correction and picks the inspector among the people', async () => {
    const people = (await get<OutsourcePerson[]>('/api/outsource/people')).body
    const me = people.find((x) => x.name === 'osinspector')!
    expect(me).toBeDefined()
    const submissionId = randomUUID()
    const first = await post<OutsourceProject>('/api/outsource/projects', { name: 'Bridge A', submissionId, inspectorId: me.id })
    const again = await post<OutsourceProject>('/api/outsource/projects', { name: 'Bridge A', submissionId, inspectorId: me.id })
    expect(first.status).toBe(201)
    expect(again.body.id).toBe(first.body.id)
    expect(first.body.inspectorName).toBe('osinspector')
    expect((await post('/api/outsource/projects', { name: ' bridge a ', submissionId: randomUUID() })).status).toBe(409)
    expect((await post('/api/outsource/projects', { name: 'Ghost', inspectorId: randomUUID() })).status).toBe(400)
    expect((await post('/api/outsource/projects', { name: 'Bad', processes: ['welding'] })).status).toBe(400)
    const p = first.body
    const changed = await put<OutsourceProject>(`/api/outsource/projects/${p.id}`, { ...p, status: 'closed', version: p.version })
    expect(changed.status).toBe(200)
    expect(changed.body).toMatchObject({ status: 'closed', version: p.version + 1 })
    expect((await put(`/api/outsource/projects/${p.id}`, { ...p, notes: 'late', version: p.version })).status).toBe(409)
    // Open and closed are counted apart; the list opens on the open ones.
    const list = (await get<OutsourceProjectList>('/api/outsource/projects')).body
    expect(list.projects.map((x) => x.name)).not.toContain('Bridge A')
    expect(list.counts.closed).toBeGreaterThanOrEqual(1)
    const closed = (await get<OutsourceProjectList>('/api/outsource/projects?status=closed&q=bridge')).body
    expect(closed.projects.map((x) => x.name)).toEqual(['Bridge A'])
    // The audit log keeps what changed.
    const audit = await app.db.query<{ field: string | null }>(`SELECT field FROM audit_log WHERE entity = 'OutsourceProject' AND entity_id = $1`, [p.id])
    expect(audit.rows.map((r) => r.field)).toContain('status')
  })

  it('takes an item with nothing required, and keeps the visits’ counts adding up to the pieces inspected', async () => {
    const p = await newProject('Hall 3', { processes: ['sand-blasting', 'painting'] })
    const blank = await newItem(p.id)
    expect(blank).toMatchObject({ name: '', drawingNo: '', totalQty: null, status: 'open' })
    const beam = await newItem(p.id, { name: 'Beam B1', drawingNo: 'DWG-101', drawingRev: 'C', totalQty: 40 })
    // The counts must equal the pieces inspected, and a concession names who gave it.
    const short = await visit(beam.id, { inspected: 10, counts: { accepted: 6, rejected: 2, hold: 0, concession: 0 } })
    expect(short.status).toBe(400)
    expect(short.body.error.message).toMatch(/must be equal/)
    const unnamed = await visit(beam.id, { inspected: 10, counts: { accepted: 8, rejected: 0, hold: 0, concession: 2 } })
    expect(unnamed.status).toBe(400)
    expect(unnamed.body.error.message).toMatch(/who gave the concession/)
    expect((await visit(beam.id, { inspected: 10, counts: { accepted: 10, rejected: 0, hold: 0, concession: 0 }, inspectedOn: '2999-01-01' })).status).toBe(400)
    expect((await visit(beam.id, { inspected: 0, counts: { accepted: 0, rejected: 0, hold: 0, concession: 0 } })).status).toBe(400)
    const ok = await visit(beam.id, { inspected: 10, counts: { accepted: 6, rejected: 1, hold: 1, concession: 2 }, concessionBy: 'Eng. Samir (client)', process: 'sand-blasting' })
    expect(ok.status, JSON.stringify(ok.body)).toBe(201)
    expect(ok.body).toMatchObject({ inspected: 10, counts: { accepted: 6, rejected: 1, hold: 1, concession: 2 }, concessionBy: 'Eng. Samir (client)', files: [] })
    const second = await visit(beam.id, { inspected: 5, counts: { accepted: 5, rejected: 0, hold: 0, concession: 0 }, concessionBy: 'dropped' })
    expect(second.body.concessionBy).toBe('')
    // The item and the project carry the figures.
    const item = (await get<OutsourceItemDetail>(`/api/outsource/items/${beam.id}`)).body
    expect(item.item.totals).toMatchObject({ inspections: 2, inspected: 15, accepted: 11, rejected: 1, hold: 1, concession: 2, lastInspectedOn: today })
    expect(item.item.lastProcess).toBe('painting')
    expect(item.inspections).toHaveLength(2)
    let project = (await get<OutsourceProjectDetail>(`/api/outsource/projects/${p.id}`)).body
    expect(project.project).toMatchObject({ items: 2, itemsOpen: 2, totals: { inspections: 2, inspected: 15, concession: 2 } })
    // Corrected: the sum is checked again, a stale version refused.
    const v = ok.body
    expect((await put(`/api/outsource/inspections/${v.id}`, { ...v, counts: { ...v.counts, accepted: 7 }, version: v.version })).status).toBe(400)
    const fixed = await put<OutsourceInspection>(`/api/outsource/inspections/${v.id}`, { ...v, inspected: 11, counts: { ...v.counts, accepted: 7 }, version: v.version })
    expect(fixed.status).toBe(200)
    expect((await put(`/api/outsource/inspections/${v.id}`, { ...v, version: v.version })).status).toBe(409)
    // An item closed leaves the project's open count; a visit deleted leaves the figures.
    expect((await put(`/api/outsource/items/${beam.id}`, { ...beam, status: 'closed', version: beam.version })).status).toBe(200)
    expect((await del(`/api/outsource/inspections/${second.body.id}`, inspector)).status).toBe(403)
    expect((await del(`/api/outsource/inspections/${second.body.id}`)).status).toBe(204)
    project = (await get<OutsourceProjectDetail>(`/api/outsource/projects/${p.id}`)).body
    expect(project.project).toMatchObject({ itemsOpen: 1, itemsClosed: 1, totals: { inspections: 1, inspected: 11, accepted: 7 } })
    // The item deleted, its visits leave the project too.
    expect((await del(`/api/outsource/items/${beam.id}`)).status).toBe(204)
    project = (await get<OutsourceProjectDetail>(`/api/outsource/projects/${p.id}`)).body
    expect(project.project).toMatchObject({ items: 1, totals: { inspections: 0, inspected: 0 } })
    expect((await get(`/api/outsource/items/${beam.id}`)).status).toBe(404)
  })

  it('keeps a visit’s PDFs and photos, served to whoever may see them, and refuses anything else', async () => {
    const p = await newProject('Files project')
    const item = await newItem(p.id, { name: 'Column' })
    const v = (await visit(item.id, { inspected: 3, counts: { accepted: 3, rejected: 0, hold: 0, concession: 0 } })).body
    const a = await upload(v.id, pdf, 'report.pdf')
    expect(a.status, JSON.stringify(a.body)).toBe(201)
    const b = await upload(v.id, png, 'site.png')
    expect(b.status).toBe(201)
    expect((await upload(v.id, Buffer.from('MZ not a document'), 'tool.exe')).status).toBe(400)
    expect((await upload(v.id, pdf, 'x.pdf', viewer)).status).toBe(403)
    const detail = (await get<OutsourceItemDetail>(`/api/outsource/items/${item.id}`)).body
    expect(detail.inspections[0].files.map((f) => f.fileName)).toEqual(['report.pdf', 'site.png'])
    const content = await app.api<string>('GET', `/api/outsource/files/${a.body.id}/content`, { token: inspector.token })
    expect(content.status).toBe(200)
    expect((await del(`/api/outsource/files/${b.body.id}`, inspector)).status).toBe(204)
    expect((await get<OutsourceItemDetail>(`/api/outsource/items/${item.id}`)).body.inspections[0].files).toHaveLength(1)
    expect((await app.db.query<{ files: number }>('SELECT files FROM outsource_inspections WHERE id = $1', [v.id])).rows[0].files).toBe(1)
  })

  it('shows the assistant the projects, items and visits with their figures', async () => {
    const p = await newProject('AI project', { processes: ['galvanization'], estimatedWeightKg: 1200 })
    const item = await newItem(p.id, { name: 'Pole', drawingNo: 'P-9', drawingRev: '2', totalQty: 8 })
    await visit(item.id, { process: 'galvanization', inspected: 8, counts: { accepted: 6, rejected: 0, hold: 1, concession: 1 }, concessionBy: 'QA manager' })
    const [project] = await ai(`SELECT project, processes, estimated_weight_kg, items, items_open, inspections, qty_inspected, qty_concession FROM ai.outsource_projects WHERE project = 'AI project'`)
    expect(project).toMatchObject({ project: 'AI project', items: 1, items_open: 1, inspections: 1 })
    expect(Number(project.qty_inspected)).toBe(8)
    const [row] = await ai(`SELECT project, item, drawing_no, drawing_rev, process, qty_inspected, qty_accepted, qty_hold, qty_concession, concession_by, inspector
      FROM ai.outsource_inspections WHERE project = 'AI project'`)
    expect(row).toMatchObject({ project: 'AI project', item: 'Pole', drawing_no: 'P-9', drawing_rev: '2', qty_inspected: 8, qty_accepted: 6, concession_by: 'QA manager', inspector: 'osinspector' })
    const [it] = await ai(`SELECT item, status, inspections, last_process FROM ai.outsource_items WHERE project = 'AI project'`)
    expect(it).toMatchObject({ item: 'Pole', inspections: 1 })
  })
})

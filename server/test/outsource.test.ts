import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  OutsourceFile, OutsourceHeldList, OutsourceHistoryList, OutsourceInspection, OutsourceItem, OutsourceItemDetail, OutsourcePerson, OutsourceProject, OutsourceProjectDetail, OutsourceProjectList,
} from '@qc/shared/outsource'
import { OUTSOURCE_MAX_FILES } from '@qc/shared/outsource'
import type { ApiErrorBody } from '@qc/shared/api'
import type { QaAnalysis } from '@qc/shared/qaAnalysis'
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
    // Two stages: the item counts once, accepted at the last of them.
    expect(item.item.totals).toMatchObject({ inspections: 2, inspected: 10, accepted: 5, rejected: 1, hold: 1, concession: 0, lastInspectedOn: today })
    expect(item.item.lastProcess).toBe('painting')
    expect(item.inspections).toHaveLength(2)
    let project = (await get<OutsourceProjectDetail>(`/api/outsource/projects/${p.id}`)).body
    expect(project.project).toMatchObject({ items: 2, itemsOpen: 2, totals: { inspections: 2, inspected: 10, concession: 0 } })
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
    expect(project.project).toMatchObject({ itemsOpen: 1, itemsClosed: 1, totals: { inspections: 1, inspected: 11, accepted: 0, rejected: 1 } })
    expect(project.stages).toEqual([{ process: 'sand-blasting', inspections: 1, inspected: 11, accepted: 7, rejected: 1, hold: 1, concession: 2 }])
    // The item deleted, its visits leave the project too.
    expect((await del(`/api/outsource/items/${beam.id}`)).status).toBe(204)
    project = (await get<OutsourceProjectDetail>(`/api/outsource/projects/${p.id}`)).body
    expect(project.project).toMatchObject({ items: 1, totals: { inspections: 0, inspected: 0 } })
    expect((await get(`/api/outsource/items/${beam.id}`)).status).toBe(404)
  })

  it('counts an item once over its stages, and adds the visits up within a stage', async () => {
    const all = (accepted: number, rejected = 0, hold = 0) => ({ inspected: accepted + rejected + hold, counts: { accepted, rejected, hold, concession: 0 } })
    const whole = async () => (await get<QaAnalysis>(`/api/qa/analysis?from=${today}&to=${today}`)).body.outsource!
    const start = await whole()
    const p = await newProject('Tower', { processes: ['manufacturing', 'sand-blasting', 'painting'], supplier: 'Tower works' })
    const mast = await newItem(p.id, { name: 'Mast', totalQty: 100 })
    const read = async () => (await get<OutsourceProjectDetail>(`/api/outsource/projects/${p.id}`)).body
    await visit(mast.id, { process: 'manufacturing', ...all(60) })
    await visit(mast.id, { process: 'manufacturing', ...all(40) })
    // Not at the last stage yet: seen, none accepted.
    expect((await read()).project.totals).toMatchObject({ inspected: 100, accepted: 0, rejected: 0 })
    const blasting = (await visit(mast.id, { process: 'sand-blasting', ...all(98, 2) })).body
    await visit(mast.id, { process: 'painting', ...all(98) })
    const done = await read()
    expect(done.project.totals).toMatchObject({ inspections: 4, inspected: 100, accepted: 98, rejected: 2, hold: 0 })
    expect(done.items[0].totals).toEqual(done.project.totals)
    expect(done.stages.map((s) => [s.process, s.inspections, s.inspected, s.accepted, s.rejected])).toEqual([
      ['manufacturing', 2, 100, 100, 0], ['sand-blasting', 1, 100, 98, 2], ['painting', 1, 98, 98, 0]])
    const listed = (await get<OutsourceProjectList>('/api/outsource/projects?q=Tower')).body
    expect(listed.stages[p.id]).toEqual(done.stages)
    // A second item is added to the first, each counted by itself.
    const arm = await newItem(p.id, { name: 'Arm', totalQty: 10 })
    await visit(arm.id, { process: 'manufacturing', ...all(9, 1) })
    expect((await read()).project.totals).toMatchObject({ inspected: 110, accepted: 98, rejected: 3 })
    // Analysis counts the same, whole and by supplier.
    const analysis = await whole()
    expect([analysis.inspected - start.inspected, analysis.accepted - start.accepted, analysis.rejected - start.rejected]).toEqual([110, 98, 3])
    expect(analysis.suppliers.find((s) => s.supplier === 'Tower works')).toEqual({ supplier: 'Tower works', inspected: 110, rejected: 3 })
    // A repaired piece has its decision changed on its own visit.
    await post(`/api/outsource/inspections/${blasting.id}/decide`, { version: blasting.version, from: 'rejected', to: { accepted: 1 }, reason: 'Repaired' })
    expect((await read()).project.totals).toMatchObject({ inspected: 110, accepted: 98, rejected: 2 })
    // Other stages chosen: the last one is another, counted again at once.
    const project = (await read()).project
    expect((await put(`/api/outsource/projects/${p.id}`, { ...project, processes: ['manufacturing', 'sand-blasting'] })).status).toBe(200)
    expect((await read()).project.totals).toMatchObject({ inspected: 110, accepted: 99, rejected: 2 })
    // No stages chosen: each item's own last one.
    expect((await put(`/api/outsource/projects/${p.id}`, { ...(await read()).project, processes: [] })).status).toBe(200)
    expect((await read()).project.totals).toMatchObject({ inspected: 110, accepted: 98 + 9, rejected: 2 })
    // More than the item's quantity is kept, never refused.
    expect((await visit(arm.id, { process: 'manufacturing', ...all(10) })).status).toBe(201)
    expect((await read()).items.find((i) => i.id === arm.id)!.totals.inspected).toBe(20)
    // An item deleted leaves the analysis too.
    expect((await del(`/api/outsource/items/${arm.id}`)).status).toBe(204)
    const left = await whole()
    expect([left.inspected - start.inspected, left.rejected - start.rejected]).toEqual([100, 1])
  })

  it('takes visits and a change of stages at the same moment', async () => {
    const p = await newProject('Busy', { processes: ['manufacturing', 'painting'] })
    const items = await Promise.all([1, 2, 3].map((k) => newItem(p.id, { name: `Part ${k}` })))
    const answers = await Promise.all([
      ...items.flatMap((i) => ['manufacturing', 'painting'].map((process) => visit(i.id, { process, inspected: 5, counts: { accepted: 5, rejected: 0, hold: 0, concession: 0 } }))),
      put(`/api/outsource/projects/${p.id}`, { ...p, processes: ['manufacturing'], supplier: 'Other' }),
    ])
    expect(answers.map((a) => a.status)).toEqual([201, 201, 201, 201, 201, 201, 200])
    const after = (await get<OutsourceProjectDetail>(`/api/outsource/projects/${p.id}`)).body
    expect(after.project.totals).toMatchObject({ inspections: 6, inspected: 15, accepted: 15 })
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

  it('gives held and rejected pieces another decision, with why, and keeps what they were', async () => {
    const p = await newProject('Hold project', { supplier: 'Delta Shop' })
    const item = await newItem(p.id, { name: 'Girder', drawingNo: 'G-1' })
    const v = (await visit(item.id, { inspected: 10, counts: { accepted: 3, rejected: 2, hold: 5, concession: 0 }, notes: 'Awaiting DFT' })).body
    const decide = (body: Record<string, unknown>, as: Session = inspector) => post<OutsourceInspection>(`/api/outsource/inspections/${v.id}/decide`, { version: v.version, from: 'hold', reason: 'DFT passed', ...body }, as)

    // Refused: no reason, more than are held, none at all, a concession nobody gave, no permission.
    expect((await decide({ to: { accepted: 5 }, reason: ' ' })).body.error.message).toMatch(/why/)
    expect((await decide({ to: { accepted: 6 } })).body.error.message).toMatch(/only 5 are on hold/)
    expect((await decide({ to: {} })).status).toBe(400)
    expect((await decide({ to: { concession: 1 } })).body.error.message).toMatch(/who gave the concession/)
    expect((await decide({ to: { accepted: 5 } }, viewer)).status).toBe(403)

    // Some of the held pieces: the rest stay on hold, the pieces inspected as they were.
    const some = await decide({ to: { accepted: 2, rejected: 1 } })
    expect(some.status, JSON.stringify(some.body)).toBe(200)
    expect(some.body).toMatchObject({ inspected: 10, counts: { accepted: 5, rejected: 3, hold: 2, concession: 0 }, notes: 'Awaiting DFT', version: v.version + 1 })
    expect((await decide({ to: { accepted: 2 } })).status).toBe(409)
    // A rejection changed, on a closed item too.
    expect((await post(`/api/outsource/items/${item.id}/status`, { version: item.version, status: 'closed', reason: 'Delivered' })).status).toBe(200)
    const back = await decide({ version: some.body.version, from: 'rejected', to: { concession: 3 }, concessionBy: 'Client rep', reason: 'Client accepts' })
    expect(back.body).toMatchObject({ counts: { accepted: 5, rejected: 0, hold: 2, concession: 3 }, concessionBy: 'Client rep' })
    // Corrected on its form: kept too; a correction that leaves the counts alone is not a decision.
    const fixed = await put<OutsourceInspection>(`/api/outsource/inspections/${v.id}`, { ...back.body, inspected: 11, counts: { ...back.body.counts, accepted: 6 } })
    expect(fixed.status).toBe(200)
    expect((await put(`/api/outsource/inspections/${v.id}`, { ...fixed.body, notes: 'Only the notes' })).status).toBe(200)

    const detail = (await get<OutsourceItemDetail>(`/api/outsource/items/${item.id}`)).body
    expect(detail.item.totals).toMatchObject({ inspected: 11, accepted: 6, rejected: 0, hold: 2, concession: 3 })
    expect(detail.history.map((h) => h.kind)).toEqual(['corrected', 'decided', 'item-status', 'decided'])
    expect(detail.history[3]).toMatchObject({ reason: 'DFT passed', byName: 'osinspector', before: { accepted: 3, rejected: 2, hold: 5 }, after: { accepted: 5, rejected: 3, hold: 2 } })

    const all = (await get<OutsourceHistoryList>('/api/outsource/history?q=girder')).body
    expect(all.total).toBe(5)
    expect(all.rows[4]).toMatchObject({ kind: 'recorded', after: { hold: 5 } })
    expect((await get<OutsourceHistoryList>(`/api/outsource/history?q=girder&changes=true&from=${today}&to=${today}`)).body.total).toBe(4)
    expect((await get<OutsourceHistoryList>(`/api/outsource/history?q=girder&to=2020-01-01`)).body.total).toBe(0)
    const cf = encodeURIComponent(JSON.stringify({ from: { values: ['Hold'] }, to: { contains: 'Rejected' } }))
    expect((await get<OutsourceHistoryList>(`/api/outsource/history?q=girder&cf=${cf}`)).body.rows.map((h) => h.reason)).toEqual(['DFT passed'])
    const values = (await get<{ values: { value: string }[] }>('/api/outsource/history/values?q=girder&column=to')).body
    expect(JSON.stringify(values)).toContain('Item Closed')
    expect((await get('/api/outsource/history', viewer)).status).toBe(403)

    // The audit log and the assistant have it as well; the history itself cannot be rewritten.
    const audit = await app.db.query<{ item: string }>(`SELECT item FROM audit_log WHERE entity = 'OutsourceInspection' AND entity_id = $1 AND field = 'hold'`, [v.id])
    expect(audit.rows[0].item).toContain('DFT passed')
    const seen = await ai(`SELECT kind, hold_before, hold_after, reason FROM ai.outsource_decisions WHERE project = 'Hold project' AND kind = 'decided' ORDER BY decided_at`)
    expect(seen[0]).toMatchObject({ reason: 'DFT passed' })
    await expect(app.db.query('DELETE FROM outsource_decisions WHERE inspection_id = $1', [v.id])).rejects.toThrow(/append-only/)
  })

  it('lists what is on hold or rejected, pieces and whole items, until it is decided', async () => {
    const p = await newProject('Waiting project')
    const held = await newItem(p.id, { name: 'Held whole', status: 'hold' })
    const part = await newItem(p.id, { name: 'Held part' })
    const v = (await visit(part.id, { inspected: 4, counts: { accepted: 0, rejected: 0, hold: 4, concession: 0 } })).body
    const other = await newItem(p.id, { name: 'Refused' })
    await visit(other.id, { inspected: 2, counts: { accepted: 1, rejected: 1, hold: 0, concession: 0 } })
    const list = async (query = '') => (await get<OutsourceHeldList>(`/api/outsource/held?q=waiting${query}`)).body
    expect((await list()).rows.map((h) => h.itemName).sort()).toEqual(['Held part', 'Held whole', 'Refused'])
    expect((await list('&show=hold')).rows.map((h) => h.itemName).sort()).toEqual(['Held part', 'Held whole'])
    expect((await list('&show=rejected')).rows.map((h) => h.itemName)).toEqual(['Refused'])
    expect((await list('&sort=hold:desc')).rows[0].itemName).toBe('Held part')
    expect((await get('/api/outsource/held/values?column=item')).status).toBe(200)
    expect((await post(`/api/outsource/inspections/${v.id}/decide`, { version: v.version, from: 'hold', to: { accepted: 4 }, reason: 'Fine' })).status).toBe(200)
    expect((await post(`/api/outsource/items/${held.id}/status`, { version: held.version, status: 'hold', reason: 'x' })).status).toBe(400)
    expect((await post(`/api/outsource/items/${held.id}/status`, { version: held.version, status: 'open' })).status).toBe(400)
    expect((await post(`/api/outsource/items/${held.id}/status`, { version: held.version, status: 'open', reason: 'Drawing came' }, viewer)).status).toBe(403)
    expect((await post<OutsourceItem>(`/api/outsource/items/${held.id}/status`, { version: held.version, status: 'open', reason: 'Drawing came' })).body).toMatchObject({ status: 'open', name: 'Held whole' })
    expect((await list()).rows.map((h) => h.itemName)).toEqual(['Refused'])
    // Deleted with its item, it leaves the list and the history.
    expect((await del(`/api/outsource/items/${other.id}`)).status).toBe(204)
    expect((await list()).total).toBe(0)
    expect((await get<OutsourceHistoryList>('/api/outsource/history?q=refused')).body.total).toBe(0)
  })

  it('keeps reading, recording and deleting apart: a supervisor records, one who may only see reads, neither deletes', async () => {
    // A warehouse role given nothing but the screen: it reads, and records nothing.
    expect((await app.api('PUT', '/api/users/roles/warehouse', { token: admin.token, body: { permissions: ['view-outsource'] } })).status).toBe(200)
    for (const [username, role] of [['oslooker', 'warehouse'], ['ossupervisor', 'supervisor']] as const) {
      expect((await app.api('POST', '/api/users', { token: admin.token, body: { username, password: 'Password#1', name: username, role } })).status).toBe(201)
    }
    const looker = await app.login('oslooker')
    const supervisor = await app.login('ossupervisor')
    const p = await newProject('Roles project', { processes: ['painting'] })
    const item = await newItem(p.id, { name: 'Frame', totalQty: 4 })
    const v = (await visit(item.id, { inspected: 4, counts: { accepted: 4, rejected: 0, hold: 0, concession: 0 } })).body
    const f = await upload(v.id, pdf, 'roles.pdf')
    expect(f.status).toBe(201)

    // Reads.
    expect((await get('/api/outsource/projects', looker)).status).toBe(200)
    expect((await get(`/api/outsource/projects/${p.id}`, looker)).status).toBe(200)
    expect((await get(`/api/outsource/items/${item.id}`, looker)).status).toBe(200)
    expect((await app.api('GET', `/api/outsource/files/${f.body.id}/content`, { token: looker.token })).status).toBe(200)
    // Records nothing.
    expect((await post('/api/outsource/projects', { name: 'Not mine', submissionId: randomUUID() }, looker)).status).toBe(403)
    expect((await put(`/api/outsource/projects/${p.id}`, { name: 'Renamed', version: p.version }, looker)).status).toBe(403)
    expect((await post(`/api/outsource/projects/${p.id}/items`, { submissionId: randomUUID() }, looker)).status).toBe(403)
    expect((await put(`/api/outsource/items/${item.id}`, { name: 'Renamed', version: item.version }, looker)).status).toBe(403)
    expect((await post(`/api/outsource/items/${item.id}/inspections`, { inspectedOn: today, process: 'painting', inspected: 1, counts: { accepted: 1, rejected: 0, hold: 0, concession: 0 } }, looker)).status).toBe(403)
    expect((await upload(v.id, pdf, 'x.pdf', looker)).status).toBe(403)
    expect((await del(`/api/outsource/files/${f.body.id}`, looker)).status).toBe(403)
    // Deletes nothing.
    for (const path of [`/api/outsource/inspections/${v.id}`, `/api/outsource/items/${item.id}`, `/api/outsource/projects/${p.id}`]) {
      expect((await del(path, looker)).status).toBe(403)
      expect((await del(path, supervisor)).status).toBe(403)
    }

    // A supervisor records: a project, an item, a visit and its file.
    const theirs = await post<OutsourceProject>('/api/outsource/projects', { name: 'Supervisor project', submissionId: randomUUID() }, supervisor)
    expect(theirs.status, JSON.stringify(theirs.body)).toBe(201)
    const theirItem = await post<OutsourceItem>(`/api/outsource/projects/${theirs.body.id}/items`, { submissionId: randomUUID(), name: 'Rail' }, supervisor)
    expect(theirItem.status).toBe(201)
    const theirVisit = await post<OutsourceInspection>(`/api/outsource/items/${theirItem.body.id}/inspections`,
      { inspectedOn: today, process: 'painting', inspected: 2, counts: { accepted: 2, rejected: 0, hold: 0, concession: 0 }, submissionId: randomUUID() }, supervisor)
    expect(theirVisit.status, JSON.stringify(theirVisit.body)).toBe(201)
    expect((await upload(theirVisit.body.id, png, 'rail.png', supervisor)).status).toBe(201)
  })

  it('serves and deletes a file only while its visit, item and project are all there', async () => {
    const p = await newProject('Gone project')
    const item = await newItem(p.id, { name: 'Gone item' })
    const v = (await visit(item.id, { inspected: 1, counts: { accepted: 1, rejected: 0, hold: 0, concession: 0 } })).body
    const a = (await upload(v.id, pdf, 'a.pdf')).body
    const b = (await upload(v.id, pdf, 'b.pdf')).body
    const content = (id: string) => app.api('GET', `/api/outsource/files/${id}/content`, { token: inspector.token })
    expect((await content(a.id)).status).toBe(200)
    // The item deleted: its visit's files are gone with it, for reading and for deleting.
    expect((await del(`/api/outsource/items/${item.id}`)).status).toBe(204)
    expect((await content(a.id)).status).toBe(404)
    expect((await del(`/api/outsource/files/${b.id}`, inspector)).status).toBe(404)
    // The project deleted, the same, for an item of another project left alone.
    const q = await newProject('Gone project 2')
    const item2 = await newItem(q.id, { name: 'Gone item 2' })
    const v2 = (await visit(item2.id, { inspected: 1, counts: { accepted: 1, rejected: 0, hold: 0, concession: 0 } })).body
    const c = (await upload(v2.id, pdf, 'c.pdf')).body
    expect((await del(`/api/outsource/projects/${q.id}`)).status).toBe(204)
    expect((await content(c.id)).status).toBe(404)
    expect((await del(`/api/outsource/files/${c.id}`, inspector)).status).toBe(404)
    expect((await upload(v2.id, pdf, 'late.pdf')).status).toBe(404)
  })

  it('holds a visit to its file limit when uploads arrive at once', async () => {
    const p = await newProject('Limit project')
    const item = await newItem(p.id, { name: 'Many files' })
    const v = (await visit(item.id, { inspected: 1, counts: { accepted: 1, rejected: 0, hold: 0, concession: 0 } })).body
    for (let n = 0; n < OUTSOURCE_MAX_FILES - 2; n++) expect((await upload(v.id, pdf, `f${n}.pdf`)).status).toBe(201)
    // Six at once for the last two places: two are taken, the rest refused.
    const results = await Promise.all(Array.from({ length: 6 }, (_, n) => upload(v.id, pdf, `race${n}.pdf`)))
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 400, 400, 400, 400])
    const { rows } = await app.db.query<{ n: number; files: number }>(`SELECT (SELECT count(*)::int FROM outsource_files WHERE inspection_id = $1 AND deleted_at IS NULL) AS n,
      files FROM outsource_inspections WHERE id = $1`, [v.id])
    expect(rows[0]).toEqual({ n: OUTSOURCE_MAX_FILES, files: OUTSOURCE_MAX_FILES })
  })

  it('adds items to one project at once without a deadlock', async () => {
    const p = await newProject('Busy project')
    const results = await Promise.all(Array.from({ length: 8 }, (_, n) =>
      post<OutsourceItem>(`/api/outsource/projects/${p.id}/items`, { submissionId: randomUUID(), name: `Part ${n}` })))
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(201))
    expect((await get<OutsourceProjectDetail>(`/api/outsource/projects/${p.id}`)).body.project).toMatchObject({ items: 8 })
  })
})

import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { selectiveAisles, selectiveFrames, selectiveRows, threeDSite, type ThreeDSiteNote, type ThreeDSiteNotesResponse, type ThreeDSiteSummary } from '@qc/shared/threeDSites'
import type { ImageAsset } from '@qc/shared/types'
import { TestApp, tinyJpeg, type Session } from './harness'

const app = new TestApp()
let admin: Session
let inspector: Session
let other: Session
let reader: Session
let outsider: Session

const SITE = 'chevron-ka159r5'
const { layout } = threeDSite(SITE)!
const aisle = { x: selectiveFrames(layout.selective)[1] + 1, y: 0, z: selectiveAisles(layout.selective)[1] }
const rack = { x: selectiveFrames(layout.selective)[4] + 1, y: 1.45, z: selectiveRows(layout.selective)[2][0] + 0.2 }

const add = (user: Session, body: Record<string, unknown> = {}) =>
  app.api<ThreeDSiteNote>('POST', `/api/3d/sites/${SITE}/notes`, { token: user.token, body: { submissionId: randomUUID(), kind: 'Defect', text: 'Base plate not anchored', ...rack, ...body } })
async function upload(user: Session, seed = 7) {
  const bytes = tinyJpeg(seed)
  const form = new FormData()
  form.append('file', new Blob([bytes], { type: 'image/jpeg' }), 'site.jpg')
  for (const [k, v] of Object.entries({ originalFilename: 'site.jpg', width: '10', height: '10', sha256: createHash('sha256').update(bytes).digest('hex'), thumbnailDataUrl: 'data:image/jpeg;base64,AAAA' })) form.append(k, v)
  return app.api<ImageAsset>('POST', '/api/images', { token: user.token, raw: form })
}
const list = async (user = reader) => (await app.api<ThreeDSiteNotesResponse>('GET', `/api/3d/sites/${SITE}/notes`, { token: user.token })).body
const audit = (id: string) => app.db.query<{ action: string; field: string | null; old_value: string | null; new_value: string | null }>(
  "SELECT action, field, old_value, new_value FROM audit_log WHERE entity = 'ThreeDSiteNote' AND entity_id = $1 ORDER BY at, id", [id])

beforeAll(async () => {
  await app.start()
  await app.resetDatabase()
  admin = await app.register('admin', 'Administrator')
  for (const username of ['inspector', 'other', 'reader', 'outsider']) {
    expect((await app.api('POST', '/api/users', { token: admin.token, body: { username, password: 'Password#1', name: username, role: 'viewer' } })).status).toBe(201)
  }
  inspector = await app.login('inspector')
  other = await app.login('other')
  reader = await app.login('reader')
  outsider = await app.login('outsider')
  for (const [person, recording] of [[inspector, true], [other, true], [reader, false]] as const) {
    expect((await app.api('PUT', `/api/users/${person.user.id}/permissions`, { token: admin.token, body: { overrides: [
      { permission: 'view-3d', granted: true }, ...(recording ? [{ permission: 'record-3d-site-notes', granted: true }] : []),
    ] } })).status).toBe(200)
  }
})
afterAll(() => app.stop())

describe('§30 the sites and their inspection notes', () => {
  it('keeps the sites to those given the screen, and pinning to those given it', async () => {
    for (const path of ['/sites', `/sites/${SITE}/notes`]) {
      expect((await app.api('GET', `/api/3d${path}`, { token: outsider.token })).status).toBe(403)
      expect((await app.api('GET', `/api/3d${path}`, { token: reader.token })).status).toBe(200)
    }
    expect((await add(reader)).status).toBe(403)
    // Measuring pieces is another permission: it does not pin notes.
    expect((await app.api('PUT', `/api/users/${reader.user.id}/permissions`, { token: admin.token, body: { overrides: [{ permission: 'view-3d', granted: true }, { permission: 'record-3d', granted: true }] } })).status).toBe(200)
    expect((await add(reader)).status).toBe(403)
    expect((await app.api('GET', '/api/3d/sites/nowhere/notes', { token: reader.token })).status).toBe(404)
  })

  it('lists the sites with nothing open on a new one', async () => {
    const sites = await app.api<ThreeDSiteSummary[]>('GET', '/api/3d/sites', { token: reader.token })
    expect(sites.body).toEqual([expect.objectContaining({ id: SITE, name: 'Chevron warehouse', customer: 'Chevron', notes: 0, openNotes: 0, openDefects: 0 })])
  })

  it('pins a note where it was put, numbered on its site, its place in words worked out here, audited', async () => {
    const first = await add(inspector)
    expect(first.status).toBe(201)
    expect(first.body).toMatchObject({ site: SITE, number: 1, kind: 'Defect', text: 'Base plate not anchored', status: 'Open',
      place: 'Area 1 · Row 3 · Bay 5 · Level 2', createdByName: 'inspector', closedAt: null, closingRemark: '', imageIds: [], version: 0 })
    // Kept to the millimetre.
    expect([first.body.x, first.body.y, first.body.z]).toEqual([rack.x, rack.y, rack.z].map((v) => Number(v.toFixed(3))))
    const second = await add(other, { kind: 'Note', text: '  Floor marking missing  ', ...aisle, place: 'Somewhere else' })
    expect(second.body).toMatchObject({ number: 2, kind: 'Note', text: 'Floor marking missing', place: 'Area 1 · Aisle 2 · at bay 2' })
    expect((await audit(first.body.id)).rows).toEqual([expect.objectContaining({ action: 'create' })])
    const { notes, total } = await list()
    expect(total).toBe(2)
    expect(notes.map((n) => n.number)).toEqual([2, 1])
  })

  it('saves a note once however often it is sent, and refuses the same submission for another note', async () => {
    const submissionId = randomUUID()
    const once = await add(inspector, { submissionId, text: 'Beam lock missing' })
    const again = await add(inspector, { submissionId, text: 'Beam lock missing' })
    expect([once.status, again.status]).toEqual([201, 200])
    expect(again.body.id).toBe(once.body.id)
    expect((await add(other, { submissionId })).status).toBe(409)
    expect((await list()).total).toBe(3)
  })

  it('refuses a note with no words, of no kind, or outside the building', async () => {
    expect((await add(inspector, { text: '   ' })).status).toBe(400)
    expect((await add(inspector, { kind: 'Idea' })).status).toBe(400)
    expect((await add(inspector, { text: 'x'.repeat(2001) })).status).toBe(400)
    const outside = await app.api<{ error: { message: string } }>('POST', `/api/3d/sites/${SITE}/notes`, { token: inspector.token, body: { submissionId: randomUUID(), kind: 'Note', text: 'Out', x: -5, y: 1, z: 3 } })
    expect(outside.status).toBe(400)
    expect(outside.body.error.message).toMatch(/outside the building/)
    expect((await add(inspector, { x: 'east' })).status).toBe(400)
    expect((await list()).total).toBe(3)
  })

  it('lets a note’s words be corrected by its writer or the setup holder only, against the version read, audited field by field', async () => {
    const note = (await list()).notes.find((n) => n.number === 1)!
    const put = (user: Session, body: Record<string, unknown>) => app.api<ThreeDSiteNote>('PUT', `/api/3d/sites/${SITE}/notes/${note.id}`, { token: user.token, body })
    expect((await put(other, { kind: 'Defect', text: 'Mine now', version: note.version })).status).toBe(403)
    expect((await put(inspector, { kind: 'Defect', text: 'Base plate not anchored: 2 of 4 bolts', version: note.version + 5 })).status).toBe(409)
    const same = await put(inspector, { kind: 'Defect', text: note.text, version: note.version })
    expect(same.body.version).toBe(note.version)
    const edited = await put(inspector, { kind: 'Defect', text: 'Base plate not anchored: 2 of 4 bolts', imageIds: [], version: note.version })
    expect(edited.body).toMatchObject({ text: 'Base plate not anchored: 2 of 4 bolts', version: note.version + 1, updatedByName: 'inspector', place: note.place, x: note.x })
    const byAdmin = await put(admin, { kind: 'Note', text: edited.body.text, version: edited.body.version })
    expect(byAdmin.body).toMatchObject({ kind: 'Note', updatedByName: 'Administrator' })
    expect((await audit(note.id)).rows.slice(1).map((r) => [r.action, r.field, r.old_value, r.new_value])).toEqual([
      ['update', 'text', 'Base plate not anchored', 'Base plate not anchored: 2 of 4 bolts'],
      ['update', 'kind', 'Defect', 'Note'],
    ])
  })

  it('closes a note with what was done, by anyone who pins notes, and reopens it', async () => {
    const note = (await add(inspector, { text: 'Upright out of plumb', kind: 'Defect' })).body
    const act = (user: Session, action: string, body: Record<string, unknown>) => app.api<ThreeDSiteNote>('POST', `/api/3d/sites/${SITE}/notes/${note.id}/${action}`, { token: user.token, body })
    expect((await act(reader, 'close', { remark: '', version: note.version })).status).toBe(403)
    expect((await act(other, 'close', { remark: 'Shimmed', version: 99 })).status).toBe(409)
    const closed = await act(other, 'close', { remark: 'Shimmed and re-plumbed', version: note.version })
    expect(closed.body).toMatchObject({ status: 'Closed', closedByName: 'other', closingRemark: 'Shimmed and re-plumbed', version: note.version + 1 })
    expect(closed.body.closedAt).not.toBeNull()
    // Closing a closed note again changes nothing.
    expect((await act(inspector, 'close', { remark: 'Again', version: 0 })).body).toMatchObject({ closingRemark: 'Shimmed and re-plumbed', version: closed.body.version })
    const sites = await app.api<ThreeDSiteSummary[]>('GET', '/api/3d/sites', { token: reader.token })
    expect(sites.body[0]).toMatchObject({ notes: 4, openNotes: 3, openDefects: 1 })
    // The open ones come first.
    expect((await list()).notes.map((n) => n.status)).toEqual(['Open', 'Open', 'Open', 'Closed'])
    const reopened = await act(inspector, 'reopen', { version: closed.body.version })
    expect(reopened.body).toMatchObject({ status: 'Open', closedAt: null, closedByName: null, closingRemark: '' })
    expect((await audit(note.id)).rows.slice(1).map((r) => [r.field, r.old_value, r.new_value])).toEqual([
      ['status', 'Open', 'Closed: Shimmed and re-plumbed'],
      ['status', 'Closed: Shimmed and re-plumbed', 'Open'],
    ])
  })

  it('deletes a note softly: its writer’s own or by the setup holder; its number is not given again', async () => {
    const mine = (await add(inspector, { text: 'To delete' })).body
    const del = (user: Session, n: ThreeDSiteNote, version = n.version) => app.api('DELETE', `/api/3d/sites/${SITE}/notes/${n.id}?version=${version}`, { token: user.token })
    expect((await del(other, mine)).status).toBe(403)
    expect((await del(reader, mine)).status).toBe(403)
    expect((await del(inspector, mine, mine.version + 1)).status).toBe(409)
    expect((await del(inspector, mine)).status).toBe(200)
    expect((await del(inspector, mine)).status).toBe(404)
    const theirs = (await list()).notes.find((n) => n.createdByName === 'other')!
    expect((await del(admin, theirs)).status).toBe(200)
    const after = await list()
    expect(after.notes.map((n) => n.id)).not.toContain(mine.id)
    expect((await audit(mine.id)).rows.map((r) => r.action)).toEqual(['create', 'delete'])
    expect((await app.db.query('SELECT count(*)::int AS n FROM three_d_site_notes WHERE site = $1', [SITE])).rows[0].n).toBe(after.total + 2)
    await expect(app.db.query('DELETE FROM three_d_site_notes WHERE id = $1', [mine.id])).rejects.toThrow()
    const next = await add(inspector, { text: 'After the deleted one' })
    expect(next.body.number).toBe(mine.number + 1)
  })

  it('keeps the photos taken of a note: its writer’s own uploads, shown to whoever opens 3D, added and taken off with the audit saying so', async () => {
    // Pinning notes is what lets a person upload; the screen alone does not.
    expect((await upload(outsider)).status).toBe(403)
    const first = await upload(inspector, 11)
    const second = await upload(inspector, 12)
    expect([first.status, second.status]).toEqual([201, 201])
    const note = (await add(inspector, { text: 'Bent beam', imageIds: [first.body.id, first.body.id] })).body
    expect(note.imageIds).toEqual([first.body.id])
    const content = (user: Session, id: string) => app.api('GET', `/api/images/${id}/content`, { token: user.token })
    // On a note, the photo is read by whoever may open 3D — and by nobody else.
    expect((await content(other, first.body.id)).status).toBe(200)
    expect((await content(outsider, first.body.id)).status).toBe(404)
    // Not on a note yet: its uploader's alone, and nobody else can attach it.
    expect((await content(other, second.body.id)).status).toBe(404)
    expect((await add(other, { text: 'With someone else’s photo', imageIds: [second.body.id] })).status).toBe(403)
    expect((await add(inspector, { text: 'With a photo that is not there', imageIds: [randomUUID()] })).status).toBe(400)
    expect((await add(inspector, { text: 'Too many', imageIds: Array.from({ length: 13 }, () => randomUUID()) })).status).toBe(400)

    const put = (body: Record<string, unknown>) => app.api<ThreeDSiteNote>('PUT', `/api/3d/sites/${SITE}/notes/${note.id}`, { token: inspector.token, body })
    const both = await put({ kind: note.kind, text: note.text, imageIds: [second.body.id, first.body.id], version: note.version })
    expect(both.body.imageIds).toEqual([second.body.id, first.body.id])
    const one = await put({ kind: note.kind, text: note.text, imageIds: [second.body.id], version: both.body.version })
    expect(one.body.imageIds).toEqual([second.body.id])
    // Taken off the note, the photo is its uploader's alone again; put back, it is the note's.
    expect((await content(other, first.body.id)).status).toBe(404)
    const back = await put({ kind: note.kind, text: note.text, imageIds: [second.body.id, first.body.id], version: one.body.version })
    expect(back.body.imageIds).toEqual([second.body.id, first.body.id])
    expect((await content(other, first.body.id)).status).toBe(200)
    expect((await audit(note.id)).rows.slice(1).map((r) => [r.field, r.old_value, r.new_value])).toEqual([
      ['photos', '1 photo', '2 photos, 1 added'],
      ['photos', '2 photos', '1 photo, 1 removed'],
      ['photos', '1 photo', '2 photos, 1 added'],
    ])
    expect((await list()).notes.find((n) => n.id === note.id)!.imageIds).toEqual([second.body.id, first.body.id])
    // A deleted note's photos are nobody's but their uploader's.
    expect((await app.api('DELETE', `/api/3d/sites/${SITE}/notes/${note.id}?version=${back.body.version}`, { token: inspector.token })).status).toBe(200)
    expect((await content(other, first.body.id)).status).toBe(404)
    expect((await content(inspector, first.body.id)).status).toBe(200)
  })

  it('numbers two notes written at the same moment one after the other', async () => {
    const [a, b] = await Promise.all([add(inspector, { text: 'Together 1' }), add(other, { text: 'Together 2' })])
    expect([a.status, b.status]).toEqual([201, 201])
    expect(Math.abs(a.body.number - b.body.number)).toBe(1)
  })
})

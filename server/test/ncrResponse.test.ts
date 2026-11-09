// ============================================================================
// §29 — an NCR answered through a link: made by whoever records NCRs, shown
// once (its fingerprint kept), opening that one NCR without an account, writing
// the correction and corrective action into it once, then reading only.
// ============================================================================

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { emptyQualityData, type NcrData, type NcrResponseView, type QualityRecord } from '@qc/shared/qualityRecords'
import type { ApiErrorBody } from '@qc/shared/api'
import { TestApp, type Session } from './harness'

const app = new TestApp()
let admin: Session, reader: Session
const day = '2026-10-22'

const createNcr = async (patch: Partial<NcrData> = {}) => {
  const data = { ...emptyQualityData('ncr', day) as NcrData, raisedBy: 'Quality', sources: ['Internal audit'], description: 'Burrs left on the punched holes', ...patch }
  const res = await app.api<QualityRecord & ApiErrorBody>('POST', '/api/ncr', { token: admin.token, body: { submissionId: randomUUID(), reference: '', date: day, data, imageIds: [] } })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return res.body
}
const makeLink = (r: QualityRecord, as = admin, body: Record<string, unknown> = {}) => app.api<{ record: QualityRecord; token: string } & ApiErrorBody>('POST', `/api/ncr/${r.id}/response-link`, { token: as.token, body: { version: r.version, recipient: 'Production supervisor', ...body } })
const open = (token: string) => app.api<NcrResponseView & ApiErrorBody>('GET', `/api/ncr-response/${token}`)
const answer = (token: string, body: Record<string, unknown>) => app.api<NcrResponseView & ApiErrorBody>('POST', `/api/ncr-response/${token}`, { body })
const response = { respondentName: 'Ahmed Saeed', immediateAction: 'Deburred the batch', responsiblePerson: 'Ahmed Saeed', correctionDate: '2026-10-24', rootCause: 'Worn punch', correctiveActions: [{ description: 'Replace punch every 50k hits', responsibility: 'Maintenance', completionDate: '2026-11-01' }], dispositions: ['Repair', 'Scrap'], correctiveActionRequired: true }

beforeAll(async () => {
  await app.start(); await app.resetDatabase()
  admin = await app.register('admin', 'Administrator')
  expect((await app.api('POST', '/api/users', { token: admin.token, body: { username: 'reader', password: 'Password#1', name: 'Reader', role: 'viewer' } })).status).toBe(201)
  reader = await app.login('reader')
  expect((await app.api('PUT', `/api/users/${reader.user.id}/permissions`, { token: admin.token, body: { overrides: [{ permission: 'view-ncr', granted: true }] } })).status).toBe(200)
})
afterAll(() => app.stop())

describe('§29 — an NCR answered through a link', () => {
  it('is made by whoever records NCRs and kept as a fingerprint only', async () => {
    const ncr = await createNcr()
    expect((await makeLink(ncr, reader)).status).toBe(403)
    const made = await makeLink(ncr)
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    expect(made.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(made.body.record.responseLink).toMatchObject({ recipient: 'Production supervisor', expired: false, openedAt: null, submittedAt: null })
    const stored = (await app.db.query<{ hash: string }>('SELECT response_token_hash AS hash FROM quality_records WHERE id = $1', [ncr.id])).rows[0].hash
    expect(stored).not.toContain(made.body.token)
    expect(stored).toMatch(/^[0-9a-f]{64}$/)
    // Not a complaint's.
    expect((await app.api('POST', `/api/customer-complaints/${ncr.id}/response-link`, { token: admin.token, body: { version: 0 } })).status).toBe(404)
  })

  it('opens that NCR without an account, shows the issue alone, and takes the answer once', async () => {
    const ncr = await createNcr()
    const { token, record } = (await makeLink(ncr)).body
    const seen = await open(token)
    expect(seen.status).toBe(200)
    expect(seen.headers.get('cache-control')).toBe('no-store')
    expect(seen.body).toMatchObject({ reference: ncr.reference, description: 'Burrs left on the punched holes', submittedAt: null })
    expect(seen.body).not.toHaveProperty('id')
    expect((await app.db.query('SELECT response_opened_at FROM quality_records WHERE id = $1', [ncr.id])).rows[0].response_opened_at).toBeTruthy()

    expect((await answer(token, { ...response, respondentName: '' })).status).toBe(400)
    expect((await answer(token, { ...response, immediateAction: '' })).status).toBe(400)
    const sent = await answer(token, response)
    expect(sent.status, JSON.stringify(sent.body)).toBe(200)
    expect(sent.body.submittedAt).toBeTruthy()
    // Once only.
    expect((await answer(token, response)).status).toBe(409)

    const after = (await app.api<QualityRecord>('GET', `/api/ncr/${ncr.id}`, { token: admin.token })).body
    expect(after.data).toMatchObject({ immediateAction: 'Deburred the batch', rootCause: 'Worn punch', correctionDate: '2026-10-24', completedBy: 'Ahmed Saeed', correctiveActions: response.correctiveActions, dispositions: ['Repair', 'Scrap'], correctiveActionRequired: true })
    expect(after.version).toBe(record.version + 1)
    expect(after.responseLink).toMatchObject({ submittedBy: 'Ahmed Saeed' })
    const audit = await app.db.query<{ user_name: string; field: string }>("SELECT user_name, field FROM audit_log WHERE entity = 'NCR' AND entity_id = $1 AND user_name LIKE '%NCR link%'", [ncr.id])
    expect(audit.rows.map((r) => r.field).sort()).toEqual(['completedBy', 'correctionDate', 'correctiveActionRequired', 'correctiveActions', 'dispositions', 'immediateAction', 'responsiblePerson', 'rootCause'])
    const bell = await app.db.query("SELECT title FROM user_notifications WHERE user_id = $1 AND kind = 'ncr'", [admin.user.id])
    expect(bell.rows[0].title).toContain('Ahmed Saeed')
  })

  it('keeps the NCR’s disposition and "corrective action required" when an older page sends neither', async () => {
    const ncr = await createNcr()
    await app.db.query(`UPDATE quality_records SET data = data || '{"dispositions":["Concession"],"correctiveActionRequired":false}'::jsonb WHERE id = $1`, [ncr.id])
    const { token } = (await makeLink({ ...ncr })).body
    expect((await open(token)).body.response).toMatchObject({ dispositions: ['Concession'], correctiveActionRequired: false })
    expect((await answer(token, { ...response, dispositions: ['Melt'] })).status).toBe(400)
    const { dispositions: _d, correctiveActionRequired: _c, ...older } = response
    expect((await answer(token, older)).status).toBe(200)
    const after = (await app.api<QualityRecord>('GET', `/api/ncr/${ncr.id}`, { token: admin.token })).body
    expect(after.data).toMatchObject({ dispositions: ['Concession'], correctiveActionRequired: false, immediateAction: 'Deburred the batch' })
  })

  it('refuses a malformed, unknown, replaced, withdrawn or expired link, and a closed or deleted NCR', async () => {
    expect((await open('short')).status).toBe(404)
    expect((await open('A'.repeat(43))).status).toBe(404)
    const ncr = await createNcr()
    const first = (await makeLink(ncr)).body
    const second = (await makeLink(first.record)).body
    expect((await open(first.token)).status).toBe(404)
    expect((await open(second.token)).status).toBe(200)
    const withdrawn = await app.api<QualityRecord>('DELETE', `/api/ncr/${ncr.id}/response-link`, { token: admin.token })
    expect(withdrawn.status).toBe(200)
    expect((await open(second.token)).status).toBe(404)

    const third = (await makeLink(withdrawn.body)).body
    await app.db.query("UPDATE quality_records SET response_expires_at = now() - interval '1 minute' WHERE id = $1", [ncr.id])
    expect((await open(third.token)).status).toBe(410)

    const closed = await createNcr()
    const link = (await makeLink(closed)).body
    await app.db.query("UPDATE quality_records SET status = 'closed' WHERE id = $1", [closed.id])
    expect((await open(link.token)).status).toBe(410)
    expect((await makeLink({ ...link.record, version: link.record.version })).status).toBe(400)

    const deleted = await createNcr()
    const gone = (await makeLink(deleted)).body
    await app.db.query('UPDATE quality_records SET deleted_at = now() WHERE id = $1', [deleted.id])
    expect((await open(gone.token)).status).toBe(404)
  })
})

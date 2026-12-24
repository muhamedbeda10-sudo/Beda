// ============================================================================
// ai.concessions, and who may ask about it: the domain nobody gives. It
// follows the Concessions page's permission as the person holds it now, on
// top of what the owner gave them; the permission alone opens nothing, and
// taking it away counts from the next query. What the assistant found is
// shown to others only as far as they hold it too: a shared report's
// recipient, an automation's. The database itself refuses the rest.
// ============================================================================

import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AiAccess, AiAccessListResponse, AiMeResponse } from '@qc/shared/ai'
import type { AutomationRecipient, AutomationTestResponse } from '@qc/shared/automation'
import type { SharedReportRunResponse } from '@qc/shared/reportShares'
import { insertReport } from '../src/ai/reports'
import { sharedNoAccessTo } from '../src/ai/reportShares'
import { runReadOnlyQuery } from '../src/ai/runQuery'
import { loadAccess } from '../src/ai/access'
import { domainsForPeople } from '../src/automations/people'
import { validateDraft } from '../src/automations/validate'
import { ask, depsFor, grant, insertAutomation, setUp, watchDraft, type People } from './automationsKit'
import { runSql, text } from './aiFake'
import { TestApp, type Session } from './harness'

const app = new TestApp()
let p: People

const LIST = 'SELECT concession_id, customer FROM ai.concessions ORDER BY concession_id'
const chat = { maxRows: 100, timeoutMs: 10_000, timeZone: 'Africa/Cairo' }

async function mayView(who: Session, granted: boolean): Promise<void> {
  const res = await app.api('PUT', `/api/users/${who.user.id}/permissions`, { token: p.owner.token, body: { overrides: [{ permission: 'view-concessions', granted }] } })
  expect(res.status, JSON.stringify(res.body)).toBe(200)
}
const me = async (who: Session) => (await app.api<AiMeResponse>('GET', '/api/ai/me', { token: who.token })).body
/** A query as the person's own domains are now: what a question of theirs runs as. */
async function readAs(who: Session, sql: string) {
  const access = (await loadAccess(app.db, who.user.id))!
  return runReadOnlyQuery(app.aiReader.poolFor(access.domains)!, sql, chat)
}

const ids = { two: '', bare: '', gone: '' }

async function concession(c: { date: string; factories: string[]; machines: string[]; removed?: string; order?: string; deleted?: boolean }): Promise<string> {
  const { rows } = await app.db.query<{ id: string }>(
    `INSERT INTO concessions (submission_id, request_hash, date, factories, customer, item_code, item, description, quantity, category_id, category_name, concession_by, order_number, created_by_id, created_by_name, deleted_at)
     SELECT gen_random_uuid(), 'x', $1, $2, 'Alpha', 'UP80', 'Upright', 'Holes 0.4 mm off', 'all stock', c.id, c.name, 'The customer', $3, $4, 'Owner Admin', CASE WHEN $5 THEN now() END
       FROM concession_categories c WHERE c.name = 'Dimension Concession' RETURNING id`,
    [c.date, c.factories, c.order ?? 'C200', p.owner.user.id, c.deleted ?? false],
  )
  const all = [...c.machines, ...(c.removed ? [c.removed] : [])]
  for (const [i, code] of all.entries()) {
    await app.db.query(
      `INSERT INTO concession_machines (concession_id, machine_id, code, display_name, factory, position, removed_at)
       SELECT $1, id, code, display_name, 'LM1', $3, CASE WHEN $4 THEN now() END FROM machines WHERE code = $2`,
      [rows[0].id, code, i, code === c.removed],
    )
  }
  return rows[0].id
}

beforeAll(async () => {
  await app.start()
  p = await setUp(app)
  await app.db.query(`INSERT INTO machines (code, name, display_name, process) VALUES ('024', 'Machine 24', '24. Machine', 'forming')`)
  ids.two = await concession({ date: '2026-02-10', factories: ['LM1', 'LM2'], machines: ['58', '024'], removed: '31', order: 'C100' })
  ids.bare = await concession({ date: '2026-02-11', factories: ['LM1'], machines: [] })
  ids.gone = await concession({ date: '2026-02-12', factories: ['LM1'], machines: ['58'], deleted: true })
  for (const removed of [false, false, true]) {
    const id = randomUUID()
    await app.db.query(
      `INSERT INTO images (id, storage_key, driver, original_filename, mime_type, byte_size, width, height, sha256, uploaded_by_id, uploaded_by_name)
       VALUES ($1::uuid, 'test/' || $1::text, 'local', 'email.jpg', 'image/jpeg', 1, 1, 1, repeat('0', 64), $2, 'Owner Admin')`,
      [id, p.owner.user.id],
    )
    await app.db.query(`INSERT INTO concession_images (concession_id, image_id, position, removed_at) VALUES ($1, $2, 0, CASE WHEN $3 THEN now() END)`, [ids.two, id, removed])
  }
})
afterAll(() => app.stop())
beforeEach(async () => {
  app.model.reset()
  for (const s of Object.values(p)) {
    app.aiLimiter.reset(s.user.id)
    app.aiReportLimiter.reset(s.user.id)
  }
  for (const s of [p.creator, p.plain, p.viewer]) await mayView(s, false)
})

describe('ai.concessions', () => {
  it('has one row per live concession, with the machines and photos it has now', async () => {
    const { rows } = await app.db.query(
      `SELECT concession_id, concession_date::text, order_number, category, quantity, concession_by, factories, machines, machine_keys, photos, recorded_by FROM ai.concessions ORDER BY concession_date`,
    )
    const same = { category: 'Dimension Concession', quantity: 'all stock', concession_by: 'The customer', recorded_by: 'Owner Admin' }
    expect(rows).toEqual([
      { ...same, concession_id: ids.two, concession_date: '2026-02-10', order_number: 'C100', factories: ['LM1', 'LM2'], machines: ['58. Machine', '24. Machine'], machine_keys: ['58', '24'], photos: 2 },
      { ...same, concession_id: ids.bare, concession_date: '2026-02-11', order_number: 'C200', factories: ['LM1'], machines: null, machine_keys: null, photos: 0 },
    ])
  })
})

describe('who may ask about the concessions', () => {
  it('the audit trail does not tell them to someone without the permission', async () => {
    await app.db.query(
      `INSERT INTO audit_log (user_id, user_name, action, entity, entity_id, field, old_value, new_value)
       VALUES ($1, 'Owner Admin', 'update', 'Concession', $2, 'description', 'before', 'after'), ($1, 'Owner Admin', 'update', 'Machine', 'm1', 'name', 'before', 'after')`,
      [p.owner.user.id, ids.two],
    )
    const seen = await app.aiReader.poolFor(['audit'])!.query<{ entity: string }>(`SELECT DISTINCT entity FROM ai.audit_log WHERE new_value = 'after'`)
    expect(seen.rows).toEqual([{ entity: 'Machine' }])
  })

  it('whoever holds the page’s permission now, from the next query on; the rest are refused by the database', async () => {
    expect((await me(p.creator)).domains).toEqual(['inspection'])
    expect(await readAs(p.creator, LIST)).toMatchObject({ ok: false, code: '42501' })
    await mayView(p.creator, true)
    expect((await me(p.creator)).domains).toEqual(['inspection', 'concessions'])
    expect((await readAs(p.creator, LIST)).rows).toHaveLength(2)
    // The rest of the record stays closed to them.
    expect(await readAs(p.creator, 'SELECT 1 FROM ai.order_lines')).toMatchObject({ ok: false, code: '42501' })
    await mayView(p.creator, false)
    expect(await readAs(p.creator, LIST)).toMatchObject({ ok: false, code: '42501' })
  })

  it('a question asked in the chat: refused without the permission, answered with it', async () => {
    const asked = async () => {
      app.model.reply({ content: [runSql('q1', 'Concessions', LIST)] }, { content: [text('Done.')] })
      expect((await ask(app, p.creator, 'List the concessions')).status).toBe(200)
      return JSON.stringify(app.model.calls.at(-1)!.params.messages.at(-1))
    }
    expect(await asked()).toMatch(/permission denied/)
    expect(JSON.stringify(app.model.calls[0].params.system)).not.toContain('ai.concessions')
    await mayView(p.creator, true)
    app.model.reset()
    expect(await asked()).toContain(ids.two)
    expect(JSON.stringify(app.model.calls[0].params.system)).toContain('ai.concessions')
  })

  it('the permission alone does not open the assistant', async () => {
    await mayView(p.viewer, true)
    expect(await me(p.viewer)).toMatchObject({ granted: false, domains: [] })
    await grant(app, p.owner, p.plain, { enabled: false, domains: [] })
    await mayView(p.plain, true)
    await app.db.query(`UPDATE ai_access SET enabled = true WHERE user_id = $1`, [p.plain.user.id])
    expect(await me(p.plain)).toMatchObject({ granted: false })
    expect((await ask(app, p.plain, 'List the concessions')).status).toBe(403)
    await grant(app, p.owner, p.plain)
  })

  it('the owner neither gives it nor is above it, and sees who has it', async () => {
    for (const domains of [['concessions'], ['inspection', 'concessions']]) {
      expect((await app.api('PUT', `/api/ai/access/${p.creator.user.id}`, { token: p.owner.token, body: { enabled: true, domains, monthlyCapUsd: 50 } })).status).toBe(400)
    }
    await mayView(p.creator, true)
    const people = (await app.api<AiAccessListResponse>('GET', '/api/ai/access', { token: p.owner.token })).body.people
    const row = (who: Session): AiAccess => people.find((x) => x.userId === who.user.id)!
    expect(row(p.creator)).toMatchObject({ domains: ['inspection'], followed: ['concessions'] })
    expect(row(p.plain)).toMatchObject({ domains: ['inspection'], followed: [] })
    // Saving the row as shown changes and audits nothing.
    const audits = async () => (await app.db.query(`SELECT 1 FROM audit_log WHERE entity = 'AiAccess' AND entity_id = $1`, [p.creator.user.id])).rowCount
    const before = await audits()
    await grant(app, p.owner, p.creator, { domains: row(p.creator).domains, automations: true })
    expect(await audits()).toBe(before)
    // The owner's domains are the same question: an administrator holds the permission, by the same function.
    expect((await me(p.owner)).domains).toContain('concessions')
    await app.db.query(`INSERT INTO user_permissions (user_id, permission, granted) VALUES ($1, 'view-concessions', false) ON CONFLICT (user_id, permission) DO UPDATE SET granted = false`, [p.owner.user.id])
    try {
      const { rows } = await app.db.query<{ may: boolean }>(`SELECT user_has_permission($1, 'view-concessions') AS may`, [p.owner.user.id])
      expect((await me(p.owner)).domains.includes('concessions')).toBe(rows[0].may)
    } finally {
      await app.db.query(`DELETE FROM user_permissions WHERE user_id = $1 AND permission = 'view-concessions'`, [p.owner.user.id])
    }
  })
})

describe('what is found is shown only to who may see it', () => {
  it('a shared report reads the concessions for a recipient who holds the permission, and says so to one who does not', async () => {
    await mayView(p.creator, true)
    const { id } = await insertReport(app.db, {
      title: 'Concessions', question: 'Concessions', period: null, adjustable: false, inputs: [], conversationId: null, turnId: null, madeBy: 'assistant', userId: p.creator.user.id,
      sections: [{ title: 'Concessions', sql: 'SELECT count(*)::int AS n FROM ai.concessions' }, { title: 'Machines', sql: 'SELECT count(*)::int AS n FROM ai.machines' }],
    })
    await app.db.query(`UPDATE ai_reports SET author_domains = NULL WHERE id = $1`, [id])
    expect((await app.api('PUT', `/api/ai/reports/${id}/shares`, { token: p.creator.token, body: { add: [{ kind: 'user', userId: p.viewer.user.id }] } })).status).toBe(200)
    const run = async () => (await app.api<SharedReportRunResponse>('GET', `/api/reports/shared/${id}/run`, { token: p.viewer.token })).body.sections
    const without = await run()
    expect(without[0]).toMatchObject({ ok: false, error: sharedNoAccessTo('Concessions') })
    expect(without[1]).toMatchObject({ ok: true, rows: [[3]] })
    await mayView(p.viewer, true)
    expect((await run())[0]).toMatchObject({ ok: true, rows: [[2]] })
    // Nor beyond its owner: the recipient's permission gives the report nothing its owner lost.
    await mayView(p.creator, false)
    expect((await run())[0]).toMatchObject({ ok: false })
  })

  it('an automation reads them only while everyone it tells holds the permission', async () => {
    await mayView(p.creator, true)
    const both = ['inspection', 'concessions'] as const
    const viewer: AutomationRecipient = { kind: 'user', userId: p.viewer.user.id }
    const reads = (recipients: AutomationRecipient[], followUp: ReturnType<typeof watchDraft>['actions']['followUp'] = null) =>
      domainsForPeople(app.db, { recipients, actions: { notify: true, followUp } }, both)
    expect(await reads([viewer])).toEqual(['inspection'])
    expect(await reads([{ kind: 'role', role: 'supervisor' }])).toEqual(['inspection'])
    await mayView(p.viewer, true)
    expect(await reads([viewer])).toEqual([...both])
    expect(await reads([viewer, { kind: 'role', role: 'supervisor' }])).toEqual(['inspection'])
    expect(await reads([viewer, { kind: 'column', column: 'owner_id' } as AutomationRecipient])).toEqual(['inspection'])
    const followUp = (assignee: unknown) => ({ assignee, dueInHours: 24, titleTemplate: 'x' }) as unknown as ReturnType<typeof watchDraft>['actions']['followUp']
    expect(await reads([viewer], followUp({ kind: 'user', userId: p.plain.user.id }))).toEqual(['inspection'])
    expect(await reads([viewer], followUp({ kind: 'column', column: 'owner_id' }))).toEqual(['inspection'])
    // Whoever sees everyone's follow-ups would read the case, so not even one for its creator.
    expect(await reads([viewer], followUp({ kind: 'creator' }))).toEqual(['inspection'])

    // The app's own dry run, and a new draft's check, read as that.
    const watch = { sql: LIST, keyColumn: 'concession_id', everyMinutes: 5, titleTemplate: 'New {{customer}}', bodyTemplate: '{{customer}}' }
    const id = await insertAutomation(app.db, { creatorId: p.creator.user.id, watch, recipients: [viewer] })
    const dry = async () => (await app.api<AutomationTestResponse>('POST', `/api/automations/${id}/test`, { token: p.creator.token })).body
    expect(await dry()).toMatchObject({ ok: true })
    await mayView(p.viewer, false)
    expect(await dry()).toMatchObject({ ok: false, error: 'It reads data its creator, or someone it tells, may not read.' })
    const errors = async () => {
      const checked = await validateDraft(
        { ...depsFor(app), timeZone: 'Africa/Cairo', creatorId: p.creator.user.id, domains: both, now: new Date(), runQueries: true, readBy: 'person' },
        watchDraft({ recipients: [viewer] }, watch),
      )
      return checked.ok ? [] : checked.errors
    }
    expect((await errors()).join(' ')).toContain('may not read')
    await mayView(p.viewer, true)
    expect((await errors()).join(' ')).not.toContain('may not read')
  })
})

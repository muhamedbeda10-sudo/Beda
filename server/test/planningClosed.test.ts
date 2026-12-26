import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type Anthropic from '@anthropic-ai/sdk'
import type { AiAccess, AiMeResponse } from '@qc/shared/ai'
import { LISTED_PERMISSIONS, homePath } from '@qc/shared/permissions'
import { TestApp, type Session } from './harness'
import { planningToolHandlers } from '../src/planning/assistant'
import { runReportSections } from '../src/ai/reports'
import { isGranted, loadAccess } from '../src/ai/access'

// ============================================================================
// §25 — Planning closed (shared/planningSwitch.ts): its API answers nothing,
// the assistant neither reads its data nor offers its tools, what it holds and
// what people were given stay as they were; the order sheet's changes stay,
// for whoever could open them before and nobody else.
// ============================================================================
vi.mock('@qc/shared/planningSwitch', () => ({ PLANNING_ON: false }))

const app = new TestApp()
let admin: Session
let sup: Session

const tables = [
  'planning_settings', 'planning_calendar', 'planning_machine_capacity', 'planning_rates', 'planning_machine_layout', 'planning_learnt_machines', 'planning_learnt_rates',
  'planning_learnt_routes', 'planning_learnt', 'planning_plans', 'planning_operations', 'planning_setup_times', 'planning_maintenance',
]
const checksum = async () => {
  const out: Record<string, unknown> = {}
  for (const t of tables) out[t] = (await app.db.query(`SELECT count(*)::int AS n, md5(COALESCE(string_agg(x::text, '|' ORDER BY x::text), '')) AS sum FROM ${t} x`)).rows[0]
  return out
}
const call = (method: string, path: string, s: Session = admin, body?: unknown) => app.api(method as 'GET', `/api/planning${path}`, { token: s.token, body: body as never })

beforeAll(async () => {
  await app.start()
  await app.resetDatabase()
  admin = await app.register('admin', 'Admin')
  sup = await app.register('sup1', 'Supervisor One')
  await app.db.query(`UPDATE users SET role = 'supervisor' WHERE id = $1`, [sup.user.id])
  await app.db.query(`INSERT INTO planning_plans (kind, name, created_by_name) VALUES ('plan', 'Kept from before', 'Admin')`)
})
afterAll(() => app.stop())

describe('§25 Planning closed', () => {
  it('answers none of the module’s addresses, reading or writing, and leaves its tables as they were', async () => {
    const before = await checksum()
    for (const p of ['/overview', '/floor', '/plans', '/plans/auto', '/actual', '/erp-plan', '/materials', '/gaps', '/setup/settings', '/setup/calendar', '/setup/capacity']) {
      expect((await call('GET', p)).status, p).toBe(404)
    }
    expect((await call('POST', '/plans', admin, { kind: 'plan', name: 'New' })).status).toBe(404)
    expect((await call('POST', '/setup/learn', admin, {})).status).toBe(404)
    expect((await call('PUT', '/setup/calendar/2027-01-07', admin, { working: false, name: 'Off' })).status).toBe(404)
    expect((await call('DELETE', '/setup/calendar/2027-01-07')).status).toBe(404)
    expect(await checksum()).toEqual(before)
  })

  it('keeps the order sheet’s changes under the permission they had: an administrator reads them, a supervisor does not', async () => {
    for (const p of ['/order-changes', '/order-changes/batches']) {
      expect((await call('GET', p)).status, p).toBe(200)
      expect((await call('GET', p, sup)).status, p).toBe(403)
    }
  })

  it('lists one permission for them, and none of the module’s own', () => {
    expect(LISTED_PERMISSIONS.filter((p) => p.group === 'planning')).toEqual([])
    expect(LISTED_PERMISSIONS.find((p) => p.id === 'view-planning')?.name).toBe('Order changes')
    expect(homePath(['view-planning'])).toBe('/admin/order-changes')
  })

  it('takes Planning from what the assistant reads, and keeps what the owner gave for the day it opens', async () => {
    await app.db.query(`INSERT INTO ai_access (user_id, enabled, domains, monthly_cap_usd, updated_by_name) VALUES ($1, true, '{orders,planning}', 5, 'Admin') ON CONFLICT (user_id) DO UPDATE SET enabled = true, domains = '{orders,planning}'`, [sup.user.id])
    const access = (await loadAccess(app.db, sup.user.id))!
    expect(access.domains).toEqual(['orders'])
    expect(access.given).toEqual(['orders', 'planning'])
    expect((await app.api<AiMeResponse>('GET', '/api/ai/me', { token: sup.token })).body.domains).toEqual(['orders'])
    // Saved again with another cap, the row still holds it.
    const saved = await app.api<AiAccess>('PUT', `/api/ai/access/${sup.user.id}`, { token: admin.token, body: { enabled: true, domains: access.given, monthlyCapUsd: 6 } })
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    expect((await loadAccess(app.db, sup.user.id))!.given).toEqual(['orders', 'planning'])
    // Given Planning alone, there is nothing left to ask about.
    await app.db.query(`UPDATE ai_access SET domains = '{planning}' WHERE user_id = $1`, [sup.user.id])
    expect(isGranted(await loadAccess(app.db, sup.user.id))).toBe(false)
  })

  it('says in a report’s section over the plans that Planning is closed, not to ask the owner for it', async () => {
    const report = { inputs: [], sections: [{ type: 'table', title: 'Plans', sql: 'SELECT name FROM ai.planning_plans' }] } as unknown as Parameters<typeof runReportSections>[1]
    const run = await runReportSections(async () => app.aiReader.poolFor(['orders']), report, { from: '2026-12-01', to: '2026-12-02', label: 'x', overridden: false } as never, { timeZone: app.config.FACTORY_TIMEZONE, db: app.db } as never)
    expect(JSON.stringify(run)).toMatch(/reads Planning \(trial\), which is closed in the app/)
  })

  it('tells a conversation begun before that Planning is closed, and works nothing out', async () => {
    const before = await checksum()
    const tools = planningToolHandlers({ db: app.db, config: app.config, userId: admin.user.id, userName: 'Admin', conversationId: '00000000-0000-4000-8000-000000000001' })
    for (const [name, handler] of Object.entries(tools)) {
      const r = await handler.run({ type: 'tool_use', id: 't', name, input: { events: [], name: 'X' } } as unknown as Anthropic.ToolUseBlock, new AbortController().signal)
      expect(r.result.is_error, name).toBe(true)
      expect(String(r.result.content), name).toMatch(/Planning is closed/)
    }
    expect(await checksum()).toEqual(before)
  })
})

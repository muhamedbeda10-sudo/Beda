import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ErpPlanResponse } from '@qc/shared/planning'
import { TestApp, calendarDay, type Session } from './harness'

// §25 — Planning as it is when open: the module is tested whole while its switch is off (shared/planningSwitch.ts).
vi.mock('@qc/shared/planningSwitch', () => ({ PLANNING_ON: true }))

// §25 — Planning → Finish plan: the ERP's planned finish (or start) of every order line over a span of days,
// against what was made: the past days' plan and what was done of it, the coming days' and what is left.

const app = new TestApp()
let admin: Session
let viewer: Session
const d = calendarDay

const get = <T>(path: string, as: Session = admin) => app.api<T>('GET', `/api/planning${path}`, { token: as.token })

beforeAll(async () => {
  await app.start()
  await app.resetDatabase()
  admin = await app.register('admin', 'Admin')
  viewer = await app.register('viewer1', 'Viewer One')
  await app.db.query(`UPDATE users SET role = 'viewer' WHERE id = $1`, [viewer.user.id])
  await app.db.query(`INSERT INTO machines (code, name, display_name, process, factory) VALUES ('024', 'Roll former', '24. Roll former', 'forming', 'F1')`)
  await app.db.query(
    `INSERT INTO production_orders (line_key, order_number, item_code, item, work_center_code, required_qty, finished_qty, erp_remaining_qty, planned_start, planned_finish, customer, erp_status, weight_kg, deleted_at)
     VALUES ('P1', 'A', 'BEAM', 'Beam', '24', 100, 100, 0, $1::date - 6, $1::date - 3, 'Big Co', 'Active', 1000, NULL),
            ('P2', 'A', 'UPR', 'Upright', '24', 100, 100, NULL, $1::date - 6, $1::date - 3, 'Big Co', 'Active', 1000, NULL),
            ('P3', 'B', 'UPR', 'Upright', '24', 200, 50, 150, $1::date - 4, $1::date - 2, 'Small Co', 'Active', 2000, NULL),
            ('P4', 'B', 'BEAM', 'Beam', '30', 80, 20, NULL, $1::date - 1, $1::date + 2, 'Small Co', 'Active', NULL, NULL),
            ('P5', 'C', 'X', 'Cancelled', '24', 10, 0, NULL, $1::date - 2, $1::date - 2, 'Gone', 'Cancel', 100, NULL),
            ('P6', 'STOCK', 'X', 'Stock', '24', 10, 0, NULL, $1::date - 2, $1::date - 2, '', 'Active', 100, NULL),
            ('P7', 'D', 'X', 'Old and open', '24', 10, 0, NULL, $1::date - 30, $1::date - 20, 'Old Co', 'Active', 100, NULL),
            ('P8', 'E', 'X', 'Deleted', '24', 10, 0, NULL, $1::date - 2, $1::date - 2, 'Gone', 'Active', 100, now()),
            ('P9', 'F', 'X', 'Not started', '24', 10, 0, NULL, $1::date - 1, NULL, 'Late Co', 'Active', 100, NULL)`,
    [d(0)],
  )
  await app.db.query(
    `INSERT INTO production_task_records (line_key, erp_record_id, work_center_code, work_day, produced_qty, required_qty)
     VALUES ('P1', 'r1', '24', $1::date - 5, 60, 100), ('P1', 'r2', '24', $1::date - 3, 40, 100),
            ('P2', 'r1', '24', $1::date - 4, 50, 100), ('P2', 'r2', '24', $1::date - 1, 50, 100),
            ('P3', 'r1', '24', $1::date - 2, 50, 200)`,
    [d(0)],
  )
})
afterAll(() => app.stop())

describe('§25 planning: the finish plan', () => {
  it('needs the Planning screen, two days in order, and at most 93 of them', async () => {
    expect((await get(`/erp-plan?from=${d(-3)}&to=${d(2)}`, viewer)).status).toBe(403)
    expect((await get(`/erp-plan?from=${d(2)}&to=${d(-3)}`)).status).toBe(400)
    expect((await get(`/erp-plan?from=${d(-100)}&to=${d(0)}`)).status).toBe(400)
    expect((await get(`/erp-plan?from=${d(-3)}&to=${d(2)}&basis=due`)).status).toBe(400)
  })

  it('reads the lines by planned finish: done on time or late, overdue, to come; pieces and weight', async () => {
    const res = await get<ErpPlanResponse>(`/erp-plan?from=${d(-3)}&to=${d(2)}`)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const b = res.body
    expect(b.basis).toBe('finish')
    expect(b.today).toBe(d(0))
    // Cancelled, stock and deleted lines are out; a line with no planned finish is not in the span.
    expect(b.lines.map((l) => l.lineKey)).toEqual(['P1', 'P2', 'P3', 'P4'])
    const line = (k: string) => b.lines.find((l) => l.lineKey === k)!
    expect(line('P1')).toMatchObject({ state: 'on-time', daysLate: 0, madeByDayQty: 100, remainingQty: 0, lastWorkDay: d(-3) })
    expect(line('P2')).toMatchObject({ state: 'late', daysLate: 2, madeByDayQty: 50, finishedQty: 100 })
    expect(line('P3')).toMatchObject({ state: 'overdue', daysLate: 2, madeByDayQty: 50, remainingQty: 150 })
    expect(line('P4')).toMatchObject({ state: 'coming', daysLate: 0, madeByDayQty: 0, remainingQty: 60, machineKey: '30' })
    expect(b.totals).toMatchObject({ lines: 4, onTime: 1, late: 1, overdue: 1, coming: 1, requiredQty: 480, finishedQty: 270, madeByDayQty: 200, remainingQty: 210, weightKg: 4000, finishedKg: 2500, remainingKg: 1500 })
    expect(b.past).toMatchObject({ lines: 3, requiredQty: 400, finishedQty: 250, madeByDayQty: 200, remainingQty: 150 })
    expect(b.ahead).toMatchObject({ lines: 1, requiredQty: 80, finishedQty: 20, remainingQty: 60 })
    // Every day of the span, with or without lines.
    expect(b.days.map((x) => [x.day, x.lines])).toEqual([[d(-3), 2], [d(-2), 1], [d(-1), 0], [d(0), 0], [d(1), 0], [d(2), 1]])
    expect(b.machines.map((m) => [m.key, m.name, m.factory, m.lines])).toEqual([['24', '24. Roll former', 'F1', 3], ['30', '30', '', 1]])
    expect(b.customers.map((c) => [c.customer, c.lines, c.overdue])).toEqual([['Small Co', 2, 1], ['Big Co', 2, 0]])
    expect(b.orders.map((o) => [o.orderNumber, o.firstDay, o.lastDay, o.requiredQty])).toEqual([['A', d(-3), d(-3), 200], ['B', d(-2), d(2), 280]])
    // What the span inherits: the old line still open, planned before it.
    expect(b.carried).toEqual({ lines: 1, remainingQty: 10, remainingKg: 100 })
    expect(b.truncated).toBe(false)
  })

  it('carries the overdue lines into the days to come', async () => {
    const res = await get<ErpPlanResponse>(`/erp-plan?from=${d(0)}&to=${d(6)}`)
    expect(res.body.lines.map((l) => l.lineKey)).toEqual(['P4'])
    expect(res.body.past.lines).toBe(0)
    // P3 (150 left of 200, 2,000 kg) and P7, both planned before today and open.
    expect(res.body.carried).toEqual({ lines: 2, remainingQty: 160, remainingKg: 1600 })
  })

  it('reads them by planned start: started on time or late, not started', async () => {
    const res = await get<ErpPlanResponse>(`/erp-plan?from=${d(-6)}&to=${d(0)}&basis=start`)
    expect(res.status, JSON.stringify(res.body)).toBe(200)
    const state = Object.fromEntries(res.body.lines.map((l) => [l.lineKey, [l.state, l.daysLate]]))
    expect(state).toEqual({
      P1: ['late', 1], // planned to start 6 days ago, first worked 5 days ago
      P2: ['late', 2],
      P3: ['late', 2],
      P4: ['on-time', 0], // pieces made, no row on the record: taken as started
      P9: ['overdue', 1],
    })
    expect(res.body.totals).toMatchObject({ lines: 5, onTime: 1, late: 3, overdue: 1, coming: 0 })
    expect(res.body.carried.lines).toBe(1) // P7: never started
  })

  it('reads the span by the planned days’ indexes', async () => {
    const { rows } = await app.db.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE tablename = 'production_orders' AND indexname LIKE 'production_orders_planned_%' ORDER BY 1`)
    expect(rows.map((r) => r.indexname)).toEqual(['production_orders_planned_finish_idx', 'production_orders_planned_start_idx'])
  })
})

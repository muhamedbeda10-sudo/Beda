// ============================================================================
// §25 — The ERP's plan, done and to come. Each order line carries the ERP's
// own planned start and planned finish. Read by either day over a span:
//   • the past (days before today): what should have been finished (or
//     started) by then, how much of it was, on time or late, and what is
//     still open;
//   • the days to come (today on): what the plan says will be finished, how
//     much of it is made already and how much is still to make.
// Pieces and weight, by day, machine, customer, order and line. It reads the
// order sheet and the production record, and changes nothing.
// ============================================================================

import {
  ERP_PLAN_MAX_DAYS,
  addDays,
  dayNumber,
  isDay,
  type ErpPlanBasis,
  type ErpPlanLine,
  type ErpPlanResponse,
  type ErpPlanState,
  type ErpPlanSum,
} from '@qc/shared/planning'
import { calendarDay } from '@qc/shared/rules'
import type { Config } from '../config'
import type { Db } from '../db/pool'
import { badRequest } from '../lib/errors'

/** The lines sent at most: the sums count every line. */
const MAX_LINES = 5000
/** How far back the lines a span inherits are looked for: older ones the ERP never closed. */
const CARRIED_DAYS = 365

const COLUMN: Record<ErpPlanBasis, string> = { finish: 'planned_finish', start: 'planned_start' }

/** A line the plan counts: not deleted, not cancelled, not the stock order. */
const COUNTED_SQL = `o.deleted_at IS NULL
  AND NOT (lower(btrim(o.erp_status)) LIKE 'cancel%' OR o.erp_status LIKE '%ملغ%' OR o.erp_status LIKE '%لغاء%') AND upper(btrim(o.order_number)) <> 'STOCK'`

interface Row {
  lineKey: string
  orderNumber: string
  itemCode: string
  item: string
  customer: string
  machineKey: string
  day: string
  plannedStart: string | null
  plannedFinish: string | null
  dueDate: string | null
  requiredQty: number
  finishedQty: number
  remainingQty: number
  weightKg: number | null
  firstWorkDay: string | null
  lastWorkDay: string | null
  madeByDay: number | null
  records: number
}

const emptySum = (): ErpPlanSum => ({ lines: 0, onTime: 0, late: 0, overdue: 0, coming: 0, requiredQty: 0, finishedQty: 0, madeByDayQty: 0, remainingQty: 0, weightKg: 0, finishedKg: 0, remainingKg: 0 })

const STATE_FIELD: Record<ErpPlanState, 'onTime' | 'late' | 'overdue' | 'coming'> = { 'on-time': 'onTime', late: 'late', overdue: 'overdue', coming: 'coming' }

/** A line against its planned day, as the day is today. */
export function erpPlanLine(r: Row, basis: ErpPlanBasis, today: string): ErpPlanLine {
  const required = Math.max(0, r.requiredQty)
  const remaining = Math.max(0, r.remainingQty)
  const finished = Math.max(0, required > 0 ? Math.min(r.finishedQty, required) : r.finishedQty)
  // Made by the day: the production record's rows up to it; a line the record does not have is taken at its finished quantity.
  let madeByDay = Math.max(0, Math.min(r.records > 0 ? (r.madeByDay ?? 0) : r.day < today ? finished : 0, required > 0 ? required : Infinity, finished))
  // Met, and the day it was: finished = nothing left (the last day worked); started = something made (the first day worked).
  const met = basis === 'finish' ? remaining <= 0 : finished > 0 || r.records > 0
  const metDay = basis === 'finish' ? r.lastWorkDay : r.firstWorkDay
  let state: ErpPlanState
  let daysLate = 0
  if (met) {
    state = metDay !== null && metDay > r.day ? 'late' : 'on-time'
    if (state === 'late') daysLate = dayNumber(metDay!) - dayNumber(r.day)
  } else if (r.day < today) {
    state = 'overdue'
    daysLate = dayNumber(today) - dayNumber(r.day)
  } else {
    state = 'coming'
  }
  // Finished by its day: all of it was made by then, whatever the record's rows say (a staged line's carry no pieces).
  if (basis === 'finish' && state === 'on-time') madeByDay = finished
  return {
    lineKey: r.lineKey,
    orderNumber: r.orderNumber,
    itemCode: r.itemCode,
    item: r.item,
    customer: r.customer,
    machineKey: r.machineKey,
    day: r.day,
    plannedStart: r.plannedStart,
    plannedFinish: r.plannedFinish,
    dueDate: r.dueDate,
    requiredQty: required,
    finishedQty: finished,
    madeByDayQty: madeByDay,
    remainingQty: remaining,
    weightKg: r.weightKg,
    firstWorkDay: r.firstWorkDay,
    lastWorkDay: r.lastWorkDay,
    state,
    daysLate,
  }
}

function add(s: ErpPlanSum, l: ErpPlanLine): void {
  s.lines++
  s[STATE_FIELD[l.state]]++
  s.requiredQty += l.requiredQty
  s.finishedQty += l.finishedQty
  s.madeByDayQty += l.madeByDayQty
  s.remainingQty += l.remainingQty
  const kg = Math.max(0, l.weightKg ?? 0)
  // A line's weight is of all its pieces: what is made weighs its finished share (all of it once nothing is left).
  const share = l.remainingQty <= 0 ? 1 : l.requiredQty > 0 ? Math.min(1, l.finishedQty / l.requiredQty) : 0
  s.weightKg += kg
  s.finishedKg += kg * share
  s.remainingKg += kg * (1 - share)
}

const rounded = <T extends ErpPlanSum>(s: T): T => ({
  ...s,
  requiredQty: Math.round(s.requiredQty),
  finishedQty: Math.round(s.finishedQty),
  madeByDayQty: Math.round(s.madeByDayQty),
  remainingQty: Math.round(s.remainingQty),
  weightKg: Math.round(s.weightKg),
  finishedKg: Math.round(s.finishedKg),
  remainingKg: Math.round(s.remainingKg),
})

export async function erpPlan(db: Db, config: Config, from: string, to: string, basis: ErpPlanBasis, now = new Date()): Promise<ErpPlanResponse> {
  if (!isDay(from) || !isDay(to) || to < from) throw badRequest('from and to: two days, YYYY-MM-DD, from first.')
  if (dayNumber(to) - dayNumber(from) + 1 > ERP_PLAN_MAX_DAYS) throw badRequest(`At most ${ERP_PLAN_MAX_DAYS} days at once.`)
  const today = calendarDay(now, config.FACTORY_TIMEZONE)
  const col = COLUMN[basis]
  // The span's lines by the planned day's index, then each one's rows of the production record in one grouped join.
  const { rows } = await db.query<Row>(
    `WITH l AS (
       SELECT o.id, btrim(o.line_key) AS line_key, btrim(o.order_number) AS order_number, btrim(o.item_code) AS item_code, btrim(o.item) AS item,
              btrim(o.customer) AS customer, ai.machine_key(o.work_center_code) AS machine_key, o.${col} AS day,
              o.planned_start, o.planned_finish, o.due_date, o.required_qty, o.finished_qty,
              GREATEST(COALESCE(o.erp_remaining_qty, o.required_qty - o.finished_qty), 0) AS remaining, o.weight_kg
         FROM production_orders o
        WHERE ${COUNTED_SQL} AND o.${col} BETWEEN $1 AND $2),
     r AS (
       SELECT l.id, min(p.work_day) AS first_day, max(p.work_day) AS last_day,
              sum(p.produced_qty) FILTER (WHERE p.work_day <= l.day) AS made_by_day, count(*)::int AS records
         FROM l JOIN production_task_records p ON lower(p.line_key) = lower(l.line_key) AND p.deleted_at IS NULL
        GROUP BY l.id)
     SELECT l.line_key AS "lineKey", l.order_number AS "orderNumber", l.item_code AS "itemCode", l.item, l.customer, l.machine_key AS "machineKey",
            l.day::text AS day, l.planned_start::text AS "plannedStart", l.planned_finish::text AS "plannedFinish", l.due_date::text AS "dueDate",
            l.required_qty::float8 AS "requiredQty", l.finished_qty::float8 AS "finishedQty", l.remaining::float8 AS "remainingQty", l.weight_kg::float8 AS "weightKg",
            r.first_day::text AS "firstWorkDay", r.last_day::text AS "lastWorkDay", r.made_by_day::float8 AS "madeByDay", COALESCE(r.records, 0) AS records
       FROM l LEFT JOIN r ON r.id = l.id
      ORDER BY l.day, l.order_number, l.line_key`,
    [from, to],
  )
  const lines = rows.map((r) => erpPlanLine(r, basis, today))

  const totals = emptySum()
  const past = emptySum()
  const ahead = emptySum()
  const days = new Map<string, ErpPlanSum & { day: string }>()
  for (let d = from; d <= to; d = addDays(d, 1)) days.set(d, { ...emptySum(), day: d })
  const machines = new Map<string, ErpPlanSum & { key: string; name: string; factory: string }>()
  const customers = new Map<string, ErpPlanSum & { customer: string }>()
  const orders = new Map<string, ErpPlanSum & { orderNumber: string; customer: string; firstDay: string; lastDay: string }>()
  for (const l of lines) {
    add(totals, l)
    add(l.day < today ? past : ahead, l)
    add(days.get(l.day)!, l)
    let m = machines.get(l.machineKey)
    if (!m) machines.set(l.machineKey, (m = { ...emptySum(), key: l.machineKey, name: l.machineKey === '' ? 'No machine' : l.machineKey, factory: '' }))
    add(m, l)
    let c = customers.get(l.customer)
    if (!c) customers.set(l.customer, (c = { ...emptySum(), customer: l.customer }))
    add(c, l)
    let o = orders.get(l.orderNumber)
    if (!o) orders.set(l.orderNumber, (o = { ...emptySum(), orderNumber: l.orderNumber, customer: l.customer, firstDay: l.day, lastDay: l.day }))
    add(o, l)
    if (l.day > o.lastDay) o.lastDay = l.day
  }
  if (machines.size > 0) {
    const named = await db.query<{ key: string; name: string; factory: string | null }>(
      `SELECT DISTINCT ON (ai.machine_key(code)) ai.machine_key(code) AS key, COALESCE(NULLIF(btrim(display_name), ''), name) AS name, factory
         FROM machines WHERE deleted_at IS NULL ORDER BY ai.machine_key(code), created_at`,
    )
    for (const n of named.rows) {
      const m = machines.get(n.key)
      if (m) Object.assign(m, { name: n.name, factory: n.factory ?? '' })
    }
  }

  // What the span inherits: planned before it (and before today), still not met.
  const before = from < today ? from : today
  const notMet =
    basis === 'finish'
      ? `COALESCE(o.erp_remaining_qty, o.required_qty - o.finished_qty) > 0`
      : `o.finished_qty <= 0 AND COALESCE(o.erp_remaining_qty, o.required_qty - o.finished_qty) > 0
         AND NOT EXISTS (SELECT 1 FROM production_task_records p WHERE lower(p.line_key) = lower(btrim(o.line_key)) AND p.deleted_at IS NULL)`
  const carried = await db.query<{ lines: number; qty: number; kg: number }>(
    `SELECT count(*)::int AS lines,
            COALESCE(sum(GREATEST(COALESCE(o.erp_remaining_qty, o.required_qty - o.finished_qty), 0)), 0)::float8 AS qty,
            COALESCE(sum(COALESCE(o.weight_kg, 0) * CASE WHEN o.required_qty > 0 THEN 1 - LEAST(1, GREATEST(o.finished_qty, 0) / o.required_qty) ELSE 1 END), 0)::float8 AS kg
       FROM production_orders o
      WHERE ${COUNTED_SQL} AND o.${col} < $1::date AND o.${col} >= $1::date - ${CARRIED_DAYS} AND ${notMet}`,
    [before],
  )

  const bySize = <T extends ErpPlanSum>(a: T, b: T) => b.weightKg - a.weightKg || b.requiredQty - a.requiredQty
  return {
    from,
    to,
    basis,
    today,
    totals: rounded(totals),
    past: rounded(past),
    ahead: rounded(ahead),
    days: [...days.values()].map(rounded),
    machines: [...machines.values()].map(rounded).sort(bySize),
    customers: [...customers.values()].map(rounded).sort(bySize),
    orders: [...orders.values()].map(rounded).sort((a, b) => a.firstDay.localeCompare(b.firstDay) || a.orderNumber.localeCompare(b.orderNumber)),
    lines: lines.slice(0, MAX_LINES),
    truncated: lines.length > MAX_LINES,
    carried: { lines: carried.rows[0].lines, remainingQty: Math.round(carried.rows[0].qty), remainingKg: Math.round(carried.rows[0].kg) },
  }
}

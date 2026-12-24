// ============================================================================
// QA → Analysis: one read of the quality registers' figures over a period.
// Each part is worked out only for whoever may open its register; the rest
// come back null. Everything is filtered on the registers' indexed dates.
// ============================================================================

import { Router } from 'express'
import { z } from 'zod'
import { DUE_SOON_DAYS } from '@qc/shared/calibration'
import {
  QA_ANALYSIS_MAX_MONTHS, QA_ANALYSIS_NEEDS, monthsBetween,
  type QaAnalysis, type QaCalibrationAnalysis, type QaCount, type QaMtcAnalysis, type QaOutsourceAnalysis, type QaReceivingAnalysis, type QaRecordsAnalysis, type QaSuppliersAnalysis,
} from '@qc/shared/qaAnalysis'
import type { QualityKind } from '@qc/shared/qualityRecords'
import { calendarDay } from '@qc/shared/rules'
import type { AppContext } from '../context'
import { requireAnyPermission, requireUser, userCan } from '../auth/middleware'
import { badRequest } from '../lib/errors'
import { parse } from '../lib/validate'
import { qualityDay } from './qualityRecords.schemas'

const querySchema = z.object({ from: qualityDay, to: qualityDay })
/** The longest a list of names or suppliers runs on the page. */
const TOP = 8

export function qaAnalysisRoutes(ctx: AppContext): Router {
  const r = Router()
  const TZ = ctx.config.FACTORY_TIMEZONE
  type Range = { from: string; to: string; months: string[] }

  async function records(kind: QualityKind, { from, to, months }: Range): Promise<QaRecordsAnalysis> {
    const about = kind === 'ncr' ? 'sources' : 'issues'
    const [byMonth, open, names] = await Promise.all([
      ctx.db.query<{ month: string; count: number }>(`SELECT to_char(date, 'YYYY-MM') AS month, count(*)::int AS count FROM quality_records
        WHERE kind = $1 AND deleted_at IS NULL AND date BETWEEN $2::date AND $3::date GROUP BY 1`, [kind, from, to]),
      ctx.db.query<{ open: number }>(`SELECT count(*)::int AS open FROM quality_records WHERE kind = $1 AND status = 'open' AND deleted_at IS NULL`, [kind]),
      ctx.db.query<QaCount>(`SELECT a.label, count(*)::int AS count FROM quality_records q
          CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(q.data->$4) = 'array' THEN q.data->$4 ELSE '[]'::jsonb END) AS a(label)
        WHERE q.kind = $1 AND q.deleted_at IS NULL AND q.date BETWEEN $2::date AND $3::date GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${TOP}`, [kind, from, to, about]),
    ])
    const counts = new Map(byMonth.rows.map((m) => [m.month, m.count]))
    return {
      total: byMonth.rows.reduce((t, m) => t + m.count, 0), open: open.rows[0].open,
      months: months.map((month) => ({ month, count: counts.get(month) ?? 0 })), about: names.rows,
    }
  }

  async function receiving({ from, to, months }: Range): Promise<QaReceivingAnalysis> {
    const LINES = `FROM receiving_notes d JOIN receiving_note_lines l ON l.note_id = d.id JOIN purchase_orders p ON p.id = d.po_id`
    const PERIOD = `d.deleted_at IS NULL AND d.delivered_on BETWEEN $1::date AND $2::date`
    const DECIDED = `e.kind = 'decided' AND d.deleted_at IS NULL AND e.at >= ($1::date)::timestamp AT TIME ZONE $3 AND e.at < ($2::date + 1)::timestamp AT TIME ZONE $3`
    const [byMonth, hold, changed, reasons, suppliers] = await Promise.all([
      ctx.db.query<{ month: string; status: 'accepted' | 'partial' | 'rejected' | 'hold' | 'pending'; count: number }>(
        `SELECT to_char(d.delivered_on, 'YYYY-MM') AS month, l.status, count(*)::int AS count ${LINES} WHERE ${PERIOD} GROUP BY 1, 2`, [from, to]),
      ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n ${LINES} WHERE d.deleted_at IS NULL AND l.status = 'hold'`),
      ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM receiving_note_events e JOIN receiving_notes d ON d.id = e.note_id
        WHERE ${DECIDED} AND e.from_status <> 'pending' AND e.from_status <> e.status`, [from, to, TZ]),
      // From the history: a line forgets why it was on Hold once the Hold is decided.
      ctx.db.query<QaCount>(`SELECT e.hold_reason AS label, count(*)::int AS count FROM receiving_note_events e JOIN receiving_notes d ON d.id = e.note_id
        WHERE ${DECIDED} AND e.status = 'hold' AND e.from_status <> 'hold' AND e.hold_reason <> '' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${TOP}`, [from, to, TZ]),
      ctx.db.query<{ supplier: string; items: number; rejected: number }>(`SELECT p.supplier, count(*)::int AS items, count(*) FILTER (WHERE l.status IN ('rejected', 'partial'))::int AS rejected
        ${LINES} WHERE ${PERIOD} AND btrim(p.supplier) <> '' GROUP BY 1 HAVING count(*) FILTER (WHERE l.status IN ('rejected', 'partial')) > 0 ORDER BY 3 DESC, 2 DESC, 1 LIMIT ${TOP}`, [from, to]),
    ])
    const totals = { accepted: 0, partial: 0, rejected: 0, hold: 0, pending: 0 }
    const perMonth = new Map(months.map((month) => [month, { month, accepted: 0, partial: 0, rejected: 0, hold: 0, pending: 0 }]))
    for (const row of byMonth.rows) {
      totals[row.status] += row.count
      perMonth.get(row.month)![row.status] = row.count
    }
    return { ...totals, holdNow: hold.rows[0].n, changed: changed.rows[0].n, months: [...perMonth.values()], holdReasons: reasons.rows, suppliers: suppliers.rows }
  }

  async function mtc({ from, to }: Range): Promise<QaMtcAnalysis> {
    return (await ctx.db.query<QaMtcAnalysis>(`SELECT count(*)::int AS coils, count(*) FILTER (WHERE r.id IS NULL)::int AS missing
      FROM receiving_note_coils c JOIN receiving_notes d ON d.id = c.note_id LEFT JOIN coils r ON lower(r.coil_number) = lower(btrim(c.coil_number)) AND r.deleted_at IS NULL
      WHERE d.deleted_at IS NULL AND d.delivered_on BETWEEN $1::date AND $2::date`, [from, to])).rows[0]
  }

  async function outsource({ from, to }: Range): Promise<QaOutsourceAnalysis> {
    const sum = (c: string) => `COALESCE(sum(x.${c}), 0)::float8`
    // The visits of the period, an item counted once however many stages it was inspected at, as migration 0112 counts it.
    const ITEMS = `WITH stage AS (
        SELECT i.item_id, i.process, sum(i.qty_inspected) AS inspected, sum(i.qty_accepted) AS accepted, sum(i.qty_rejected) AS rejected, sum(i.qty_hold) AS hold,
               sum(i.qty_concession) AS concession, outsource_last_stage(array_agg(i.process) OVER (PARTITION BY i.item_id)) AS last_seen
          FROM outsource_inspections i WHERE i.deleted_at IS NULL AND i.inspected_on BETWEEN $1::date AND $2::date GROUP BY i.item_id, i.process),
      x AS (
        SELECT p.supplier, max(s.inspected) AS inspected, sum(s.rejected) AS rejected, sum(s.hold) AS hold,
               sum(s.accepted) FILTER (WHERE s.process = COALESCE(outsource_last_stage(p.processes), s.last_seen)) AS accepted,
               sum(s.concession) FILTER (WHERE s.process = COALESCE(outsource_last_stage(p.processes), s.last_seen)) AS concession
          FROM stage s JOIN outsource_items t ON t.id = s.item_id AND t.deleted_at IS NULL JOIN outsource_projects p ON p.id = t.project_id AND p.deleted_at IS NULL
         GROUP BY t.id, p.id)`
    const [totals, suppliers] = await Promise.all([
      ctx.db.query<Omit<QaOutsourceAnalysis, 'suppliers'>>(`${ITEMS} SELECT ${sum('inspected')} AS inspected, ${sum('accepted')} AS accepted, ${sum('rejected')} AS rejected, ${sum('hold')} AS hold, ${sum('concession')} AS concession FROM x`, [from, to]),
      ctx.db.query<QaOutsourceAnalysis['suppliers'][number]>(`${ITEMS} SELECT x.supplier, ${sum('inspected')} AS inspected, ${sum('rejected')} AS rejected FROM x WHERE btrim(x.supplier) <> ''
        GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${TOP}`, [from, to]),
    ])
    return { ...totals.rows[0], suppliers: suppliers.rows }
  }

  async function calibration(): Promise<QaCalibrationAnalysis> {
    return (await ctx.db.query<QaCalibrationAnalysis>(`SELECT count(*)::int AS "inUse", count(*) FILTER (WHERE next_due_on < $1::date)::int AS overdue,
        count(*) FILTER (WHERE next_due_on BETWEEN $1::date AND $1::date + ${DUE_SOON_DAYS})::int AS "dueSoon", count(*) FILTER (WHERE next_due_on IS NULL)::int AS "notCalibrated"
      FROM calibration_items WHERE deleted_at IS NULL AND scrapped_at IS NULL`, [calendarDay(new Date(), TZ)])).rows[0]
  }

  async function suppliers(): Promise<QaSuppliersAnalysis> {
    const grade = (g: string) => `count(*) FILTER (WHERE r.grade = '${g}')::int AS "grade${g}"`
    return (await ctx.db.query<QaSuppliersAnalysis>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE s.status = 'approved')::int AS approved, count(*) FILTER (WHERE s.status = 'rejected')::int AS rejected,
        count(*) FILTER (WHERE s.status IN ('pre-assessment', 'awaiting-audit', 'audit'))::int AS "inProgress", count(*) FILTER (WHERE s.status = 'not-assessed')::int AS "notAssessed",
        ${grade('A')}, ${grade('B')}, ${grade('C')}, count(*) FILTER (WHERE r.id IS NULL)::int AS "notRated"
      FROM suppliers s LEFT JOIN supplier_ratings r ON r.id = s.rating_id WHERE s.deleted_at IS NULL`)).rows[0]
  }

  r.get('/', requireAnyPermission(...QA_ANALYSIS_NEEDS), async (req, res) => {
    const user = requireUser(req)
    const { from, to } = parse(querySchema, req.query)
    if (from > to) throw badRequest('The range ends before it starts.')
    if (Number(to.slice(0, 4)) - Number(from.slice(0, 4)) > QA_ANALYSIS_MAX_MONTHS / 12) throw badRequest(`Choose at most ${QA_ANALYSIS_MAX_MONTHS} months.`)
    const months = monthsBetween(from, to)
    if (months.length > QA_ANALYSIS_MAX_MONTHS) throw badRequest(`Choose at most ${QA_ANALYSIS_MAX_MONTHS} months.`)
    const range: Range = { from, to, months }
    const [complaintsPart, ncrPart, receivingPart, mtcPart, outsourcePart, calibrationPart, suppliersPart] = await Promise.all([
      userCan(user, 'view-customer-complaints') ? records('customer-complaint', range) : null,
      userCan(user, 'view-ncr') ? records('ncr', range) : null,
      userCan(user, 'view-receiving') ? receiving(range) : null,
      userCan(user, 'view-receiving') ? mtc(range) : null,
      userCan(user, 'view-outsource') ? outsource(range) : null,
      userCan(user, 'view-calibration') ? calibration() : null,
      userCan(user, 'view-suppliers') ? suppliers() : null,
    ])
    const body: QaAnalysis = { from, to, complaints: complaintsPart, ncr: ncrPart, receiving: receivingPart, mtc: mtcPart, outsource: outsourcePart, calibration: calibrationPart, suppliers: suppliersPart }
    res.json(body)
  })

  return r
}

// §15 — the quality dashboard. One overview call assembles every figure for
// a period and its comparison; the thresholds that colour them live in
// app_settings and are edited by an administrator, with the old values in
// the audit log.

import { Router } from 'express'
import { z } from 'zod'
import {
  DASHBOARD_COLS,
  DASHBOARD_HINT_MAX,
  DASHBOARD_MAX_H,
  DASHBOARD_TITLE_MAX,
  DEFAULT_KPI_THRESHOLDS,
  GENERAL_MONTHS,
  defaultDashboardLayouts,
  normaliseDashboardLayouts,
  INSIGHT_KEY_MAX,
  KPI_DRILL_LIMIT,
  RANKING_WEIGHTS,
  resolveGrain,
  pct,
  rankInspectors,
  type KpiBreakdown,
  type KpiComparisons,
  type KpiMaterials,
  type KpiDrillResponse,
  type KpiFilters,
  type KpiGeneral,
  type KpiInspectorRanking,
  type KpiInspectorRaw,
  type KpiListCounts,
  type KpiOverview,
  type KpiThresholds,
} from '@qc/shared/kpi'
import type { DashboardLayoutResponse, HiddenInsightRequest, HiddenInsightsResponse, KpiSpanResponse, KpiThresholdsResponse, SaveDashboardLayoutRequest } from '@qc/shared/api'
import { DISPOSITIONS, PROCESSES, type Disposition, type Process } from '@qc/shared/types'
import { factoryDay } from '@qc/shared/rules'
import type { AppContext } from '../context'
import type { Queryable } from '../db/pool'
import { withTransaction } from '../db/pool'
import { parse } from '../lib/validate'
import { badRequest } from '../lib/errors'
import { requirePermission, requireUser, userCan, type AuthUser } from '../auth/middleware'
import { auditChanges } from '../audit/service'
import { buildInsights } from './kpi.insights'
import {
  loadBreakdown,
  loadDaily,
  loadDefectDetails,
  loadDefectRateBands,
  loadDiscipline,
  loadFactoryMonths,
  loadCompareBlock,
  loadMachineDefects,
  loadMaterials,
  loadFirstDataMonth,
  loadDrill,
  loadFirstPart,
  loadFirstPartDrill,
  loadScopeTotals,
  loadGroups,
  loadHolds,
  loadInspectorRaw,
  loadItemDefects,
  loadMachineMonths,
  loadMonthly,
  loadPaintByItem,
  loadPareto,
  loadParetoByMachine,
  loadSuppliers,
  loadTotals,
  type PeriodFilters,
} from './kpi.sql'

export const KPI_THRESHOLDS_KEY = 'kpi-thresholds'
export const DASHBOARD_LAYOUT_KEY = 'dashboard-layout'
const MAX_PERIOD_DAYS = 366

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')
const optionalText = z.string().trim().min(1).max(120).optional()
/** `allMachines=1`: count the machines left out of the dashboard too (the general page's breakdown and what is behind its numbers). */
const allMachines = z.enum(['0', '1']).optional().transform((v) => v === '1')

const OverviewQuery = z.object({
  from: day,
  to: day,
  prevFrom: day,
  prevTo: day,
  factory: optionalText,
  process: optionalText,
  workCenterCode: optionalText,
  itemCode: optionalText,
  inspectorId: z.string().uuid().optional(),
  shift: z.enum(['A', 'B', 'C']).optional(),
})

/** One value, or several separated by commas: "24,25,31". */
function listOf(raw: string | undefined): string[] | undefined {
  const values = (raw ?? '').split(',').map((c) => c.trim()).filter(Boolean)
  return values.length ? Array.from(new Set(values)) : undefined
}
const machineCodes = listOf
const factoryNames = listOf
/** Process groups, each one of the register's; anything else is refused. */
function processNames(raw: string | undefined): Process[] | undefined {
  const values = listOf(raw)
  if (!values) return undefined
  for (const v of values) if (!(PROCESSES as readonly string[]).includes(v)) throw badRequest(`Process "${v}" is not one of the register's groups.`)
  return values as Process[]
}

const GeneralQuery = z.object({ from: day, to: day })

const BreakdownQuery = z.object({
  from: day,
  to: day,
  factory: optionalText,
  process: optionalText,
  workCenterCode: optionalText,
  itemCode: optionalText,
  allMachines,
})

const DrillQuery = z.object({
  from: day,
  to: day,
  basis: z.enum(['produced', 'sampled']).default('produced'),
  factory: optionalText,
  process: optionalText,
  workCenterCode: optionalText,
  itemCode: optionalText,
  inspectorId: z.string().uuid().optional(),
  shift: z.enum(['A', 'B', 'C']).optional(),
  orderId: z.string().uuid().optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/, 'YYYY-MM').optional(),
  defect: z.string().trim().min(1).max(200).optional(),
  disposition: z.enum(DISPOSITIONS as unknown as [Disposition, ...Disposition[]]).optional(),
  allMachines,
})

const FirstPartDrillQuery = z.object({
  from: day,
  to: day,
  factory: optionalText,
  process: optionalText,
  workCenterCode: optionalText,
  itemCode: optionalText,
  qtyFrom: z.coerce.number().min(0),
  qtyTo: z.coerce.number().min(0).optional(),
  allMachines,
})

const layoutItem = z.object({
  i: z.string().trim().min(1).max(60),
  x: z.number().int().min(0).max(DASHBOARD_COLS - 1),
  y: z.number().int().min(0).max(100000),
  w: z.number().int().min(1).max(DASHBOARD_COLS),
  h: z.number().int().min(1).max(DASHBOARD_MAX_H),
  title: z.string().trim().max(DASHBOARD_TITLE_MAX).optional(),
  hint: z.string().trim().max(DASHBOARD_HINT_MAX).optional(),
  hidden: z.boolean().optional(),
})
// The comparisons page came later: a client that does not send it keeps its defaults.
const LayoutBody = z.object({ layouts: z.object({ general: z.array(layoutItem).max(100), details: z.array(layoutItem).max(100), comparisons: z.array(layoutItem).max(100).default([]),
  tabs: z.array(z.object({
    name: z.string().trim().min(1).max(48),
    page: z.enum(['general', 'details']),
    items: z.array(layoutItem).min(1).max(100),
  })).max(12).optional(),
}) })

const grainChoice = z.enum(['auto', 'day', 'week', 'month']).default('auto')

/** A list sent as one JSON array in the address, so a value may hold a comma; absent is the empty list. */
function jsonList<T extends z.ZodTypeAny>(item: T) {
  return z
    .string()
    .max(4000)
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === '') return []
      try {
        return JSON.parse(v) as unknown
      } catch {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Not a JSON list.' })
        return z.NEVER
      }
    })
    .pipe(z.array(item).max(100))
}

const CompareQuery = z.object({ from: day, to: day, process: z.enum(PROCESSES as unknown as [Process, ...Process[]]), grain: grainChoice })

const MaterialsQuery = z.object({
  from: day,
  to: day,
  /** Roll forming machine codes, comma separated; none is every roll forming machine. */
  workCenterCode: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .transform((v) => (v ? Array.from(new Set(v.split(',').map((c) => c.trim()).filter(Boolean))) : [])),
  /** The trend's thicknesses, a JSON array; none is every thickness. */
  thicknesses: jsonList(z.number().positive().max(1000)),
  material: z.enum(['all', 'black', 'galvanized']).default('all'),
  /** The trend's suppliers, a JSON array (a name may hold a comma); '' is the coils with none recorded; none is every supplier. */
  suppliers: jsonList(z.string().trim().max(200)),
  /** The trend's coil grades, a JSON array; none is every grade. */
  grades: jsonList(z.string().trim().min(1).max(60)),
  grain: grainChoice,
})

const rate = z.number().min(0).max(100)
const ThresholdsBody = z
  .object({
    defectRateGreen: rate,
    defectRateAmber: rate,
    fpyGreen: rate,
    fpyAmber: rate,
    dimFailGreen: rate,
    dimFailAmber: rate,
    cpkGreen: z.number().min(0).max(10),
    cpkAmber: z.number().min(0).max(10),
    minReadingsForCpk: z.number().int().min(3).max(1000),
    ptRejectGreen: rate,
    ptRejectAmber: rate,
    holdAgeAmberDays: z.number().int().min(0).max(365),
    holdAgeRedDays: z.number().int().min(0).max(365),
    idleMachineDays: z.number().int().min(1).max(365),
    trendAlertPct: z.number().min(1).max(1000),
    minSamplesForRanking: z.number().int().min(1).max(1000),
  })
  .strict()
  .superRefine((t, ctx) => {
    const ordered: [keyof KpiThresholds, keyof KpiThresholds, string][] = [
      ['defectRateGreen', 'defectRateAmber', 'Defect rate: green must not exceed amber.'],
      ['dimFailGreen', 'dimFailAmber', 'Dimension failures: green must not exceed amber.'],
      ['ptRejectGreen', 'ptRejectAmber', 'PT rejects: green must not exceed amber.'],
      ['holdAgeAmberDays', 'holdAgeRedDays', 'Hold age: amber must not exceed red.'],
      ['fpyAmber', 'fpyGreen', 'First-pass yield: amber must not exceed green.'],
      ['cpkAmber', 'cpkGreen', 'Cpk: amber must not exceed green.'],
    ]
    for (const [low, high, message] of ordered) {
      if (t[low] > t[high]) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [high], message })
    }
  })

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

function validDay(s: string): boolean {
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Today's factory day (08:00 to 08:00 where the factory sits): at 02:00 it is still yesterday's. */
function factoryToday(tz: string): string {
  return factoryDay(new Date(), tz)
}

/** The YYYY-MM that is `n` months before this one. */
function monthsBefore(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const idx = y * 12 + (m - 1) - n
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`
}

/** Whole months from `from` to `to` (both YYYY-MM): 2026-06 to 2026-09 is 3. */
function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  return ty * 12 + tm - (fy * 12 + fm)
}

function checkRange(from: string, to: string, label: string): void {
  if (!validDay(from) || !validDay(to)) throw badRequest(`${label}: not a calendar day.`)
  const n = daysBetween(from, to)
  if (n < 0) throw badRequest(`${label}: "from" is after "to".`)
  if (n + 1 > MAX_PERIOD_DAYS) throw badRequest(`${label}: at most ${MAX_PERIOD_DAYS} days.`)
}

/** The stored thresholds over the defaults, so a new key added later still has a value. */
export async function loadThresholds(q: Queryable): Promise<KpiThresholdsResponse> {
  const { rows } = await q.query<{ value: Partial<KpiThresholds>; updatedAt: string | null; updatedByName: string | null }>(
    `SELECT value, updated_at AS "updatedAt", updated_by_name AS "updatedByName" FROM app_settings WHERE key = $1`,
    [KPI_THRESHOLDS_KEY],
  )
  const row = rows[0]
  const thresholds: KpiThresholds = { ...DEFAULT_KPI_THRESHOLDS }
  if (row) {
    for (const key of Object.keys(DEFAULT_KPI_THRESHOLDS) as (keyof KpiThresholds)[]) {
      const v = row.value[key]
      if (typeof v === 'number' && Number.isFinite(v)) thresholds[key] = v
    }
  }
  return { thresholds, updatedAt: row?.updatedAt ?? undefined, updatedByName: row?.updatedByName ?? undefined }
}

/**
 * §16 — one inspector's work across every factory, as a single row. Counts
 * add up because a machine belongs to one factory and an order line to one
 * machine; the days worked are taken from the period's own count, since an
 * inspector on two factories on one day worked one day; and the detection
 * index is re-weighted by the pieces behind each factory's figure.
 */
function foldFactories(perFactory: KpiInspectorRaw[], activeDays: Map<string, number>): KpiInspectorRaw[] {
  const byInspector = new Map<string, KpiInspectorRaw[]>()
  for (const row of perFactory) {
    const rows = byInspector.get(row.inspectorId)
    if (rows) rows.push(row)
    else byInspector.set(row.inspectorId, [row])
  }
  return Array.from(byInspector, ([inspectorId, rows]) => {
    const sum = (pick: (r: KpiInspectorRaw) => number) => rows.reduce((n, r) => n + pick(r), 0)
    const weighed = rows.filter((r) => r.detectionIndex !== null)
    const weighedPieces = weighed.reduce((n, r) => n + r.pieces, 0)
    return {
      inspectorId,
      name: rows[0].name,
      factory: '',
      samples: sum((r) => r.samples),
      pieces: sum((r) => r.pieces),
      activeDays: activeDays.get(`${inspectorId}|`) ?? 0,
      lines: sum((r) => r.lines),
      machines: sum((r) => r.machines),
      dimensionRows: sum((r) => r.dimensionRows),
      dimensionsMeasured: sum((r) => r.dimensionsMeasured),
      coilsUsed: sum((r) => r.coilsUsed),
      coilsFromRegister: sum((r) => r.coilsFromRegister),
      sessionsClosed: sum((r) => r.sessionsClosed),
      sessionsClosedWithFinalQty: sum((r) => r.sessionsClosedWithFinalQty),
      emptySessions: sum((r) => r.emptySessions),
      sessionsOpened: sum((r) => r.sessionsOpened),
      corrections: sum((r) => r.corrections),
      reRecorded: sum((r) => r.reRecorded),
      defectRecords: sum((r) => r.defectRecords),
      detectionIndex: weighedPieces > 0 ? weighed.reduce((n, r) => n + (r.detectionIndex ?? 0) * r.pieces, 0) / weighedPieces : null,
    }
  })
}

export function kpiRoutes(ctx: AppContext): Router {
  const r = Router()
  r.use(requirePermission('view-dashboard'))

  /** The first day anything was recorded — where the period strip begins. */
  r.get('/span', async (_req, res) => {
    const { rows } = await ctx.db.query<{ firstDay: string | null }>(
      `SELECT to_char(ai.factory_day(LEAST(
                (SELECT min(started_at) FROM inspection_sessions WHERE deleted_at IS NULL),
                (SELECT min(created_at) FROM inspection_samples WHERE deleted_at IS NULL)
              ), $1), 'YYYY-MM-DD') AS "firstDay"`,
      [ctx.config.FACTORY_TIMEZONE],
    )
    const body: KpiSpanResponse = { firstDay: rows[0]?.firstDay ?? null }
    res.json(body)
  })

  r.get('/thresholds', async (_req, res) => {
    res.json(await loadThresholds(ctx.db))
  })

  r.put('/thresholds', requirePermission('manage-configuration'), async (req, res) => {
    const user = requireUser(req)
    const next = parse(ThresholdsBody, req.body)
    const body = await withTransaction(ctx.db, async (tx) => {
      const before = (await loadThresholds(tx)).thresholds
      await tx.query(
        `INSERT INTO app_settings (key, value, updated_by_id, updated_by_name, updated_at)
         VALUES ($1, $2::jsonb, $3, $4, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by_id = EXCLUDED.updated_by_id,
           updated_by_name = EXCLUDED.updated_by_name, updated_at = now()`,
        [KPI_THRESHOLDS_KEY, JSON.stringify(next), user.id, user.name],
      )
      await auditChanges(tx, { userId: user.id, userName: user.name, entity: 'AppSettings', entityId: KPI_THRESHOLDS_KEY }, { ...before }, { ...next })
      return loadThresholds(tx)
    })
    res.json(body)
  })

  // ---- The board's layout -----------------------------------------------------
  // The layout an administrator saved for everyone, before layouts became
  // personal, is the fixed default: nothing here writes it any more. Every
  // person without a layout of their own reads it (the code's defaults while
  // none was ever saved); an administrator arranges the board for themselves
  // only, and a widget added later lands below the rest either way.

  async function loadDefaultLayout(q: Queryable): Promise<DashboardLayoutResponse> {
    const { rows } = await q.query<{ value: unknown; updatedAt: string; updatedByName: string | null }>(
      `SELECT value, updated_at AS "updatedAt", updated_by_name AS "updatedByName" FROM app_settings WHERE key = $1`,
      [DASHBOARD_LAYOUT_KEY],
    )
    const row = rows[0]
    const layouts = row ? normaliseDashboardLayouts(row.value) : defaultDashboardLayouts()
    return { layouts, isDefault: true, updatedAt: row?.updatedAt, updatedByName: row?.updatedByName ?? undefined }
  }

  /** What this person sees: their own arrangement if they may keep one and have, the default otherwise. */
  async function loadLayout(q: Queryable, user: AuthUser): Promise<DashboardLayoutResponse> {
    if (userCan(user, 'manage-configuration')) {
      const { rows } = await q.query<{ layouts: unknown; updatedAt: string }>(
        `SELECT layouts, updated_at AS "updatedAt" FROM dashboard_user_layouts WHERE user_id = $1 AND layouts IS NOT NULL`,
        [user.id],
      )
      const own = rows[0]
      if (own) return { layouts: normaliseDashboardLayouts(own.layouts), isDefault: false, updatedAt: own.updatedAt }
    }
    return loadDefaultLayout(q)
  }

  r.get('/layout', async (req, res) => {
    res.json(await loadLayout(ctx.db, requireUser(req)))
  })

  /** An administrator's own arrangement: nobody else's board changes. */
  r.put('/layout', requirePermission('manage-configuration'), async (req, res) => {
    const user = requireUser(req)
    const body = parse(LayoutBody, req.body) as SaveDashboardLayoutRequest
    // Unknown widgets are dropped and missing ones appended, so what is stored is always whole.
    const layouts = normaliseDashboardLayouts(body.layouts)
    await ctx.db.query(
      `INSERT INTO dashboard_user_layouts (user_id, layouts) VALUES ($1, $2::jsonb)
         ON CONFLICT (user_id) DO UPDATE SET layouts = EXCLUDED.layouts`,
      [user.id, JSON.stringify(layouts)],
    )
    res.json(await loadLayout(ctx.db, user))
  })

  /** Back to the default, for this administrator only; the row stays with its layout cleared. */
  r.delete('/layout', requirePermission('manage-configuration'), async (req, res) => {
    const user = requireUser(req)
    await ctx.db.query(`UPDATE dashboard_user_layouts SET layouts = NULL WHERE user_id = $1 AND layouts IS NOT NULL`, [user.id])
    res.json(await loadLayout(ctx.db, user))
  })

  r.get('/overview', async (req, res) => {
    const user = requireUser(req)
    const q = parse(OverviewQuery, req.query)
    checkRange(q.from, q.to, 'Period')
    checkRange(q.prevFrom, q.prevTo, 'Comparison period')
    const { thresholds } = await loadThresholds(ctx.db)
    const tz = ctx.config.FACTORY_TIMEZONE
    const common = { tz, factories: factoryNames(q.factory), processes: processNames(q.process), workCenterCodes: machineCodes(q.workCenterCode), itemCode: q.itemCode, inspectorId: q.inspectorId, shift: q.shift }
    const cur: PeriodFilters = { ...common, from: q.from, to: q.to }
    const prev: PeriodFilters = { ...common, from: q.prevFrom, to: q.prevTo }
    const db = ctx.db
    const [
      current,
      previous,
      daily,
      monthly,
      pareto,
      defectDetails,
      byMachine,
      byMachinePrevious,
      byInspector,
      byShift,
      byItem,
      suppliers,
      holds,
      disciplineRaw,
      inspectorRaw,
      defectRateBands,
      paretoByMachine,
      itemDefects,
      paintByItem,
    ] = await Promise.all([
        loadTotals(db, cur),
        loadTotals(db, prev),
        loadDaily(db, cur),
        loadMonthly(db, cur),
        loadPareto(db, cur),
        loadDefectDetails(db, cur),
        loadGroups(db, cur, 'machine'),
        loadGroups(db, prev, 'machine'),
        loadGroups(db, cur, 'inspector'),
        loadGroups(db, cur, 'shift'),
        loadGroups(db, cur, 'item'),
        loadSuppliers(db, cur),
        loadHolds(db, cur, thresholds),
        loadDiscipline(db, cur),
        loadInspectorRaw(db, cur),
        loadDefectRateBands(db, cur),
        loadParetoByMachine(db, cur),
        loadItemDefects(db, cur),
        loadPaintByItem(db, cur),
      ])

    // §16 — the ranking: one list across everything the filters match, and one
    // per factory, since the factories do not run the same work and a place
    // won in one says little about another.
    const factories = Array.from(new Set(inspectorRaw.perFactory.map((r) => r.factory))).sort((a, b) => a.localeCompare(b))
    const inspectorRanking: KpiInspectorRanking = {
      overall: rankInspectors(foldFactories(inspectorRaw.perFactory, inspectorRaw.activeDays), thresholds.minSamplesForRanking),
      byFactory: factories.map((name) => ({
        ...rankInspectors(
          inspectorRaw.perFactory.filter((r) => r.factory === name),
          thresholds.minSamplesForRanking,
        ),
        factory: name,
      })),
      minSamples: thresholds.minSamplesForRanking,
      weights: RANKING_WEIGHTS,
    }
    const filters: KpiFilters = {
      from: q.from,
      to: q.to,
      prevFrom: q.prevFrom,
      prevTo: q.prevTo,
      factories: factoryNames(q.factory),
      processes: processNames(q.process),
      workCenterCodes: machineCodes(q.workCenterCode),
      itemCode: q.itemCode,
      inspectorId: q.inspectorId,
      shift: q.shift,
    }
    const discipline = {
      closedWithoutFinalQty: disciplineRaw.closedWithoutFinalQty,
      samplesReRecorded: disciplineRaw.samplesReRecorded,
      corrections: disciplineRaw.corrections,
      sessionsDiscarded: disciplineRaw.sessionsDiscarded,
      typedCoilPct: disciplineRaw.coilsUsed > 0 ? Math.round((disciplineRaw.coilsTyped / disciplineRaw.coilsUsed) * 1000) / 10 : null,
      gradeAcknowledgements: disciplineRaw.gradeAcknowledgements,
      notes: disciplineRaw.notes,
      emptyOpenSessions: disciplineRaw.emptyOpenSessions,
      coveragePct: disciplineRaw.openLines > 0 ? Math.round((disciplineRaw.openLinesInspected / disciplineRaw.openLines) * 1000) / 10 : null,
      openLines: disciplineRaw.openLines,
      openLinesInspected: disciplineRaw.openLinesInspected,
    }
    // The figures above are counted over every record the filters match. These
    // lists are the largest few of something, so the page is told how many
    // exist behind each one and never implies the few are all there is.
    const counts: KpiListCounts = {
      defectTypes: pareto.types,
      machines: byMachine.total,
      inspectors: byInspector.total,
      shifts: byShift.total,
      items: byItem.total,
      suppliers: suppliers.total,
      paintItems: paintByItem.total,
      holds: holds.total,
    }
    const shownPieces = pareto.rows.reduce((n, row) => n + row.pieces, 0)
    const otherTypes = pareto.types - pareto.rows.length
    const draft = {
      filters,
      thresholds,
      generatedAt: new Date().toISOString(),
      counts,
      ...(otherTypes > 0
        ? {
            paretoOthers: {
              types: otherTypes,
              pieces: Math.round((pareto.totalPieces - shownPieces) * 100) / 100,
              sharePct: pct(pareto.totalPieces - shownPieces, pareto.totalPieces) ?? 0,
            },
          }
        : {}),
      current,
      previous,
      daily,
      monthly,
      defectRateBands,
      pareto: pareto.rows,
      defectDetails,
      paretoByMachine,
      byMachine: byMachine.rows,
      byMachinePrevious: byMachinePrevious.rows,
      byInspector: byInspector.rows,
      byShift: byShift.rows,
      byItem: byItem.rows,
      itemDefects,
      suppliers: suppliers.rows,
      paintByItem: paintByItem.rows,
      holds: holds.rows,
      holdTotals: holds.totals,
      discipline,
      // The scores are an administrator's; a viewer has the names, for the filter.
      inspectorRanking: userCan(user, 'view-inspector-ranking') ? inspectorRanking : null,
      inspectors: [...inspectorRanking.overall.ranked, ...inspectorRanking.overall.unranked].map((r) => ({ inspectorId: r.inspectorId, name: r.name })),
    }
    const body: KpiOverview = { ...draft, insights: buildInsights(draft, thresholds) }
    res.json(body)
  })

  // ---- The general page -------------------------------------------------------
  // The whole plant over the last few calendar months, the current one to
  // date, with no filter: the same picture for everyone, whatever the
  // analysis page is narrowed to.

  /**
   * The trend window: the last months to today, whatever the period, so the
   * month lines stay put. It starts no earlier than the first month with
   * production: a plant new to the system does not open its trend on empty months.
   */
  async function trendWindow(tz: string): Promise<{ today: string; thisMonth: string; firstDataMonth: string | null; windowFrom: string; monthsBack: number }> {
    const today = factoryToday(tz)
    const thisMonth = today.slice(0, 7)
    const firstDataMonth = await loadFirstDataMonth(ctx.db, tz)
    const earliest = monthsBefore(thisMonth, GENERAL_MONTHS - 1)
    const windowMonth = firstDataMonth === null || firstDataMonth > thisMonth ? thisMonth : firstDataMonth > earliest ? firstDataMonth : earliest
    return { today, thisMonth, firstDataMonth, windowFrom: `${windowMonth}-01`, monthsBack: monthsBetween(windowMonth, thisMonth) + 1 }
  }

  /**
   * §15 — Comparisons: the processes month by month over the trend window and
   * over the period, and the machines of one process over the period. The
   * period's grain follows its length (compareGrain).
   */
  r.get('/comparisons', async (req, res) => {
    const tz = ctx.config.FACTORY_TIMEZONE
    const q = parse(CompareQuery, req.query)
    checkRange(q.from, q.to, 'Period')
    const { today, windowFrom } = await trendWindow(tz)
    const grain = resolveGrain(q.grain, q.from, q.to)
    const ofProcess: PeriodFilters = { tz, from: q.from, to: q.to, processes: [q.process] }
    const [window, period, machines, machinesWindow] = await Promise.all([
      loadCompareBlock(ctx.db, { tz, from: windowFrom, to: today }, 'month', 'process'),
      // The group cards read the period's totals only: a month a point keeps the query small whatever is drawn below.
      loadCompareBlock(ctx.db, { tz, from: q.from, to: q.to }, 'month', 'process'),
      loadCompareBlock(ctx.db, ofProcess, grain, 'machine'),
      loadCompareBlock(ctx.db, { tz, from: windowFrom, to: today, processes: [q.process] }, 'month', 'machine'),
    ])
    const defects = await loadMachineDefects(ctx.db, ofProcess, [...machines.series].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })).map((m) => ({ key: m.key, label: m.label })))
    const body: KpiComparisons = { generatedAt: new Date().toISOString(), process: q.process, window, period, machines, machinesWindow, defects }
    res.json(body)
  })

  /**
   * §15 — Comparisons, roll forming's raw material: the reject rate by coil
   * supplier, by thickness, and one thickness and material over the period.
   */
  r.get('/materials', async (req, res) => {
    const tz = ctx.config.FACTORY_TIMEZONE
    const q = parse(MaterialsQuery, req.query)
    checkRange(q.from, q.to, 'Period')
    if (q.workCenterCode.length > 200) throw badRequest('At most 200 machines.')
    const codes = q.workCenterCode.map((c) => c.toLowerCase())
    const grain = resolveGrain(q.grain, q.from, q.to)
    const body = await loadMaterials(
      ctx.db,
      { tz, from: q.from, to: q.to, processes: ['forming'], workCenterCodes: codes.length ? codes : undefined },
      grain,
      { thicknesses: q.thicknesses, material: q.material, suppliers: q.suppliers, grades: q.grades },
    )
    const out: KpiMaterials = { generatedAt: new Date().toISOString(), workCenterCodes: q.workCenterCode, ...body }
    res.json(out)
  })

  r.get('/general', async (req, res) => {
    const tz = ctx.config.FACTORY_TIMEZONE
    const q = req.query.from === undefined && req.query.to === undefined ? null : parse(GeneralQuery, req.query)
    if (q) checkRange(q.from, q.to, 'Period')
    const { thresholds } = await loadThresholds(ctx.db)
    const { today, thisMonth, firstDataMonth, windowFrom, monthsBack } = await trendWindow(tz)
    const to = q?.to ?? today
    const from = q?.from ?? windowFrom
    const period: PeriodFilters = { tz, from, to }
    const window: PeriodFilters = { tz, from: windowFrom, to: today }
    const allTimeFrom = firstDataMonth !== null && firstDataMonth <= thisMonth ? `${firstDataMonth}-01` : `${thisMonth}-01`
    const [totals, months, factoriesInPeriod, machinesInPeriod, factoryTrends, machineTrends, allTime] = await Promise.all([
      loadTotals(ctx.db, period),
      loadMonthly(ctx.db, window),
      loadFactoryMonths(ctx.db, period),
      loadMachineMonths(ctx.db, period),
      loadFactoryMonths(ctx.db, window),
      loadMachineMonths(ctx.db, window),
      loadScopeTotals(ctx.db, { tz, from: allTimeFrom, to: today }),
    ])
    // The figures of the period, with the months of the trend window beside
    // them: a factory or machine seen in either is listed, with the period's
    // figures where it has any and the window's months where it has any.
    const emptyMonths = months.map((m) => ({ month: m.month, piecesProduced: 0, productionDefectPieces: 0, defectRatePct: null }))
    const factoryMonths = new Map(factoryTrends.map((f) => [f.factory, f.months]))
    const factoryNamesSeen = Array.from(new Set([...factoriesInPeriod.map((f) => f.factory), ...factoryTrends.map((f) => f.factory)]))
    const factories = factoryNamesSeen
      .map((name) => {
        const inPeriod = factoriesInPeriod.find((f) => f.factory === name)
        return { factory: name, piecesProduced: inPeriod?.piecesProduced ?? 0, productionDefectPieces: inPeriod?.productionDefectPieces ?? 0, defectRatePct: inPeriod?.defectRatePct ?? null, months: factoryMonths.get(name) ?? emptyMonths }
      })
      .sort((a, b) => b.piecesProduced - a.piecesProduced || a.factory.localeCompare(b.factory))
    const machineMonths = new Map(machineTrends.map((m) => [m.workCenterCode.toLowerCase(), m]))
    const machineCodesSeen = Array.from(new Set([...machinesInPeriod.map((m) => m.workCenterCode.toLowerCase()), ...machineTrends.map((m) => m.workCenterCode.toLowerCase())]))
    const machines = machineCodesSeen
      .map((code) => {
        const inPeriod = machinesInPeriod.find((m) => m.workCenterCode.toLowerCase() === code)
        const inWindow = machineMonths.get(code)
        const base = inPeriod ?? inWindow!
        return { ...base, piecesProduced: inPeriod?.piecesProduced ?? 0, productionDefectPieces: inPeriod?.productionDefectPieces ?? 0, defectRatePct: inPeriod?.defectRatePct ?? null, months: inWindow?.months ?? emptyMonths }
      })
      .sort((a, b) => (b.defectRatePct ?? -1) - (a.defectRatePct ?? -1) || b.piecesProduced - a.piecesProduced || a.label.localeCompare(b.label))
    const body: KpiGeneral = {
      from,
      to,
      window: { from: windowFrom, to: today },
      monthsBack,
      generatedAt: new Date().toISOString(),
      thresholds,
      totals: {
        piecesProduced: totals.piecesProduced,
        productionDefectPieces: totals.productionDefectPieces,
        releasedPieces: Math.max(0, totals.piecesProduced - totals.productionDefectPieces),
        defectRatePct: totals.defectRatePct,
        producedSessions: totals.producedSessions,
        samples: totals.samples,
        pieces: totals.pieces,
        defectPieces: totals.defectPieces,
        inspectedDefectPct: totals.inspectedDefectPct,
        machines: totals.machinesInspected,
        factories: factories.length,
      },
      months,
      factories,
      machines,
      allTime,
    }
    res.json(body)
  })

  /** The drill-down of the general page: a factory, a process or a few machines
   *  over a period, month by month, with first part released. */
  r.get('/breakdown', async (req, res) => {
    const q = parse(BreakdownQuery, req.query)
    checkRange(q.from, q.to, 'Period')
    const { thresholds } = await loadThresholds(ctx.db)
    const f: PeriodFilters = { tz: ctx.config.FACTORY_TIMEZONE, from: q.from, to: q.to, factories: factoryNames(q.factory), processes: processNames(q.process), workCenterCodes: machineCodes(q.workCenterCode), itemCode: q.itemCode, allMachines: q.allMachines }
    const [breakdown, firstPart] = await Promise.all([loadBreakdown(ctx.db, f), loadFirstPart(ctx.db, f)])
    const body: KpiBreakdown = {
      filters: { from: q.from, to: q.to, factories: f.factories, processes: f.processes, workCenterCodes: f.workCenterCodes, itemCode: q.itemCode, allMachines: q.allMachines },
      generatedAt: new Date().toISOString(),
      thresholds,
      ...breakdown,
      firstPart,
    }
    res.json(body)
  })

  // ---- What is behind a number ----------------------------------------------
  // A dashboard number opens on the sessions that make it, largest first.

  r.get('/drill', async (req, res) => {
    const q = parse(DrillQuery, req.query)
    checkRange(q.from, q.to, 'Period')
    // Inspector and shift narrow samples; production belongs to a whole session.
    if (q.basis === 'produced' && (q.inspectorId || q.shift)) throw badRequest('Production is read by session: narrow by inspector or shift on the sampled basis.')
    const f: PeriodFilters = {
      tz: ctx.config.FACTORY_TIMEZONE,
      from: q.from,
      to: q.to,
      factories: factoryNames(q.factory),
      processes: processNames(q.process),
      workCenterCodes: machineCodes(q.workCenterCode),
      itemCode: q.itemCode,
      inspectorId: q.inspectorId,
      shift: q.shift,
      allMachines: q.allMachines,
    }
    const body: KpiDrillResponse = await loadDrill(ctx.db, f, { basis: q.basis, orderId: q.orderId, month: q.month, defect: q.defect, disposition: q.disposition }, KPI_DRILL_LIMIT)
    res.json(body)
  })

  r.get('/first-part/drill', async (req, res) => {
    const q = parse(FirstPartDrillQuery, req.query)
    checkRange(q.from, q.to, 'Period')
    if (q.qtyTo !== undefined && q.qtyTo < q.qtyFrom) throw badRequest('The band ends before it starts.')
    const f: PeriodFilters = { tz: ctx.config.FACTORY_TIMEZONE, from: q.from, to: q.to, factories: factoryNames(q.factory), processes: processNames(q.process), workCenterCodes: machineCodes(q.workCenterCode), itemCode: q.itemCode, allMachines: q.allMachines }
    const body: KpiDrillResponse = await loadFirstPartDrill(ctx.db, f, q.qtyFrom, q.qtyTo ?? null, KPI_DRILL_LIMIT)
    res.json(body)
  })

  // ---- Hidden insights ------------------------------------------------------
  // Per person, by the insight's key (rule and subject). Hiding an insight
  // hides it on every device until the same person shows it again; the row
  // is kept and stamped either way.

  const hiddenKeySchema = z.object({ key: z.string().trim().min(1).max(INSIGHT_KEY_MAX) })

  async function hiddenInsights(db: Queryable, userId: string): Promise<HiddenInsightsResponse> {
    const { rows } = await db.query<{ key: string }>(
      `SELECT insight_key AS key FROM insight_dismissals WHERE user_id = $1 AND restored_at IS NULL ORDER BY hidden_at DESC, insight_key`,
      [userId],
    )
    return { keys: rows.map((r) => r.key) }
  }

  r.get('/insights/hidden', async (req, res) => {
    res.json(await hiddenInsights(ctx.db, requireUser(req).id))
  })

  r.post('/insights/hide', async (req, res) => {
    const user = requireUser(req)
    const body = parse(hiddenKeySchema, req.body) as HiddenInsightRequest
    await ctx.db.query(
      `INSERT INTO insight_dismissals (user_id, insight_key) VALUES ($1, $2)
         ON CONFLICT (user_id, insight_key) DO UPDATE SET hidden_at = now(), restored_at = NULL`,
      [user.id, body.key],
    )
    res.json(await hiddenInsights(ctx.db, user.id))
  })

  r.post('/insights/restore', async (req, res) => {
    const user = requireUser(req)
    const body = parse(hiddenKeySchema, req.body) as HiddenInsightRequest
    await ctx.db.query(`UPDATE insight_dismissals SET restored_at = now() WHERE user_id = $1 AND insight_key = $2 AND restored_at IS NULL`, [user.id, body.key])
    res.json(await hiddenInsights(ctx.db, user.id))
  })

  return r
}

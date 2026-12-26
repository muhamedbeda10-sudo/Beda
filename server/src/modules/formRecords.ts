// ============================================================================
// Forms: what fills the factory's controlled forms. The samples of a set of
// sessions, each with its readings, defects and coils; and the lines of the
// Forms page: one per item, machine, CUS number and factory day, from the
// inspection record and the production record together. Read only.
// ============================================================================

import {
  FORM_RECORDS_MAX,
  type FormRecord,
  type FormRecordsResponse,
  type InspectionSheetDefect,
  type InspectionSheetDimension,
  type InspectionSheetPt,
  type InspectionSheetSample,
} from '@qc/shared/inspectionSheets'
import type { Queryable } from '../db/pool'

/** The first and the last factory day read, YYYY-MM-DD. */
export interface DayWindow {
  from: string
  to: string
  tz: string
}

export interface SheetSample extends InspectionSheetSample {
  sessionId: string
  /** The factory day the sample was recorded on; only when a window is given. */
  day: string | null
}

const groupBySample = <T extends { sampleId: string }>(rows: T[]) => {
  const by = new Map<string, Omit<T, 'sampleId'>[]>()
  for (const { sampleId, ...rest } of rows) {
    const list = by.get(sampleId)
    if (list) list.push(rest)
    else by.set(sampleId, [rest])
  }
  return by
}

/** The product a lot is of, from the consumables' list; one taken off the list still names its old tests. */
const productOf = (kind: 'Cleaner' | 'Penetrant' | 'Developer', lot: string) =>
  `COALESCE((SELECT btrim(c.product_name) FROM pt_consumables c WHERE c.kind = '${kind}' AND lower(btrim(c.lot_batch)) = lower(btrim(${lot})) ORDER BY c.deleted_at DESC NULLS FIRST, c.updated_at DESC LIMIT 1), '')`

/** The samples of these sessions, oldest first: all of them, or those recorded on the window's days. */
export async function loadSheetSamples(db: Queryable, sessionIds: string[], window?: DayWindow): Promise<SheetSample[]> {
  if (sessionIds.length === 0) return []
  const samples = await db.query<{ id: string; sessionId: string; day: string | null; index: number; recordedAt: Date; inspectorName: string; sampleQty: number; drawing: string }>(
    `SELECT x.id, x.session_id AS "sessionId", ${window ? 'ai.factory_day(x.created_at, $2)::text' : 'NULL'} AS day, x.index, x.created_at AS "recordedAt",
            x.inspector_name AS "inspectorName", x.sample_qty::float8 AS "sampleQty", COALESCE(x.drawing, '') AS drawing
       FROM inspection_samples x
      WHERE x.session_id = ANY($1::uuid[]) AND x.deleted_at IS NULL
        ${window ? 'AND x.created_at >= ai.factory_day_start($3::date, $2) AND x.created_at < ai.factory_day_start($4::date + 1, $2)' : ''}
      ORDER BY x.created_at, x.index`,
    window ? [sessionIds, window.tz, window.from, window.to] : [sessionIds],
  )
  const ids = samples.rows.map((x) => x.id)
  const [dimensions, defects, coils, tests] = await Promise.all([
    db.query<InspectionSheetDimension & { sampleId: string }>(
      `SELECT r.sample_id AS "sampleId", r.name, r.nominal::float8 AS nominal, r.tol_plus::float8 AS "tolPlus", r.tol_minus::float8 AS "tolMinus",
              COALESCE(r.unit, '') AS unit, r.actual::float8 AS actual, r.status::text AS status
         FROM dimension_results r WHERE r.sample_id = ANY($1::uuid[]) AND r.deleted_at IS NULL
        ORDER BY r.sequence, r.name`,
      [ids],
    ),
    db.query<InspectionSheetDefect & { sampleId: string }>(
      `SELECT d.sample_id AS "sampleId", d.defect_name AS "defectName", d.qty::float8 AS qty, d.disposition::text AS disposition, COALESCE(d.notes, '') AS notes
         FROM defect_results d WHERE d.sample_id = ANY($1::uuid[]) AND d.deleted_at IS NULL
        ORDER BY d.defect_name`,
      [ids],
    ),
    db.query<{ sampleId: string; coilNumber: string; thickness: number | null }>(
      `SELECT c.sample_id AS "sampleId", c.coil_number AS "coilNumber", c.thickness::float8 AS thickness
         FROM sample_coils c WHERE c.sample_id = ANY($1::uuid[]) AND c.deleted_at IS NULL
        ORDER BY c.coil_number`,
      [ids],
    ),
    db.query<InspectionSheetPt & { sampleId: string }>(
      `SELECT p.sample_id AS "sampleId", btrim(p.cleaner_lot) AS "cleanerLot", btrim(p.penetrant_lot) AS "penetrantLot", btrim(p.developer_lot) AS "developerLot",
              ${productOf('Cleaner', 'p.cleaner_lot')} AS "cleanerName", ${productOf('Penetrant', 'p.penetrant_lot')} AS "penetrantName", ${productOf('Developer', 'p.developer_lot')} AS "developerName",
              COALESCE(btrim(p.connector_coil_number), '') AS "connectorCoil", COALESCE(p.sample_size, '') AS "sampleSize", COALESCE(p.indication_type, '') AS "indicationType",
              COALESCE(p.indication_size, '') AS "indicationSize", COALESCE(p.final_result, '') AS "finalResult", COALESCE(p.notes, '') AS notes,
              COALESCE((SELECT json_agg(json_build_object('lengthMm', l.length_mm::float8, 'accepted', l.verdict = 'Accept') ORDER BY l.seq)
                          FROM pt_tested_lengths l WHERE l.pt_record_id = p.id AND l.deleted_at IS NULL), '[]') AS lengths
         FROM pt_records p WHERE p.sample_id = ANY($1::uuid[]) AND p.deleted_at IS NULL`,
      [ids],
    ),
  ])
  const dimsBy = groupBySample(dimensions.rows)
  const defectsBy = groupBySample(defects.rows)
  const coilsBy = groupBySample(coils.rows)
  const testsBy = groupBySample(tests.rows)
  return samples.rows.map(({ id, recordedAt, ...x }) => ({
    ...x,
    recordedAt: new Date(recordedAt).toISOString(),
    coils: coilsBy.get(id) ?? [],
    dimensions: dimsBy.get(id) ?? [],
    defects: defectsBy.get(id) ?? [],
    ...(testsBy.has(id) ? { pt: testsBy.get(id)![0] } : {}),
  }))
}

/** A sample as the API gives it: whose it is stays here. */
export const publicSample = ({ sessionId: _s, day: _d, ...x }: SheetSample): InspectionSheetSample => x

export interface FormRecordFilters {
  factory?: string
  workCenterCode?: string
  /** Part of the CUS number. */
  orderNumber?: string
}

interface Line {
  day: string
  machineKey: string
  workCenterCode: string
  machine: string
  factory: string
  process: string
  orderNumber: string
  item: string
  itemCode: string
  customer: string
  drawing: string
  colour: string
}

interface Building extends Line {
  key: string
  thicknessMm: number | null
  sessionIds: string[]
  inspectorName: string
  week: string
  orderWeek: string
  produced: number | null
}

/** One machine per number, however its code is written; the oldest name wins, as elsewhere. */
const MACHINES = `mk AS (
  SELECT DISTINCT ON (ai.machine_key(code)) ai.machine_key(code) AS key, COALESCE(NULLIF(btrim(display_name), ''), name) AS name,
         COALESCE(btrim(factory), '') AS factory, COALESCE(process::text, '') AS process
    FROM machines WHERE deleted_at IS NULL ORDER BY ai.machine_key(code), created_at)`

/** An item is its code together with its name. Items without a CUS number or a name are never taken for one another: they keep a key of their own. */
const keyOf = (l: Pick<Line, 'day' | 'machineKey' | 'orderNumber' | 'item' | 'itemCode'>, own: string) =>
  [l.day, l.machineKey, ...(l.orderNumber && l.item ? [l.orderNumber.toLowerCase(), l.item.toLowerCase(), l.itemCode.trim().toLowerCase()] : ['', own])].join('|')

/** Two order lines of one item may name two drawings: both are kept. */
const joined = (a: string, b: string) => Array.from(new Set([...a.split(', '), b.trim()].filter(Boolean))).join(', ')

/**
 * What was made or inspected on these factory days, newest day first. A line
 * is one item on one machine and day under one CUS number:
 *   • its samples are those of every session of it, recorded that day;
 *   • its quantity is the production record's for that day. A staged item
 *     counts each stage's pieces and takes the largest, so that a piece that
 *     passed two stages is one piece. When the record has no row for the day,
 *     it is the quantity the sessions were closed with, and only when that
 *     quantity is of this day alone; otherwise it stays unknown.
 * An item made that day with no sample is a line too, with none.
 */
export async function readFormRecords(db: Queryable, window: DayWindow, f: FormRecordFilters): Promise<FormRecordsResponse> {
  const params: unknown[] = [window.from, window.to, window.tz]
  const p = (v: unknown) => `$${params.push(v)}`
  // The same words narrow both records: `machine` is the row's machine code, `cus` its CUS number.
  const narrow: ((machine: string, cus: string) => string)[] = []
  if (f.factory) { const at = p(f.factory); narrow.push(() => `lower(COALESCE(mk.factory, '')) = lower(btrim(${at}))`) }
  if (f.workCenterCode) { const at = p(f.workCenterCode); narrow.push((machine) => `ai.machine_key(${machine}) = ai.machine_key(${at})`) }
  if (f.orderNumber) { const at = p(f.orderNumber); narrow.push((_, cus) => `position(lower(${at}) IN lower(${cus})) > 0`) }
  const where = (machine: string, cus: string) => narrow.map((n) => ` AND ${n(machine, cus)}`).join('')

  const inspected = await db.query<Line & { sessionId: string; thicknessMm: number | null; inspectorName: string; week: string }>(
    `WITH ${MACHINES}, days AS (
       SELECT DISTINCT x.session_id, ai.factory_day(x.created_at, $3) AS day
         FROM inspection_samples x
        WHERE x.deleted_at IS NULL AND x.created_at >= ai.factory_day_start($1::date, $3) AND x.created_at < ai.factory_day_start($2::date + 1, $3))
     SELECT d.day::text AS day, s.id AS "sessionId", ai.machine_key(s.work_center_code) AS "machineKey", btrim(s.work_center_code) AS "workCenterCode",
            COALESCE(mk.name, s.work_center_code) AS machine, COALESCE(mk.factory, '') AS factory, COALESCE(mk.process, '') AS process,
            COALESCE(btrim(o.order_number), '') AS "orderNumber", COALESCE(btrim(o.item), '') AS item, COALESCE(o.item_code, '') AS "itemCode",
            COALESCE(o.customer, '') AS customer, COALESCE(o.drawing, '') AS drawing, COALESCE(o.colour, '') AS colour,
            NULLIF(o.thickness_mm, 0)::float8 AS "thicknessMm", s.inspector_name AS "inspectorName", COALESCE(btrim(o.planning_week), '') AS week
       FROM days d
       JOIN inspection_sessions s ON s.id = d.session_id AND s.deleted_at IS NULL
       LEFT JOIN production_orders o ON o.id = s.order_id
       LEFT JOIN mk ON mk.key = ai.machine_key(s.work_center_code)
      WHERE true${where('s.work_center_code', "COALESCE(o.order_number, '')")}
      ORDER BY s.started_at, s.seq`,
    params,
  )
  // The order sheet names the line, as it does for the inspections, so the two records meet on the same words.
  const made = await db.query<Line & { lineKey: string; thicknessMm: number | null; week: string; orderWeek: string; qty: number | null }>(
    `WITH ${MACHINES}, stages AS (
       SELECT r.work_day, ai.machine_key(r.work_center_code) AS key, min(btrim(r.work_center_code)) AS code, lower(r.line_key) AS line_key,
              COALESCE(r.stage_no + r.stage_fraction, 0) AS stage, sum(r.produced_qty) AS produced, sum(r.stage_qty) AS stage_qty,
              min(btrim(r.order_number)) AS order_number, min(btrim(r.item)) AS item, min(btrim(r.colour)) AS colour, max(btrim(r.week)) AS week, max(r.thickness_mm) AS thickness_mm
         FROM production_task_records r
        WHERE r.deleted_at IS NULL AND r.work_day BETWEEN $1::date AND $2::date AND btrim(r.work_center_code) <> '' AND $3::text IS NOT NULL
        GROUP BY 1, 2, 4, 5)
     SELECT t.work_day::text AS day, t.key AS "machineKey", min(t.code) AS "workCenterCode", COALESCE(min(mk.name), min(t.code)) AS machine,
            COALESCE(min(mk.factory), '') AS factory, COALESCE(min(mk.process), '') AS process, t.line_key AS "lineKey",
            COALESCE(NULLIF(min(btrim(o.order_number)), ''), min(t.order_number)) AS "orderNumber", COALESCE(NULLIF(min(btrim(o.item)), ''), min(t.item)) AS item,
            COALESCE(min(o.item_code), '') AS "itemCode", COALESCE(min(o.customer), '') AS customer, COALESCE(min(o.drawing), '') AS drawing,
            COALESCE(NULLIF(min(btrim(o.colour)), ''), min(t.colour)) AS colour, COALESCE(NULLIF(min(o.thickness_mm), 0), NULLIF(max(t.thickness_mm), 0))::float8 AS "thicknessMm",
            max(t.week) AS week, COALESCE(min(btrim(o.planning_week)), '') AS "orderWeek",
            GREATEST(sum(t.produced), max(t.stage_qty))::float8 AS qty
       FROM stages t
       LEFT JOIN production_orders o ON lower(o.line_key) = t.line_key
       LEFT JOIN mk ON mk.key = t.key
      WHERE true${where('t.code', "COALESCE(NULLIF(btrim(o.order_number), ''), t.order_number)")}
      GROUP BY t.work_day, t.key, t.line_key
     HAVING GREATEST(sum(t.produced), max(t.stage_qty)) > 0
      ORDER BY t.line_key`,
    params,
  )

  const records = new Map<string, Building>()
  for (const { sessionId, week, thicknessMm, inspectorName, ...l } of inspected.rows) {
    const key = keyOf(l, sessionId)
    const had = records.get(key)
    if (had) {
      had.sessionIds.push(sessionId)
      had.drawing = joined(had.drawing, l.drawing)
    }
    else records.set(key, { ...l, key, thicknessMm, inspectorName, sessionIds: [sessionId], week: '', orderWeek: week, produced: null })
  }
  for (const { lineKey, week, orderWeek, qty, thicknessMm, ...l } of made.rows) {
    const key = keyOf(l, lineKey)
    const had = records.get(key)
    if (!had) records.set(key, { ...l, key, thicknessMm, inspectorName: '', sessionIds: [], week, orderWeek, produced: qty })
    else {
      had.produced = (had.produced ?? 0) + (qty ?? 0)
      had.week ||= week
    }
  }
  const sorted = Array.from(records.values()).sort((a, b) =>
    b.day.localeCompare(a.day) || a.factory.localeCompare(b.factory) || a.machineKey.localeCompare(b.machineKey, 'en', { numeric: true }) || a.orderNumber.localeCompare(b.orderNumber) || a.item.localeCompare(b.item))
  const kept = sorted.slice(0, FORM_RECORDS_MAX)

  const ids = Array.from(new Set(kept.flatMap((r) => r.sessionIds)))
  const [samples, closing, against] = await Promise.all([
    loadSheetSamples(db, ids, window),
    db.query<{ id: string; qty: number | null; staged: boolean; rejectedBefore: number; days: number }>(
      `SELECT s.id, COALESCE(s.final_qty, s.produced_qty)::float8 AS qty, COALESCE(s.universal_kind = 'staged', false) AS staged,
              COALESCE(s.start_qty, 0)::float8 AS "rejectedBefore",
              (SELECT count(DISTINCT ai.factory_day(x.created_at, $2)) FROM inspection_samples x WHERE x.session_id = s.id AND x.deleted_at IS NULL)::int AS days
         FROM inspection_sessions s WHERE s.id = ANY($1::uuid[])`,
      [ids, window.tz],
    ),
    // What stands against the item on any day of its sessions: a sheet of one day does not call OK what another day holds.
    db.query<{ sessionId: string; day: string; what: string }>(
      `SELECT DISTINCT x.session_id AS "sessionId", ai.factory_day(x.created_at, $2)::text AS day, w.what
         FROM inspection_samples x
         CROSS JOIN LATERAL (
           SELECT d.disposition::text AS what FROM defect_results d WHERE d.sample_id = x.id AND d.deleted_at IS NULL
           UNION ALL
           SELECT 'Fail' FROM dimension_results r WHERE r.sample_id = x.id AND r.deleted_at IS NULL AND r.status::text = 'Fail') w
        WHERE x.session_id = ANY($1::uuid[]) AND x.deleted_at IS NULL
        ORDER BY 1, 2, 3`,
      [ids, window.tz],
    ),
  ])
  const samplesBy = new Map<string, InspectionSheetSample[]>()
  for (const x of samples) {
    const at = `${x.sessionId}|${x.day}`
    const list = samplesBy.get(at)
    if (list) list.push(publicSample(x))
    else samplesBy.set(at, [publicSample(x)])
  }
  const closedWith = new Map(closing.rows.map((c) => [c.id, c]))
  const closingQty = (sessionIds: string[]): number | null => {
    const all = sessionIds.map((id) => closedWith.get(id))
    if (all.length === 0 || all.some((c) => !c || c.qty === null || c.days !== 1)) return null
    // Two sessions of a staged item may have closed two stages of the same pieces.
    if (all.length > 1 && all.some((c) => c!.staged)) return null
    return all.reduce((n, c) => n + c!.qty!, 0)
  }
  return {
    records: kept.map(({ machineKey: _m, week, orderWeek, produced, ...r }): FormRecord => {
      const closed = produced === null ? closingQty(r.sessionIds) : null
      return {
        ...r,
        pivot: week || orderWeek,
        rejectedBefore: r.sessionIds.reduce((n, id) => n + (closedWith.get(id)?.rejectedBefore ?? 0), 0),
        otherDays: against.rows.filter((a) => a.day !== r.day && r.sessionIds.includes(a.sessionId)).map(({ day, what }) => ({ day, what })),
        quantity: produced ?? closed,
        quantityFrom: produced !== null ? 'production' : closed !== null ? 'closing' : null,
        samples: r.sessionIds.flatMap((id) => samplesBy.get(`${id}|${r.day}`) ?? []).sort((a, b) => a.recordedAt.localeCompare(b.recordedAt)),
      }
    }),
    timeZone: window.tz,
    truncated: sorted.length > kept.length,
  }
}

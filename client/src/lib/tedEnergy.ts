// ============================================================================
// The factory's energy meters, read from TedEn CP through a read-only proxy on
// n8n. TedEn's own API is plain http, which a page served over https may not
// call; the proxy (https) signs in to TedEn itself — its credentials never
// reach the browser — and answers a whitelist of read-only "kinds", each on
// its own: one kind failing leaves the others standing.
//
//   GET <TED_ENERGY_URL>?kinds=a,b,c&projectId=1&lineId=..&sensorId=..
//   → { ok, fetchedAt, results: { <kind>: { ok: true, data } | { ok: false, error } } }
//
// A simple GET with no custom headers, so the browser sends no preflight; the
// proxy answers with Access-Control-Allow-Origin: *. The server's CSP lists
// the proxy's origin in connect-src (server/src/app.ts).
//
// TedEn sends many figures as strings ("137364.82") and one key with a typo
// (catWeekly's "catrgory"): every kind is parsed here into numbers and one
// spelling, so nothing past this file sees TedEn's raw shapes. A figure that
// is not a number fails its kind rather than being read as zero.
// ============================================================================

/** The proxy: the one external address the Energy pages read. */
export const TED_ENERGY_URL = 'https://n8n.bedaaps.tech/webhook/ted-energy-61e692bb0f5bdfa48bbd9778'

/** TedEn's project for LinkMisr ("Main Project LinkMisr"). */
export const TED_PROJECT_ID = 1
/** The proxy answers at most this many kinds in one request… */
export const MAX_KINDS_PER_REQUEST = 25
/** …and allSensorsWeekly for at most this many meters. */
export const MAX_SENSOR_IDS = 40
/** How long a request may take before it counts as the proxy not answering (all kinds together take about 3.5 s). */
export const REQUEST_TIMEOUT_MS = 25_000

export const TED_KINDS = [
  'project', 'projectDetails', 'types', 'cards', 'costCard', 'percent', 'totalCost', 'monthlyConsumption', 'comparePower', 'compareCost',
  'last30', 'last30Power', 'yearlyConsumption', 'linesWeek', 'linesMonth', 'lineCost', 'lineDaily', 'lineWeekly', 'catDaily', 'catWeekly',
  'sensorStatus', 'sensorToday', 'sensorWeekly', 'allSensorsWeekly',
] as const
export type TedKind = (typeof TED_KINDS)[number]

/** The parameters some kinds take: lineCost(lineId), lineDaily(lineId, type), catDaily(categoryId, lineId, type), sensorToday(sensorId)… */
export interface TedParams {
  lineId?: number
  sensorId?: number
  categoryId?: number
  /** TedEn's reading type; the factory's meters are all "Power" (kWh). */
  type?: 'Power'
  /** allSensorsWeekly's meters, at most MAX_SENSOR_IDS. */
  sensorIds?: readonly number[]
}

// ---- What each kind holds, parsed ------------------------------------------------------------------

/** A calendar month, 1–12. */
export interface YearMonth {
  year: number
  month: number
}
export interface MonthValue extends YearMonth {
  value: number
}
/** A day of TedEn's: YYYY-MM-DD, its days running midnight to midnight UTC. */
export interface DayValue {
  day: string
  value: number
}
/** A 15-minute reading: the slot's start (ISO, UTC) and its kWh. */
export interface SlotValue {
  at: string
  value: number
}
export interface TedProject {
  projectId: number
  name: string
  lines: { lineId: number; name: string; sensors: { sensorId: number; name: string; categoryId: number; active: boolean }[] }[]
}
export interface TedProjectDetails {
  projectId: number
  name: string
  lines: { lineId: number; name: string; categories: { categoryId: number; name: string; sensors: { sensorId: number; name: string }[] }[] }[]
}
export interface LineDayValue extends DayValue {
  lineId: number
  line: string
}
export interface LineMonthValue extends MonthValue {
  line: string
}
export interface LineMonthCost extends MonthValue {
  lineId: number
  line: string
}
export interface SensorReading extends SlotValue {
  sensorId: number
  name: string
  outlier: boolean
}

/** Every kind's parsed data. */
export interface TedData {
  project: TedProject[]
  projectDetails: TedProjectDetails[]
  types: { typeId: number; type: string; unit: string }[]
  /** This month's consumption, kWh (the power figure; water and gas are not metered at the factory). */
  cards: (YearMonth & { kWh: number })[]
  /** This month's running cost (TedEn states no currency). */
  costCard: (YearMonth & { cost: number })[]
  percent: { power: number; water: number; gas: number }[]
  /** Cost by month: this month and the last. */
  totalCost: MonthValue[]
  /** Consumption by month, kWh: this month and the last (TedEn sends the month without its year). */
  monthlyConsumption: MonthValue[]
  /** Consumption by month, kWh, this year and last. */
  comparePower: MonthValue[]
  /** Cost by month, this year and last. */
  compareCost: MonthValue[]
  /** The last 30 days' consumption, kWh, oldest first; the newest day still running. */
  last30: DayValue[]
  /** TedEn's "power" for the same days: another measure than kWh, about 3× it. Shown nowhere. */
  last30Power: DayValue[]
  /** Consumption by month, kWh, the last twelve or so. */
  yearlyConsumption: MonthValue[]
  /** Each line's consumption a day, kWh, the last seven days (TedEn calls it daily_power). */
  linesWeek: LineDayValue[]
  /** Each line's monthly sum as TedEn reports it: it does not match the project's monthly kWh. */
  linesMonth: LineMonthValue[]
  /** One line's cost by month. */
  lineCost: LineMonthCost[]
  /** One line's readings today, every 15 minutes. */
  lineDaily: SlotValue[]
  /** One line's consumption a day, the last seven days. */
  lineWeekly: DayValue[]
  /** One category's readings today on one line, every 15 minutes. */
  catDaily: (SlotValue & { category: string })[]
  /** One category's consumption a day, the last seven days, on one line. */
  catWeekly: (DayValue & { category: string })[]
  /** Every meter's readings today, every 15 minutes, with TedEn's outlier flag. */
  sensorStatus: SensorReading[]
  /** One meter's readings today, every 15 minutes. */
  sensorToday: SlotValue[]
  /** One meter's consumption a day, the last seven days. */
  sensorWeekly: DayValue[]
  /** Each meter's last seven days by its id; null for a meter TedEn had nothing for. */
  allSensorsWeekly: Record<number, DayValue[] | null>
}

export type KindResult<T> = { ok: true; data: T } | { ok: false; error: string }
export type TedResults<K extends TedKind = TedKind> = { [P in K]?: KindResult<TedData[P]> }

export interface TedResponse<K extends TedKind = TedKind> {
  /** When the proxy read TedEn (ISO, UTC). */
  fetchedAt: string
  results: TedResults<K>
}

/** The proxy could not be reached, or did not answer as it does: the whole page says so, with a retry. */
export class TedUnreachableError extends Error {
  override name = 'TedUnreachableError'
}

/** A kind's data did not have the shape it has always had: that kind alone reads as failed. */
class ShapeError extends Error {}

// ---- Parsing --------------------------------------------------------------------------------------

/** A number TedEn sent as a number or as a string ("137364.82"); null for anything else (null, "", "abc"). */
export function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim())
    return Number.isFinite(n) ? n : null
  }
  return null
}

/** A figure a kind must have: one TedEn did not send as a number fails the kind — it is never read as 0. */
function must(v: unknown, what: string): number {
  const n = num(v)
  if (n === null) throw new ShapeError(`${what} is not a number`)
  return n
}

type Row = Record<string, unknown>
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v)

function rows(data: unknown): Row[] {
  if (!Array.isArray(data)) throw new ShapeError('expected a list')
  return data.filter(isRow)
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

/** A moment TedEn sent ("2026-11-30T00:15:00.000Z") as ISO; a kind with one it cannot read fails. */
function moment(v: unknown, what: string): string {
  const t = typeof v === 'string' ? Date.parse(v) : NaN
  if (Number.isNaN(t)) throw new ShapeError(`${what} is not a date`)
  return new Date(t).toISOString()
}

/** TedEn's day ("2026-11-24T00:00:00.000Z", midnight UTC) as YYYY-MM-DD. */
const dayOf = (v: unknown, what: string) => moment(v, what).slice(0, 10)

/** last30's "11/04" has no year: it is the latest such day not after the moment the proxy read TedEn. */
export function dayFromMonthDay(md: string, fetchedAt: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(md.trim())
  if (!m) throw new ShapeError(`"${md}" is not a month/day`)
  const pad = (n: string) => n.padStart(2, '0')
  const today = fetchedAt.slice(0, 10)
  const y = Number(today.slice(0, 4))
  const inYear = (year: number) => `${year}-${pad(m[1])}-${pad(m[2])}`
  return inYear(y) <= today ? inYear(y) : inYear(y - 1)
}

/** A month TedEn sent without its year: this year's, or last year's for a month still to come. */
export function yearOfMonth(month: number, fetchedAt: string): number {
  const at = new Date(fetchedAt)
  return month > at.getUTCMonth() + 1 ? at.getUTCFullYear() - 1 : at.getUTCFullYear()
}

/** A year and month TedEn sent as numbers or strings ("2026", "11"). */
function yearMonth(year: unknown, month: unknown): YearMonth {
  const y = must(year, 'year')
  const mo = must(month, 'month')
  if (!Number.isInteger(mo) || mo < 1 || mo > 12) throw new ShapeError('month out of range')
  return { year: y, month: mo }
}

// ISO days and moments sort as plain strings: no locale-aware comparison is needed (or wanted, at 1,700 readings a minute).
const byMonth = <T extends YearMonth>(list: T[]) => list.sort((a, b) => a.year - b.year || a.month - b.month)
const byDay = <T extends { day: string }>(list: T[]) => list.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
const byAt = <T extends { at: string }>(list: T[]) => list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))

const months = (data: unknown, valueKey: string, monthKey = 'month') =>
  byMonth(rows(data).map((r) => ({ ...yearMonth(r.year, r[monthKey]), value: must(r[valueKey], valueKey) })))
const days = (data: unknown, dayKey: string, valueKey: string) => byDay(rows(data).map((r) => ({ day: dayOf(r[dayKey], dayKey), value: must(r[valueKey], valueKey) })))
const slots = (data: unknown, atKey: string, valueKey: string) => byAt(rows(data).map((r) => ({ at: moment(r[atKey], atKey), value: must(r[valueKey], valueKey) })))
const last30Of = (valueKey: string) => (data: unknown, fetchedAt: string) =>
  byDay(rows(data).map((r) => ({ day: dayFromMonthDay(text(r.day_num), fetchedAt), value: must(r[valueKey], valueKey) })))

const PARSERS: { [K in TedKind]: (data: unknown, fetchedAt: string) => TedData[K] } = {
  project: (data) =>
    rows(data).map((p) => ({
      projectId: must(p.project_id, 'project_id'),
      name: text(p.project_name),
      lines: rows(p.production_lines ?? []).map((l) => ({
        lineId: must(l.line_id, 'line_id'),
        name: text(l.line_name),
        sensors: rows(l.sensors ?? []).map((s) => ({ sensorId: must(s.sensor_id, 'sensor_id'), name: text(s.description), categoryId: must(s.category_id, 'category_id'), active: s.sensor_is_active !== false })),
      })),
    })),
  projectDetails: (data) =>
    rows(data).map((p) => ({
      projectId: must(p.project_id, 'project_id'),
      name: text(p.project_name),
      lines: rows(p.production_lines ?? []).map((l) => ({
        lineId: must(l.line_id, 'line_id'),
        name: text(l.line_name),
        categories: rows(l.sensor_categories ?? []).map((c) => ({
          categoryId: must(c.category_id, 'category_id'),
          name: text(c.category_name),
          sensors: rows(c.sensors ?? []).map((s) => ({ sensorId: must(s.sensor_id, 'sensor_id'), name: text(s.sensor_name) })),
        })),
      })),
    })),
  types: (data) => rows(data).map((t) => ({ typeId: must(t.type_id, 'type_id'), type: text(t.type), unit: text(t.unit) })),
  cards: (data) => rows(data).map((r) => ({ ...yearMonth(r.year, r.month), kWh: must(r.power, 'power') })),
  costCard: (data) => rows(data).map((r) => ({ ...yearMonth(r.year, r.month), cost: must(r.total_running_cost, 'total_running_cost') })),
  percent: (data) => rows(data).map((r) => ({ power: num(r.power_percent) ?? 0, water: num(r.water_percent) ?? 0, gas: num(r.gas_percent) ?? 0 })),
  totalCost: (data) => months(data, 'total_cost'),
  monthlyConsumption: (data, fetchedAt) =>
    byMonth(
      rows(data).map((r) => {
        const month = must(r.month_num, 'month_num')
        return { ...yearMonth(r.year ?? yearOfMonth(month, fetchedAt), month), value: must(r.monthly_consumption, 'monthly_consumption') }
      }),
    ),
  comparePower: (data) => months(data, 'consumption'),
  compareCost: (data) => months(data, 'overall_cost'),
  last30: last30Of('total_consumption'),
  last30Power: last30Of('total_power'),
  yearlyConsumption: (data) => months(data, 'total_consumption', 'month_num'),
  linesWeek: (data) => byDay(rows(data).map((r) => ({ lineId: must(r.line_id, 'line_id'), line: text(r.line_name), day: dayOf(r.date, 'date'), value: must(r.daily_power, 'daily_power') }))),
  linesMonth: (data) =>
    byMonth(
      rows(data).map((r) => {
        const at = moment(r.month_consum, 'month_consum')
        return { year: Number(at.slice(0, 4)), month: Number(at.slice(5, 7)), line: text(r.line_name), value: must(r.sum, 'sum') }
      }),
    ),
  lineCost: (data) => byMonth(rows(data).map((r) => ({ ...yearMonth(r.year, r.month), lineId: must(r.line_id, 'line_id'), line: text(r.line_name), value: must(r.power_cost, 'power_cost') }))),
  lineDaily: (data) => slots(data, 'ts', 'daily_value'),
  lineWeekly: (data) => days(data, 'day', 'daily_value'),
  catDaily: (data) => byAt(rows(data).map((r) => ({ category: text(r.category), at: moment(r.ts, 'ts'), value: must(r.daily_value, 'daily_value') }))),
  // TedEn spells the category's key `catrgory` in this kind (sic); `category`, should it ever be put right, is read too.
  catWeekly: (data) => byDay(rows(data).map((r) => ({ category: text(r.catrgory ?? r.category), day: dayOf(r.day, 'day'), value: must(r.daily_value, 'daily_value') }))),
  sensorStatus: (data) =>
    byAt(
      rows(data).map((r) => ({
        sensorId: must(r.sensor_id, 'sensor_id'),
        name: text(r.description),
        at: moment(r.timestamp, 'timestamp'),
        value: must(r.consumption, 'consumption'),
        outlier: num(r.outlier) === 1 || r.outlier === true,
      })),
    ),
  sensorToday: (data) => slots(data, 'ts', 'total_value'),
  sensorWeekly: (data) => days(data, 'ts', 'total_value'),
  allSensorsWeekly: (data) => {
    if (!isRow(data)) throw new ShapeError('expected meters by id')
    const out: Record<number, DayValue[] | null> = {}
    for (const [id, value] of Object.entries(data)) {
      const sensorId = num(id)
      if (sensorId !== null) out[sensorId] = value == null ? null : days(value, 'ts', 'total_value')
    }
    return out
  },
}

/** One kind's answer, parsed: its data, or why it failed (the proxy's word, or the shape it did not have). */
export function parseKind<K extends TedKind>(kind: K, raw: unknown, fetchedAt: string): KindResult<TedData[K]> {
  if (!isRow(raw)) return { ok: false, error: 'missing from the answer' }
  if (raw.ok !== true) return { ok: false, error: text(raw.error) || 'TedEn did not answer this part' }
  try {
    return { ok: true, data: PARSERS[kind](raw.data, fetchedAt) }
  } catch (e) {
    return { ok: false, error: e instanceof ShapeError ? `unexpected data: ${e.message}` : 'unexpected data' }
  }
}

/** The whole answer, parsed: each kind asked for on its own. An answer that is not the proxy's throws TedUnreachableError. */
export function parseResponse<K extends TedKind>(kinds: readonly K[], body: unknown): TedResponse<K> {
  if (!isRow(body) || body.ok !== true || !isRow(body.results)) throw new TedUnreachableError((isRow(body) && text(body.error)) || 'the data source could not read TedEn')
  const fetchedAt = typeof body.fetchedAt === 'string' && !Number.isNaN(Date.parse(body.fetchedAt)) ? new Date(body.fetchedAt).toISOString() : new Date().toISOString()
  const all = body.results
  const results: TedResults<K> = {}
  for (const k of kinds) results[k] = parseKind(k, all[k], fetchedAt) as TedResults<K>[K]
  return { fetchedAt, results }
}

/** The proxy's address for these kinds and parameters. */
export function tedUrl(kinds: readonly TedKind[], params: TedParams = {}): string {
  if (kinds.length === 0 || kinds.length > MAX_KINDS_PER_REQUEST) throw new RangeError(`between 1 and ${MAX_KINDS_PER_REQUEST} kinds a request, got ${kinds.length}`)
  if (params.sensorIds && params.sensorIds.length > MAX_SENSOR_IDS) throw new RangeError(`at most ${MAX_SENSOR_IDS} meters a request`)
  const q = new URLSearchParams({ kinds: kinds.join(','), projectId: String(TED_PROJECT_ID) })
  if (params.lineId !== undefined) q.set('lineId', String(params.lineId))
  if (params.sensorId !== undefined) q.set('sensorId', String(params.sensorId))
  if (params.categoryId !== undefined) q.set('categoryId', String(params.categoryId))
  if (params.type) q.set('type', params.type)
  if (params.sensorIds?.length) q.set('sensorIds', params.sensorIds.join(','))
  return `${TED_ENERGY_URL}?${q}`
}

/**
 * Reads these kinds from the proxy. Each kind comes back on its own, parsed or with its error; the proxy not
 * answering, or answering with something else than its answer, throws TedUnreachableError. A simple GET with no
 * custom header (no preflight), no cookie and no referrer.
 */
export async function fetchTedEnergy<K extends TedKind>(kinds: readonly K[], params: TedParams = {}, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<TedResponse<K>> {
  const url = tedUrl(kinds, params)
  const ctl = new AbortController()
  const onAbort = () => ctl.abort()
  signal?.addEventListener('abort', onAbort)
  const timer = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetcher(url, { method: 'GET', signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new TedUnreachableError(ctl.signal.aborted ? 'the data source took too long to answer' : 'the data source could not be reached')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
  if (!res.ok) throw new TedUnreachableError(`the data source answered ${res.status}`)
  let body: unknown
  try {
    body = await res.json()
  } catch {
    throw new TedUnreachableError('the data source sent an unreadable answer')
  }
  return parseResponse(kinds, body)
}

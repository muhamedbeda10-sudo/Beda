// ============================================================================
// Figures the Energy pages work out from TedEn's own: cost per kWh, the
// change on last month, a month-end estimate, each meter's totals, the
// pattern by weekday and by hour. Pure, so each is tested on its own
// (derive.test.ts). TedEn's days and months run on UTC; so do these.
// ============================================================================

import { deltaPct } from '@qc/shared/kpi'
import type { DayValue, MonthValue, SensorReading, SlotValue, TedProjectDetails, YearMonth } from '@/lib/tedEnergy'

/** A reading is stale when the newest is older than this: TedEn writes one every 15 minutes. */
const STALE_AFTER_MS = 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
/** A month-end estimate needs at least this much of the month behind it. */
const MIN_DAYS_TO_PROJECT = 1

/** Cost per kWh; null without consumption to divide by. */
export function costPerKwh(cost: number | null | undefined, kwh: number | null | undefined): number | null {
  return cost != null && kwh != null && kwh > 0 ? cost / kwh : null
}

export const daysInMonth = ({ year, month }: YearMonth) => new Date(Date.UTC(year, month, 0)).getUTCDate()
export const ymOf = (at: Date): YearMonth => ({ year: at.getUTCFullYear(), month: at.getUTCMonth() + 1 })
export const previousMonth = ({ year, month }: YearMonth): YearMonth => (month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 })
export const sameMonth = (a: YearMonth, b: YearMonth) => a.year === b.year && a.month === b.month
export const findMonth = <T extends YearMonth>(rows: readonly T[] | undefined, ym: YearMonth) => rows?.find((r) => sameMonth(r, ym))

/** How far into its month (TedEn's, on UTC) a moment is: days gone, in fractions, and the month's days. */
export function monthProgress(now: Date): { elapsedDays: number; daysInMonth: number } {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
  return { elapsedDays: (now.getTime() - start) / DAY_MS, daysInMonth: daysInMonth(ymOf(now)) }
}

/**
 * A month-end estimate: the cost (or consumption) so far, at the same pace a day for the rest of the month. Null in
 * the month's first day, when the pace is not yet known.
 */
export function projectMonthEnd(soFar: number | null | undefined, now: Date): number | null {
  if (soFar == null) return null
  const { elapsedDays, daysInMonth: days } = monthProgress(now)
  return elapsedDays < MIN_DAYS_TO_PROJECT ? null : (soFar / elapsedDays) * days
}

/**
 * This month so far against the whole of last month, a day for a day: the average a day this month (the days gone,
 * in fractions) against last month's. Comparing a month still running with a whole one would read as a fall every
 * month until its last day.
 */
export function dailyPaceChange(thisMonthSoFar: number | null | undefined, lastMonthTotal: number | null | undefined, now: Date): number | null {
  if (thisMonthSoFar == null || lastMonthTotal == null) return null
  const { elapsedDays } = monthProgress(now)
  if (elapsedDays <= 0) return null
  const last = previousMonth(ymOf(now))
  return deltaPct(thisMonthSoFar / elapsedDays, lastMonthTotal / daysInMonth(last))
}

/** The newest reading's moment; null with none. */
export function newestAt(readings: readonly { at: string }[] | undefined): string | null {
  let newest: string | null = null
  for (const r of readings ?? []) if (!newest || r.at > newest) newest = r.at
  return newest
}

/** True when the newest reading is older than an hour, or there is none at all. */
export function isStale(newest: string | null, now: Date): boolean {
  return !newest || now.getTime() - new Date(newest).getTime() > STALE_AFTER_MS
}

export interface Meter {
  sensorId: number
  name: string
  lineId: number
  line: string
  categoryId: number
  category: string
}

/** Every meter, with its line and category by name. */
export function metersOf(details: readonly TedProjectDetails[] | undefined): Meter[] {
  return (details ?? []).flatMap((p) =>
    p.lines.flatMap((l) => l.categories.flatMap((c) => c.sensors.map((s) => ({ sensorId: s.sensorId, name: s.name, lineId: l.lineId, line: l.name, categoryId: c.categoryId, category: c.name })))),
  )
}

export interface MeterToday {
  /** Its name as its readings give it. */
  name: string
  total: number
  latest: { at: string; value: number } | null
  outliers: SensorReading[]
  slots: SlotValue[]
}

/** Each meter's readings today: their total, the newest, the ones TedEn flagged. */
export function todayByMeter(readings: readonly SensorReading[] | undefined): Map<number, MeterToday> {
  const out = new Map<number, MeterToday>()
  for (const r of readings ?? []) {
    let m = out.get(r.sensorId)
    if (!m) out.set(r.sensorId, (m = { name: r.name, total: 0, latest: null, outliers: [], slots: [] }))
    m.total += r.value
    m.slots.push({ at: r.at, value: r.value })
    if (!m.latest || r.at > m.latest.at) m.latest = { at: r.at, value: r.value }
    if (r.outlier) m.outliers.push(r)
  }
  return out
}

/** The total of some days. */
export const totalOf = (list: readonly { value: number }[] | null | undefined): number => (list ?? []).reduce((n, d) => n + d.value, 0)

/** Readings of several meters (or lines) summed slot by slot, oldest first. */
export function sumBySlot(readings: readonly { at: string; value: number }[] | undefined): SlotValue[] {
  const by = new Map<string, number>()
  for (const r of readings ?? []) by.set(r.at, (by.get(r.at) ?? 0) + r.value)
  return [...by.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([at, value]) => ({ at, value }))
}

interface LocalHour {
  start: number
  hour: number
  at: string
}

function localHourOf(timeZone: string) {
  const clock = new Intl.DateTimeFormat('en', { timeZone, hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
  return (at: string): LocalHour => {
    const timestamp = Date.parse(at)
    const parts = clock.formatToParts(timestamp)
    const hour = Number(parts.find((part) => part.type === 'hour')?.value)
    const minute = Number(parts.find((part) => part.type === 'minute')?.value)
    const second = Number(parts.find((part) => part.type === 'second')?.value)
    // The instant at the start of this local hour differs across a clock rollback.
    return { start: Math.floor(timestamp / 1000) * 1000 - (minute * 60 + second) * 1000, hour, at }
  }
}

/** Consumption by local hour, with the actual instant as the bucket key. */
export function byHour(slots: readonly SlotValue[], timeZone: string): (LocalHour & { value: number })[] {
  const hourOf = localHourOf(timeZone)
  const buckets = new Map<number, LocalHour & { value: number }>()
  for (const slot of slots) {
    const hour = hourOf(slot.at)
    const bucket = buckets.get(hour.start)
    if (bucket) bucket.value += slot.value
    else buckets.set(hour.start, { ...hour, value: slot.value })
  }
  return [...buckets.values()].sort((a, b) => a.start - b.start)
}

/** The average a day by weekday (0 Sunday … 6 Saturday) of whole days: the newest, still running, is left out. */
export function weekdayPattern(days: readonly DayValue[], partialDay?: string): { weekday: number; average: number; days: number }[] {
  const sums = Array.from({ length: 7 }, () => ({ total: 0, days: 0 }))
  for (const d of days) {
    if (d.day === partialDay) continue
    const w = new Date(`${d.day}T00:00:00Z`).getUTCDay()
    sums[w].total += d.value
    sums[w].days += 1
  }
  return sums.map((s, weekday) => ({ weekday, average: s.days ? s.total / s.days : 0, days: s.days }))
}

/** Months 1–12 of one year from rows of several, null where a month has none (August, when TedEn has no row). */
export function monthsOfYear(rows: readonly MonthValue[] | undefined, year: number): (number | null)[] {
  return Array.from({ length: 12 }, (_, i) => rows?.find((r) => r.year === year && r.month === i + 1)?.value ?? null)
}

/** Cost per kWh month by month, for the months with both a cost and a consumption. */
export function costPerKwhByMonth(cost: readonly MonthValue[] | undefined, kwh: readonly MonthValue[] | undefined): MonthValue[] {
  return (cost ?? []).flatMap((c) => {
    const rate = costPerKwh(c.value, findMonth(kwh, c)?.value)
    return rate === null ? [] : [{ year: c.year, month: c.month, value: rate }]
  })
}

/** Each name's share of the total, in percent, largest first. */
export function shares<T extends { value: number }>(rows: readonly T[]): (T & { share: number })[] {
  const total = rows.reduce((n, r) => n + r.value, 0)
  return [...rows].sort((a, b) => b.value - a.value).map((r) => ({ ...r, share: total > 0 ? (r.value / total) * 100 : 0 }))
}

/** The least and the most of some readings, with their moments; null with none. */
export function extremes(slots: readonly SlotValue[]): { min: SlotValue; max: SlotValue } | null {
  if (slots.length === 0) return null
  let min = slots[0]
  let max = slots[0]
  for (const s of slots) {
    if (s.value < min.value) min = s
    if (s.value > max.value) max = s
  }
  return { min, max }
}

/** The average of each value and the `n − 1` before it; null until there are `n`. */
export function rollingAverage(values: readonly number[], n: number): (number | null)[] {
  let sum = 0
  return values.map((v, i) => {
    sum += v
    if (i >= n) sum -= values[i - n]
    return i >= n - 1 ? sum / n : null
  })
}

/** The months from the first to the last of some rows, each once: a month TedEn has no row for shows as a gap. */
export function monthsSpanned(rows: readonly YearMonth[]): YearMonth[] {
  if (rows.length === 0) return []
  const keys = rows.map((r) => r.year * 12 + r.month - 1)
  const out: YearMonth[] = []
  for (let k = Math.min(...keys), end = Math.max(...keys); k <= end; k++) out.push({ year: Math.floor(k / 12), month: (k % 12) + 1 })
  return out
}

/** The lines of some meters, each once, in id order (LinkMisr2 before FreeCool). */
export function linesOfMeters(meters: readonly { lineId: number; line: string }[]): { id: number; name: string }[] {
  return [...new Map(meters.map((m) => [m.lineId, m.line])).entries()].sort(([a], [b]) => a - b).map(([id, name]) => ({ id, name }))
}

// ---- The usual: each meter against itself --------------------------------------------------------------

/** A reading covers a quarter of an hour: its kWh × 4 is the average load over it, in kW. */
export const SLOTS_PER_HOUR = 4
/** The time between two readings of a meter. */
export const SLOT_MS = 15 * 60_000
export const kwOf = (kWh: number): number => kWh * SLOTS_PER_HOUR

/** Friday: the factory's weekly day off (Egypt's weekend), far below a working day on every meter. */
export const isFriday = (day: string): boolean => new Date(`${day}T00:00:00Z`).getUTCDay() === 5
/** What a day is compared with: a Friday with Fridays, any other day with the working days. */
export const dayKind = (day: string): string => (isFriday(day) ? 'Friday' : 'working day')

/** The middle value; null with none. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** A meter reads "high" when its last whole day was this many percent over its usual day… */
export const HIGH_OVER_USUAL = 25
/** …and its usual day is at least this many kWh: under it a tenth of a kWh more reads as +100%. */
export const MIN_USUAL_KWH = 1

export interface Usual {
  /** The last whole day (yesterday, on TedEn's UTC days); null with none. */
  day: DayValue | null
  /** The usual day like it: the median of the whole days before it of the same kind. */
  usual: number | null
  /** How many days the usual is the median of. */
  of: number
  /** The last whole day against the usual, in percent; null without a usual to compare with. */
  change: number | null
}

/**
 * The last whole day against the usual one like it: the median of the whole days before it of the same kind — a
 * Friday against Fridays, any other day against the other days — so a weekend never lowers a working day's
 * yardstick (in a week of days, a Friday has none to compare with). Today, still running, is left out.
 */
export function lastDayAgainstUsual(days: readonly DayValue[] | null | undefined, today: string): Usual {
  const whole = [...(days ?? [])].filter((d) => d.day < today).sort((a, b) => a.day.localeCompare(b.day))
  const day = whole[whole.length - 1] ?? null
  if (!day) return { day: null, usual: null, of: 0, change: null }
  const like = whole.slice(0, -1).filter((d) => isFriday(d.day) === isFriday(day.day)).map((d) => d.value)
  const usual = median(like)
  return { day, usual, of: like.length, change: usual !== null && usual >= MIN_USUAL_KWH ? deltaPct(day.value, usual) : null }
}

/** The average of whole days (today, still running, left out); null with none. */
export function averageWholeDay(days: readonly DayValue[] | null | undefined, today: string): number | null {
  const whole = (days ?? []).filter((d) => d.day < today)
  return whole.length ? totalOf(whole) / whole.length : null
}

export type MeterStatus = 'normal' | 'high' | 'no-data'

/** No reading today: no data. Its last whole day well over its usual: high. Otherwise normal. */
export function meterStatus(readToday: boolean, usual: Usual | null): MeterStatus {
  if (!readToday) return 'no-data'
  return usual?.change != null && usual.change >= HIGH_OVER_USUAL ? 'high' : 'normal'
}

/** Each meter's share of all of them over the whole days of the week, in percent, by id: its usual share. */
export function wholeDayShares(week: Record<number, DayValue[] | null> | undefined, today: string): Map<number, number> {
  const totals = new Map<number, number>()
  for (const [id, days] of Object.entries(week ?? {})) {
    const whole = (days ?? []).filter((d) => d.day < today)
    if (whole.length) totals.set(Number(id), totalOf(whole))
  }
  const all = [...totals.values()].reduce((n, v) => n + v, 0)
  return new Map([...totals].map(([id, v]) => [id, all > 0 ? (v / all) * 100 : 0]))
}

/** Each meter's kWh in each hour of the day (factory time), and the hours in the order the day ran through them. */
export function hourlyByMeter(readings: readonly SensorReading[] | undefined, timeZone: string): { hours: LocalHour[]; byMeter: Map<number, Map<number, number>> } {
  const byMeter = new Map<number, Map<number, number>>()
  const hourOf = localHourOf(timeZone)
  const bySlot = new Map<string, LocalHour>()
  const byStart = new Map<number, LocalHour>()
  for (const reading of readings ?? []) {
    let meter = byMeter.get(reading.sensorId)
    if (!meter) byMeter.set(reading.sensorId, (meter = new Map()))
    let hour = bySlot.get(reading.at)
    if (!hour) {
      hour = hourOf(reading.at)
      bySlot.set(reading.at, hour)
      byStart.set(hour.start, hour)
    }
    meter.set(hour.start, (meter.get(hour.start) ?? 0) + reading.value)
  }
  return { hours: [...byStart.values()].sort((a, b) => a.start - b.start), byMeter }
}

/** The 96 quarter-hours of a TedEn day (YYYY-MM-DD, from 00:00 UTC), as ISO moments. */
export function quartersOf(day: string): string[] {
  const start = Date.parse(`${day}T00:00:00.000Z`)
  return Array.from({ length: 24 * SLOTS_PER_HOUR }, (_, i) => new Date(start + i * SLOT_MS).toISOString())
}

/** The days of the week before `today` (TedEn's), oldest first, each once: the last seven whole days' axis. */
export function lastDays(today: string, n: number): string[] {
  const t = Date.parse(`${today}T00:00:00Z`)
  return Array.from({ length: n }, (_, i) => new Date(t - (n - i) * DAY_MS).toISOString().slice(0, 10))
}

/** The whole months before `month`, the last `n` of them, null for one TedEn has no row for: a sparkline's months. */
export function lastWholeMonths(rows: readonly MonthValue[], month: YearMonth, n = 12): (number | null)[] {
  return monthsSpanned(rows)
    .filter((ym) => !sameMonth(ym, month))
    .slice(-n)
    .map((ym) => findMonth(rows, ym)?.value ?? null)
}

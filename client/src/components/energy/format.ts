// How the Energy pages write figures, days and times: Western digits grouped as everywhere in the app (en-US), month
// and weekday names in Arabic. TedEn's days and months are UTC calendar days, written as they are; a reading's moment
// is shown in the factory's time zone (useAuth().factoryTimeZone).

const AR = 'ar-EG-u-nu-latn'
const WHOLE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const ONE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const TWO = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const MONTH = new Intl.DateTimeFormat(AR, { month: 'long', timeZone: 'UTC' })
const MONTH_SHORT = new Intl.DateTimeFormat(AR, { month: 'short', timeZone: 'UTC' })
const DAY = new Intl.DateTimeFormat(AR, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const WEEKDAY = new Intl.DateTimeFormat(AR, { weekday: 'long', timeZone: 'UTC' })

const DASH = '—'

/** A figure of kWh or cost: whole from 100 up, a decimal under it ("137,365", "23.4"). */
export const fmtNum = (n: number | null | undefined): string => (n == null ? DASH : Math.abs(n) >= 100 ? WHOLE.format(n) : ONE.format(n))
/** A rate (cost per kWh): two decimals. */
export const fmtRate = (n: number | null | undefined): string => (n == null ? DASH : TWO.format(n))
/** A change in percent, signed: "+12.3%", "−4.0%". */
export const fmtChange = (n: number | null | undefined): string => (n == null ? DASH : `${n > 0 ? '+' : n < 0 ? '−' : ''}${ONE.format(Math.abs(n))}%`)
/** A share in percent: "42%"; under 1, "0.4%". */
export const fmtShare = (n: number): string => `${n >= 1 || n === 0 ? WHOLE.format(n) : ONE.format(n)}%`
/** Short, for a chart's axis and marks: "137.4K", "820". */
export const fmtCompact = (n: number): string => (Math.abs(n) >= 1000 ? COMPACT.format(n) : ONE.format(n))

const utc = (year: number, month: number, day = 1) => new Date(Date.UTC(year, month - 1, day))

/** "نوفمبر". */
export const monthName = (month: number): string => MONTH.format(utc(2000, month))
/** "نوفمبر 2026". */
export const monthYear = (year: number, month: number): string => `${MONTH.format(utc(year, month))} ${year}`
/** For a chart's axis: "نوفمبر" this year, "نوف 25" another. */
export const monthLabel = (year: number, month: number, thisYear: number): string => (year === thisYear ? MONTH.format(utc(year, month)) : `${MONTH_SHORT.format(utc(year, month))} ${String(year).slice(2)}`)
/** A TedEn day (YYYY-MM-DD): "24 نوفمبر". */
export const dayLabel = (day: string): string => DAY.format(new Date(`${day}T00:00:00Z`))
/** A TedEn day on a chart's axis, short: "4/11" (day/month). */
export const dayShort = (day: string): string => `${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}`
/** A weekday, 0 Sunday … 6 Saturday: "الأحد". */
export const weekdayName = (weekday: number): string => WEEKDAY.format(utc(2023, 1, 1 + weekday))
/** One formatter per kind and time zone: a chart writes 96 times of day a render, and making a formatter is slow. */
const formatters = new Map<string, Intl.DateTimeFormat>()
function formatter(kind: 'time' | 'day', timeZone: string): Intl.DateTimeFormat {
  const key = `${kind} ${timeZone}`
  let f = formatters.get(key)
  if (!f) {
    f = kind === 'time' ? new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : new Intl.DateTimeFormat(AR, { timeZone, day: 'numeric', month: 'short' })
    formatters.set(key, f)
  }
  return f
}

/** A reading's time of day in the factory's zone, 24-hour: "14:15". */
export const timeIn = (iso: string, timeZone: string): string => formatter('time', timeZone).format(new Date(iso))

/** A moment in the factory's zone, with its day: "30 نوفمبر 14:15". */
export const dateTimeIn = (iso: string, timeZone: string): string => `${formatter('day', timeZone).format(new Date(iso))} ${timeIn(iso, timeZone)}`

/** An hour of the day: "14:00". */
export const hourLabel = (hour: number): string => `${String(hour).padStart(2, '0')}:00`

/** How long ago a moment was, in words: "منذ 12 دقيقة", "منذ 2 ساعة و5 دقيقة". */
export function agoIn(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000))
  if (minutes < 1) return 'الآن'
  if (minutes < 60) return `منذ ${minutes} دقيقة`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `منذ ${hours} ساعة و${rest} دقيقة` : `منذ ${hours} ساعة`
}

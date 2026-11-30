// How the Energy pages write figures, days and times — as the rest of the app does: digits grouped en-US
// ("137,365"), dates "Nov 24", a 24-hour clock. TedEn's days and months are UTC calendar days, written as they are;
// a reading's moment is shown in the factory's time zone (useAuth().factoryTimeZone).

const WHOLE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const ONE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
const TWO = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const MONTH = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' })
const MONTH_SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' })
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' })
const WEEKDAY_SHORT = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })

export const DASH = '—'

/** A figure of kWh, kW or cost: whole from 100 up, one decimal under it ("137,365", "23.4"). */
export const fmtNum = (n: number | null | undefined): string => (n == null ? DASH : Math.abs(n) >= 100 ? WHOLE.format(n) : ONE.format(n))
/** A rate (cost per kWh): two decimals. */
export const fmtRate = (n: number | null | undefined): string => (n == null ? DASH : TWO.format(n))
/** A share in percent: "42%"; under 1, "0.4%". */
export const fmtShare = (n: number): string => `${n >= 1 || n === 0 ? WHOLE.format(n) : ONE.format(n)}%`
/** Short, for a chart's axis and marks: "137.4K", "820". */
export const fmtCompact = (n: number): string => (Math.abs(n) >= 1000 ? COMPACT.format(n) : ONE.format(n))

const utc = (year: number, month: number, day = 1) => new Date(Date.UTC(year, month - 1, day))
const dayDate = (day: string) => new Date(`${day}T00:00:00Z`)

/** "November". */
export const monthName = (month: number): string => MONTH.format(utc(2000, month))
/** "November 2026". */
export const monthYear = (year: number, month: number): string => `${MONTH.format(utc(year, month))} ${year}`
/** For a chart's axis: "Nov" this year, "Nov ’25" another. */
export const monthLabel = (year: number, month: number, thisYear: number): string => (year === thisYear ? MONTH_SHORT.format(utc(year, month)) : `${MONTH_SHORT.format(utc(year, month))} ’${String(year).slice(2)}`)
/** A TedEn day (YYYY-MM-DD): "Nov 24". */
export const dayLabel = (day: string): string => DAY.format(dayDate(day))
/** A TedEn day on a chart's axis, short: its date alone ("24"), the month's name on the 1st ("Nov 1"). */
export const dayShort = (day: string): string => (day.endsWith('-01') ? dayLabel(day) : String(Number(day.slice(8, 10))))
/** A weekday, 0 Sunday … 6 Saturday: "Sunday". */
export const weekdayName = (weekday: number): string => WEEKDAY.format(utc(2023, 1, 1 + weekday))
/** "Sun". */
export const weekdayShort = (weekday: number): string => WEEKDAY_SHORT.format(utc(2023, 1, 1 + weekday))
/** A TedEn day's weekday: 0 Sunday … 6 Saturday. */
export const weekdayOf = (day: string): number => dayDate(day).getUTCDay()
/** A TedEn day with its weekday: "Mon, Nov 23". */
export const dayWithWeekday = (day: string): string => `${weekdayShort(weekdayOf(day))}, ${dayLabel(day)}`
/** A TedEn day on a week's axis: "Mon 23". */
export const dayAxisLabel = (day: string): string => `${weekdayShort(weekdayOf(day))} ${dayShort(day)}`

/** One formatter per kind and time zone: a chart writes 96 times of day a render, and making a formatter is slow. */
const formatters = new Map<string, Intl.DateTimeFormat>()
function formatter(kind: 'time' | 'day', timeZone: string): Intl.DateTimeFormat {
  const key = `${kind} ${timeZone}`
  let f = formatters.get(key)
  if (!f) {
    f = kind === 'time' ? new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric', month: 'short' })
    formatters.set(key, f)
  }
  return f
}

/** A reading's time of day in the factory's zone, 24-hour: "14:15". */
export const timeIn = (iso: string, timeZone: string): string => formatter('time', timeZone).format(new Date(iso))

/** A moment in the factory's zone, with its day: "Nov 30, 14:15". */
export const dateTimeIn = (iso: string, timeZone: string): string => `${formatter('day', timeZone).format(new Date(iso))}, ${timeIn(iso, timeZone)}`

/** An hour of the day: "14:00". */
export const hourLabel = (hour: number): string => `${String(hour).padStart(2, '0')}:00`

/** Qualify repeated clock hours with their UTC offsets. */
export function hourLabels(hours: readonly { at: string; hour: number }[], timeZone: string): string[] {
  const offset = new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'shortOffset' })
  return hours.map(({ at, hour }) => {
    if (hours.filter((other) => other.hour === hour).length === 1) return hourLabel(hour)
    const zone = offset.formatToParts(new Date(at)).find((part) => part.type === 'timeZoneName')?.value
    return `${hourLabel(hour)} ${zone}`
  })
}


/** The factory's time zone as people say it: "Cairo time" for Africa/Cairo. */
export const zoneName = (timeZone: string): string => (timeZone === 'UTC' ? 'UTC' : `${(timeZone.split('/').pop() ?? timeZone).replace(/_/g, ' ')} time`)

/** How long ago a moment was: "just now", "12 min ago", "2 h 5 min ago". */
export function agoIn(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours >= 48) return `${Math.floor(hours / 24)} days ago`
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min ago` : `${hours} h ago`
}

/** "1 meter", "18 meters". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${WHOLE.format(n)} ${n === 1 ? one : many}`

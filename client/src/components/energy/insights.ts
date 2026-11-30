// ============================================================================
// The sentences the Energy pages lead with: each worked out from TedEn's
// figures, and only said when the figures carry it — none when a part is
// missing, too short, or the change too small to mean anything. Plain
// English; the figures written as everywhere else on the page.
// ============================================================================

import type { DayValue, MonthValue } from '@/lib/tedEnergy'
import { deltaPct } from '@qc/shared/kpi'
import { median, weekdayPattern } from './derive'
import { dayWithWeekday, fmtNum, fmtRate, fmtShare, monthName } from './format'

export interface Insight {
  key: string
  text: string
  /** Whether it is news to act on (more used), good news (less), or neither. */
  tone: 'worse' | 'better' | 'neutral'
}

/** Under this a change in percent is "about the same". */
export const FLAT_PERCENT = 3

const rounded = (pct: number) => fmtShare(Math.abs(pct))

/** What a change in energy or cost means: more is the one to watch, less is good news, a few percent is neither. */
export const toneOf = (pct: number | null): Insight['tone'] => (pct === null || Math.abs(pct) < FLAT_PERCENT ? 'neutral' : pct > 0 ? 'worse' : 'better')

/** This month's daily pace against last month's, in energy or in cost. */
export function paceInsight(pace: number | null, monthNow: number, monthBefore: number, what: 'energy' | 'cost' = 'energy'): Insight | null {
  if (pace === null) return null
  const [now, before] = [monthName(monthNow), monthName(monthBefore)]
  const flat = toneOf(pace) === 'neutral'
  const more = pace > 0 ? 'more' : 'less'
  const text =
    what === 'energy'
      ? flat
        ? `${now} is running at about ${before}'s daily pace.`
        : `${now} is using ${rounded(pace)} ${more} energy a day than ${before}.`
      : flat
        ? `${now} is costing about what ${before} did a day.`
        : `${now} is costing ${rounded(pace)} ${more} a day than ${before}.`
  return { key: 'pace', tone: toneOf(pace), text }
}

/** Where the month's energy is heading, at its pace so far. */
export function monthEndInsight(kWh: number | null, cost: number | null, lastKwh: number | null, monthNow: number, monthBefore: number): Insight | null {
  if (kWh === null) return null
  const vs = lastKwh ? deltaPct(kWh, lastKwh) : null
  const costPart = cost !== null ? ` and about ${fmtNum(cost)} in cost` : ''
  const vsPart = vs === null ? '' : toneOf(vs) === 'neutral' ? `, about the same as ${monthName(monthBefore)}` : `, ${rounded(vs)} ${vs > 0 ? 'more' : 'less'} than ${monthName(monthBefore)}`
  return { key: 'month-end', tone: toneOf(vs), text: `At this pace ${monthName(monthNow)} ends near ${fmtNum(kWh)} kWh${costPart}${vsPart}.` }
}

/** Where the month's cost is heading, against last month's whole: an estimate, said so. */
export function costEndInsight(estimate: number | null, lastCost: number | null, monthBefore: number): Insight | null {
  if (estimate === null) return null
  const vs = lastCost ? deltaPct(estimate, lastCost) : null
  const vsPart = vs === null ? '' : `, ${rounded(vs)} ${vs >= 0 ? 'above' : 'below'} ${monthName(monthBefore)}’s ${fmtNum(lastCost)}`
  return { key: 'end', tone: toneOf(vs), text: `At this pace the month ends near ${fmtNum(estimate)}${vsPart}. An estimate, not a bill.` }
}

/** The biggest of some parts and its share — a line, a machine. */
export function biggestInsight(rows: readonly { name: string; share: number }[], what: string, usualShare?: number | null): Insight | null {
  const top = [...rows].sort((a, b) => b.share - a.share)[0]
  if (!top || top.share <= 0 || rows.length < 2) return null
  const usual = usualShare != null && Math.abs(top.share - usualShare) >= 1 ? ` (usually ${fmtShare(usualShare)})` : ''
  return { key: `biggest-${what}`, tone: 'neutral', text: `${top.name} used ${fmtShare(top.share)} of ${what}${usual}.` }
}

/**
 * Fridays against the other days, from whole days only: said when there are at least two Fridays and six other days
 * to average, and they differ by a fifth or more.
 */
export function fridayInsight(days: readonly DayValue[], partialDay?: string): Insight | null {
  const pattern = weekdayPattern(days, partialDay)
  const fri = pattern[5]
  const others = pattern.filter((p) => p.weekday !== 5)
  const otherDays = others.reduce((n, p) => n + p.days, 0)
  if (fri.days < 2 || otherDays < 6) return null
  const otherAvg = others.reduce((n, p) => n + p.average * p.days, 0) / otherDays
  const diff = deltaPct(fri.average, otherAvg)
  if (diff === null || Math.abs(diff) < 20) return null
  return { key: 'friday', tone: 'neutral', text: `Fridays use ${rounded(diff)} ${diff < 0 ? 'less' : 'more'} than other days: ${fmtNum(fri.average)} against ${fmtNum(otherAvg)} kWh on average.` }
}

/** The last whole day against the usual day like it. */
export function lastDayInsight(day: DayValue | null, usual: number | null, kind: string): Insight | null {
  if (!day || usual === null || usual <= 0) return null
  const change = deltaPct(day.value, usual)
  if (change === null) return null
  const when = dayWithWeekday(day.day)
  if (Math.abs(change) < FLAT_PERCENT * 2) return { key: 'last-day', tone: 'neutral', text: `${when} used ${fmtNum(day.value)} kWh, a usual ${kind}.` }
  return { key: 'last-day', tone: change > 0 ? 'worse' : 'better', text: `${when} used ${fmtNum(day.value)} kWh, ${rounded(change)} ${change > 0 ? 'above' : 'below'} a usual ${kind} (${fmtNum(usual)}).` }
}

/** The busiest whole day of some. */
export function peakDayInsight(days: readonly DayValue[], partialDay?: string): Insight | null {
  const whole = days.filter((d) => d.day !== partialDay)
  if (whole.length < 7) return null
  const top = whole.reduce((a, b) => (b.value > a.value ? b : a))
  const typical = median(whole.map((d) => d.value))
  return { key: 'peak-day', tone: 'neutral', text: `The busiest day was ${dayWithWeekday(top.day)}, at ${fmtNum(top.value)} kWh${typical ? ` (a typical day: ${fmtNum(typical)})` : ''}.` }
}

/** What a kWh has cost month by month: said as steady when it moved under 1%. */
export function rateInsight(rates: readonly MonthValue[]): Insight | null {
  if (rates.length < 3) return null
  const values = rates.map((r) => r.value)
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const first = rates[0]
  if ((hi - lo) / ((hi + lo) / 2) < 0.01) return { key: 'rate', tone: 'neutral', text: `A kWh has cost ${fmtRate(values[values.length - 1])} every month since ${monthName(first.month)} ${first.year}: the cost moves with consumption alone.` }
  return { key: 'rate', tone: 'neutral', text: `What a kWh costs has ranged from ${fmtRate(lo)} to ${fmtRate(hi)} since ${monthName(first.month)} ${first.year}.` }
}

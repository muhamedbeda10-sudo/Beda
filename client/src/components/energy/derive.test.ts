import { describe, expect, it } from 'vitest'
import {
  byHour, costPerKwh, costPerKwhByMonth, dailyPaceChange, extremes, isStale, metersOf, monthProgress, monthsOfYear, monthsSpanned, newestAt, projectMonthEnd,
  rollingAverage, shares, sumBySlot, todayByMeter, weekdayPattern,
} from './derive'

const at = (iso: string) => new Date(iso)

describe('the derived KPIs', () => {
  it('works out the cost of a kWh, and none without consumption', () => {
    expect(costPerKwh(350280.28, 137364.82)).toBeCloseTo(2.55, 2)
    expect(costPerKwh(100, 0)).toBeNull()
    expect(costPerKwh(null, 10)).toBeNull()
    expect(costPerKwh(100, undefined)).toBeNull()
  })

  it('compares a month still running with the last one a day for a day, not whole against part', () => {
    // 15 days into November, 75,000 kWh: 5,000 a day. October's 124,000 over its 31 days: 4,000 a day. +25%.
    expect(dailyPaceChange(75_000, 124_000, at('2026-11-16T00:00:00Z'))).toBeCloseTo(25)
    // The same month compared whole against part would read as a fall: it does not.
    expect(dailyPaceChange(75_000, 124_000, at('2026-11-16T00:00:00Z'))! > 0).toBe(true)
    // January against December of the year before.
    expect(dailyPaceChange(31_000, 31_000, at('2026-01-11T00:00:00Z'))).toBeCloseTo(210)
    expect(dailyPaceChange(null, 100, at('2026-11-16T00:00:00Z'))).toBeNull()
    // Nothing last month: no change to speak of.
    expect(dailyPaceChange(100, 0, at('2026-11-16T00:00:00Z'))).toBeNull()
  })

  it('reckons a month’s progress on TedEn’s UTC days', () => {
    expect(monthProgress(at('2026-11-30T04:16:21Z'))).toEqual({ elapsedDays: expect.closeTo(29.178, 3), daysInMonth: 30 })
    expect(monthProgress(at('2028-02-10T00:00:00Z')).daysInMonth).toBe(29)
  })

  it('estimates the month’s end at the pace so far, and not on its first day', () => {
    // 10 days in, 100,000: 10,000 a day for a 30-day month.
    expect(projectMonthEnd(100_000, at('2026-11-11T00:00:00Z'))).toBeCloseTo(300_000)
    expect(projectMonthEnd(5_000, at('2026-11-01T12:00:00Z'))).toBeNull()
    expect(projectMonthEnd(null, at('2026-11-11T00:00:00Z'))).toBeNull()
  })
})

describe('the stale-data rule', () => {
  const now = at('2026-11-30T05:00:00Z')
  it('is fresh while the newest reading is an hour old or less', () => {
    expect(isStale('2026-11-30T04:45:00.000Z', now)).toBe(false)
    expect(isStale('2026-11-30T04:00:00.000Z', now)).toBe(false)
  })
  it('is stale when the newest is older than an hour, or there is none', () => {
    expect(isStale('2026-11-30T03:59:00.000Z', now)).toBe(true)
    expect(isStale(null, now)).toBe(true)
  })
  it('takes the newest reading of all', () => {
    expect(newestAt([{ at: '2026-11-30T03:00:00.000Z' }, { at: '2026-11-30T04:00:00.000Z' }, { at: '2026-11-30T02:00:00.000Z' }])).toBe('2026-11-30T04:00:00.000Z')
    expect(newestAt([])).toBeNull()
  })
})

describe('the meters', () => {
  const reading = (sensorId: number, at: string, value: number, outlier = false) => ({ sensorId, name: `M${sensorId}`, at, value, outlier })
  const readings = [reading(1, '2026-11-30T00:00:00.000Z', 2), reading(1, '2026-11-30T00:15:00.000Z', 3, true), reading(2, '2026-11-30T00:00:00.000Z', 5)]

  it('adds up each meter’s day, keeps its newest reading and the ones TedEn flagged', () => {
    const today = todayByMeter(readings)
    expect(today.get(1)).toMatchObject({ total: 5, latest: { at: '2026-11-30T00:15:00.000Z', value: 3 } })
    expect(today.get(1)?.outliers.map((o) => o.value)).toEqual([3])
    expect(today.get(2)?.outliers).toEqual([])
  })

  it('adds every meter up slot by slot, and finds the least and the most', () => {
    const slots = sumBySlot(readings)
    expect(slots).toEqual([
      { at: '2026-11-30T00:00:00.000Z', value: 7 },
      { at: '2026-11-30T00:15:00.000Z', value: 3 },
    ])
    expect(extremes(slots)).toEqual({ min: slots[1], max: slots[0] })
    expect(extremes([])).toBeNull()
  })

  it('names each meter’s line and category from the project’s details', () => {
    const meters = metersOf([{ projectId: 1, name: 'P', lines: [{ lineId: 6, name: 'FreeCool', categories: [{ categoryId: 3, name: 'Utility', sensors: [{ sensorId: 24, name: 'Main' }] }] }] }])
    expect(meters).toEqual([{ sensorId: 24, name: 'Main', lineId: 6, line: 'FreeCool', categoryId: 3, category: 'Utility' }])
    expect(metersOf(undefined)).toEqual([])
  })

  it('gives each a share of the whole, the largest first', () => {
    expect(shares([{ value: 1 }, { value: 3 }]).map((r) => r.share)).toEqual([75, 25])
    expect(shares([{ value: 0 }]).map((r) => r.share)).toEqual([0])
  })
})

describe('patterns', () => {
  it('adds the readings up by hour in the factory’s time zone', () => {
    const slots = ['00:00', '00:15', '00:30', '00:45', '01:00'].map((t, i) => ({ at: `2026-11-30T${t}:00.000Z`, value: i + 1 }))
    expect(byHour(slots, 'UTC')).toEqual([
      { hour: 0, value: 10 },
      { hour: 1, value: 5 },
    ])
    // Cairo is UTC+2 in November: TedEn's midnight is two in the morning there.
    expect(byHour(slots, 'Africa/Cairo').map((h) => h.hour)).toEqual([2, 3])
    expect(byHour(slots, 'Asia/Riyadh').map((h) => h.hour)).toEqual([3, 4])
  })

  it('averages each weekday over whole days, leaving out today’s, still running', () => {
    // 2026-11-23 and 2026-11-30 are Mondays (1); the 24th a Tuesday.
    const days = [
      { day: '2026-11-23', value: 100 },
      { day: '2026-11-24', value: 50 },
      { day: '2026-11-30', value: 5 },
    ]
    const pattern = weekdayPattern(days, '2026-11-30')
    expect(pattern[1]).toEqual({ weekday: 1, average: 100, days: 1 })
    expect(pattern[2]).toEqual({ weekday: 2, average: 50, days: 1 })
    expect(pattern[0]).toEqual({ weekday: 0, average: 0, days: 0 })
  })

  it('averages a week back, from the seventh day on', () => {
    expect(rollingAverage([7, 7, 7, 7, 7, 7, 7, 14], 7)).toEqual([null, null, null, null, null, null, 7, 8])
  })

  it('lays months on a year with gaps where TedEn has none, and spans months with the missing ones in', () => {
    const rows = [
      { year: 2026, month: 7, value: 1 },
      { year: 2026, month: 9, value: 2 },
      { year: 2025, month: 11, value: 3 },
    ]
    expect(monthsOfYear(rows, 2026).slice(6, 9)).toEqual([1, null, 2])
    expect(monthsSpanned([{ year: 2025, month: 11 }, { year: 2026, month: 2 }])).toEqual([
      { year: 2025, month: 11 },
      { year: 2025, month: 12 },
      { year: 2026, month: 1 },
      { year: 2026, month: 2 },
    ])
    expect(monthsSpanned([])).toEqual([])
  })

  it('works out the cost of a kWh month by month, only where both figures are there', () => {
    const cost = [{ year: 2026, month: 10, value: 312328.93 }, { year: 2026, month: 8, value: 10 }]
    const kwh = [{ year: 2026, month: 10, value: 122481.93 }]
    expect(costPerKwhByMonth(cost, kwh)).toEqual([{ year: 2026, month: 10, value: expect.closeTo(2.55, 2) }])
  })
})

import { describe, expect, it } from 'vitest'
import sample from './fixtures/tedSample.json'
import { parseResponse } from '@/lib/tedEnergy'
import { biggestInsight, fridayInsight, lastDayInsight, monthEndInsight, paceInsight, peakDayInsight, rateInsight } from './insights'

// Each sentence is said only when the figures carry it, in plain English.

const last30 = (() => {
  const r = parseResponse(['last30'], sample).results.last30
  if (!r?.ok) throw new Error('last30')
  return r.data
})()

describe('the insight sentences', () => {
  it('says the pace against last month, and that it is about the same under 3%', () => {
    expect(paceInsight(19.3, 11, 10)).toEqual({ key: 'pace', tone: 'worse', text: 'November is using 19% more energy a day than October.' })
    expect(paceInsight(-8, 11, 10)?.tone).toBe('better')
    expect(paceInsight(1.2, 11, 10)?.text).toBe("November is running at about October's daily pace.")
    expect(paceInsight(null, 11, 10)).toBeNull()
  })

  it('says where the month is heading, with its cost, against last month', () => {
    expect(monthEndInsight(141_200, 360_100, 122_482, 11, 10)?.text).toBe('At this pace November ends near 141,200 kWh and about 360,100 in cost, 15% more than October.')
    expect(monthEndInsight(null, 1, 1, 11, 10)).toBeNull()
  })

  it('names the biggest part, with its usual share when it differs', () => {
    expect(biggestInsight([{ name: 'Ovens', share: 31 }, { name: 'Main', share: 20 }], 'today’s energy', 27)?.text).toBe('Ovens used 31% of today’s energy (usually 27%).')
    expect(biggestInsight([{ name: 'Ovens', share: 31 }], 'today’s energy')).toBeNull()
  })

  it('finds the Friday pattern in the real last 30 days, leaving today out', () => {
    const it = fridayInsight(last30, '2026-11-30')
    expect(it?.text).toMatch(/^Fridays use \d+% less than other days: 1,\d{3} against [56],\d{3} kWh on average\.$/)
    // Two weeks with one Friday are not enough to say it.
    expect(fridayInsight(last30.slice(-8), '2026-11-30')).toBeNull()
  })

  it('compares the last whole day with the usual day like it', () => {
    expect(lastDayInsight({ day: '2026-11-29', value: 6176 }, 5000, 'working day')?.text).toBe('Sun, Nov 29 used 6,176 kWh, 24% above a usual working day (5,000).')
    expect(lastDayInsight({ day: '2026-11-29', value: 6176 }, 6100, 'working day')?.tone).toBe('neutral')
    expect(lastDayInsight(null, 5000, 'working day')).toBeNull()
  })

  it('names the busiest whole day, and needs a week of them', () => {
    expect(peakDayInsight(last30, '2026-11-30')?.text).toContain('Mon, Nov 23, at 7,411 kWh')
    expect(peakDayInsight(last30.slice(0, 3))).toBeNull()
  })

  it('calls a kWh’s cost steady when it moved under 1%', () => {
    const steady = [1, 2, 3].map((month) => ({ year: 2026, month, value: 2.55 }))
    expect(rateInsight(steady)?.text).toBe('A kWh has cost 2.55 every month since January 2026: the cost moves with consumption alone.')
    expect(rateInsight([...steady, { year: 2026, month: 4, value: 3 }])?.text).toBe('What a kWh costs has ranged from 2.55 to 3.00 since January 2026.')
    expect(rateInsight(steady.slice(0, 2))).toBeNull()
  })
})

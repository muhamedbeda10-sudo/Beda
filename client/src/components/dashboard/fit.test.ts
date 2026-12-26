import { describe, expect, it } from 'vitest'
import { normaliseDashboardLayout } from '@qc/shared/kpi'
import { CHART_MIN_ROWS, fittedLayout, keptLayout, rowsFor } from './fit'

// A row is 36 px and the gap between two is 16, so 4 rows are 192 px and 5 are 244.
describe('rowsFor', () => {
  it('takes the rows that hold the height, to the pixel', () => {
    expect([36, 37, 192, 193, 244, 245].map(rowsFor)).toEqual([1, 2, 4, 5, 5, 6])
    expect(rowsFor(0)).toBe(1)
  })
})

describe('fittedLayout and keptLayout', () => {
  const saved = [
    { i: 'g.tiles', x: 0, y: 0, w: 12, h: 4 },
    { i: 'g.trend', x: 0, y: 4, w: 6, h: 8 },
    { i: 'g.pareto', x: 6, y: 4, w: 6, h: 1 },
  ]
  const needed = { 'g.tiles': 5 }

  it('raises a box lower than its cards, and no other but a chart with no room for its title', () => {
    expect(fittedLayout(saved, needed).map((it) => [it.i, it.h, it.minH])).toEqual([['g.tiles', 5, 5], ['g.trend', 8, CHART_MIN_ROWS], ['g.pareto', CHART_MIN_ROWS, CHART_MIN_ROWS]])
    expect(fittedLayout([{ ...saved[0], h: 9 }], needed)[0].h).toBe(9)
  })
  it('keeps the saved height of a box that was only raised', () => {
    const reported = fittedLayout(saved, needed).map((it) => (it.i === 'g.trend' ? { ...it, y: 5 } : it))
    expect(keptLayout(reported, saved, needed)).toEqual([saved[0], { ...saved[1], y: 5 }, saved[2]])
  })
  it('keeps the height a person pulled it to', () => {
    expect(keptLayout([{ ...saved[0], h: 7 }], saved, needed)[0].h).toBe(7)
    // Pulled back up from 7 to the least it may be.
    expect(keptLayout([{ ...saved[0], h: 5 }], [{ ...saved[0], h: 7 }], needed)[0].h).toBe(5)
  })
  it('leaves names, places and hidden charts of a stored layout alone', () => {
    const stored = normaliseDashboardLayout('general', [{ i: 'g.tiles', x: 0, y: 0, w: 12, h: 2, title: 'Mine' }])
    expect(fittedLayout(stored, needed)[0]).toEqual({ i: 'g.tiles', x: 0, y: 0, w: 12, h: 5, minH: 5, title: 'Mine' })
    expect(stored[0].h).toBe(2)
  })
})

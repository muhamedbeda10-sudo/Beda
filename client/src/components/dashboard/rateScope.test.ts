import { describe, expect, it } from 'vitest'
import { rateScopeOf } from './rateScope'

describe('why two reject rates of one month differ', () => {
  const counted = [
    { key: '101', label: 'LM1', made: 10_000, productionDefectPieces: 17 },
    { key: 'ab2', label: 'LM2', made: 3_000, productionDefectPieces: 0 },
    { key: '103', label: 'LM3', made: 0, productionDefectPieces: 0 },
  ]
  const onDashboard = [{ piecesProduced: 9_983, productionDefectPieces: 17 }]

  it('names the machines left off that made something, with their pieces, and gives the rate without them', () => {
    // All together 17 ÷ 13,000 = 0.13%; the dashboard's machines alone 17 ÷ 10,000 = 0.17%.
    expect(rateScopeOf(counted, onDashboard, ['AB2', '103'])).toEqual({ leftOff: ['LM2'], made: 3_000, rejected: 0, ratePct: 0.17 })
  })

  it('gives no reason when no machine left off made anything: the two rates are the same', () => {
    expect(rateScopeOf(counted, onDashboard, [])).toBeNull()
    expect(rateScopeOf(counted, onDashboard, ['103', '999'])).toBeNull()
  })

  it('has no other rate when every machine of the pick is left off', () => {
    expect(rateScopeOf(counted.slice(1, 2), [], ['ab2'])?.ratePct).toBeNull()
  })
})

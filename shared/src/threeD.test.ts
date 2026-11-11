import { describe, expect, it } from 'vitest'
import { PERMISSION_IDS } from './permissions'
import {
  UPRIGHT_FEATURES, UPRIGHT_FEATURE_INFO, UPRIGHT_MODELS, guessFeature, nextUnmeasured, readingLimits, readingStatus, standardDimensions, threeDResult,
  uprightModel, uprightParams, uprightProblem,
} from './threeD'

describe('§30 the upright of drawing H/B-1223', () => {
  it('lists the tables’ profiles once each, by the drawing’s codes', () => {
    const codes = UPRIGHT_MODELS.map((m) => m.code)
    expect(new Set(codes).size).toBe(codes.length)
    for (const code of ['UP904018R', 'UP904020P', 'UP905020R', 'UP1004018P', 'UP1005025R', 'UP1205040P', 'UP1206535R', 'UP1209040P', 'UP1405020R', 'UP1406540P', 'UP1506525R', 'UP2007025P', 'UP2009040R']) {
      expect(codes, code).toContain(code)
    }
    // Rows of the tables, as printed.
    expect(uprightModel('UP1206535R')).toMatchObject({ a: 120, d: 98.5, b: 66.5, c: 69, th: 3.5 })
    expect(uprightModel('UP1206535P')).toMatchObject({ d: 92.5 })
    expect(uprightModel('UP1506540R')).toMatchObject({ a: 150, d: 98, b: 66.5, c: 98, th: 4 })
    expect(uprightModel('UP2009035P')).toMatchObject({ a: 200, d: 117.5, b: 91.5, c: 149, th: 3.5 })
  })

  it('fills what a part does not say and keeps nothing else', () => {
    const p = uprightParams({ ...uprightModel('UP1005025R')!, length: 4500 })
    expect(Object.keys(p).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'flange', 'grooveDepth', 'h', 'holePitch', 'insideRadius', 'j', 'k', 'legHoleDia', 'length', 'r', 'sideHoleDia', 'slotPitch', 'th'])
    expect(p).toMatchObject({ e: 15, length: 4500, insideRadius: 3.5, grooveDepth: 8, j: 25.75, h: 68 })
    expect(uprightProblem(p)).toBeNull()
  })

  it('names what cannot be drawn', () => {
    const p = uprightParams(uprightModel('UP1005025R')!)
    expect(uprightProblem({ ...p, th: 0 })).toMatch(/Thickness/)
    expect(uprightProblem({ ...p, c: 96 })).toMatch(/C is too wide/)
    expect(uprightProblem({ ...p, d: 50 })).toMatch(/D must be more than B/)
    expect(uprightProblem({ ...p, j: 60 })).toMatch(/J is between/)
    expect(uprightProblem({ ...p, h: 40 })).toMatch(/H is between/)
    expect(uprightProblem({ ...p, a: Number.NaN })).toMatch(/A must be/)
  })

  it('starts a part with the drawing’s dimensions and tolerances', () => {
    const flanged = standardDimensions(uprightParams(uprightModel('UP1005025R')!))
    expect(flanged.map((d) => d.feature)).toEqual(['A', 'B', 'C', 'D', 'TH', 'E', 'G', 'HP', 'SP', 'L'])
    expect(standardDimensions(uprightParams(uprightModel('UP1005025P')!)).some((d) => d.feature === 'E')).toBe(false)
    // Note 3d: ±1.5 up to 5 m, ±2.5 above.
    expect(standardDimensions(uprightParams({ ...uprightModel('UP1005025R')!, length: 6000 })).find((d) => d.feature === 'L')).toMatchObject({ nominal: 6000, tolPlus: 2.5, tolMinus: 2.5 })
    expect(UPRIGHT_FEATURE_INFO.map((f) => f.id)).toEqual([...UPRIGHT_FEATURES])
  })

  it('places a dimension by the name the factory gives it, and leaves an unsure one unplaced', () => {
    const cases: [string, string | null][] = [
      ['A', 'A'], ['b', 'B'], ['Dim C', 'C'], ['D (height)', 'D'], ['TH', 'TH'], ['Thickness', 'TH'], ['السمك', 'TH'], ['Width', 'A'], ['العرض', 'A'],
      ['Total height', 'D'], ['Side height', 'B'], ['Length', 'L'], ['الطول', 'L'], ['Hole pitch', 'HP'], ['Slot pitch', 'SP'], ['Return flange', 'E'],
      ['Angle', 'ANG'], ['Groove depth', 'G'], ['Opening', 'C'], ['Twist', null], ['Straightness', null], ['', null], ['Camber', null],
    ]
    for (const [name, feature] of cases) expect(guessFeature(name), name).toBe(feature)
  })
})

describe('§30 a piece’s readings', () => {
  const spec = { nominal: 100, tolPlus: 1, tolMinus: 0.5 }
  it('judges a reading by the inspection’s rule and gives its limits', () => {
    expect(readingStatus({ ...spec, actual: 100.2 })).toBe('Pass')
    expect(readingStatus({ ...spec, actual: 101 })).toBe('Warning')
    expect(readingStatus({ ...spec, actual: 99.4 })).toBe('Fail')
    expect(readingStatus({ ...spec, actual: null })).toBe('Pending')
    expect(readingStatus({ ...spec, nominal: null, actual: 5 })).toBe('Pending')
    expect(readingLimits(spec)).toEqual({ min: 99.5, max: 101 })
    expect(readingLimits({ ...spec, nominal: null })).toBeNull()
  })

  it('fails a piece on one reading out, passes it when all are measured and none is out', () => {
    const r = (actual: number | null, status: 'Pass' | 'Fail' | 'Warning' | 'Pending') => ({ actual, status })
    expect(threeDResult([])).toBe('Incomplete')
    expect(threeDResult([r(1, 'Pass'), r(null, 'Pending')])).toBe('Incomplete')
    expect(threeDResult([r(1, 'Fail'), r(null, 'Pending')])).toBe('Fail')
    expect(threeDResult([r(1, 'Pass'), r(2, 'Warning')])).toBe('Pass')
    // Measured with no nominal to judge it against: measured all the same.
    expect(threeDResult([r(1, 'Pass'), r(2, 'Pending')])).toBe('Pass')
  })

  it('moves to the next dimension still to measure, going round', () => {
    const at = (...actuals: (number | null)[]) => actuals.map((actual) => ({ actual }))
    expect(nextUnmeasured(at(1, null, null), 0)).toBe(1)
    expect(nextUnmeasured(at(null, 1, 1), 2)).toBe(0)
    expect(nextUnmeasured(at(null, 1, null), 2)).toBe(0)
    expect(nextUnmeasured(at(1, 1), 0)).toBe(-1)
  })

  it('has its permissions in the catalog', () => {
    for (const p of ['view-3d', 'record-3d', 'manage-3d-setup']) expect(PERMISSION_IDS).toContain(p)
  })
})

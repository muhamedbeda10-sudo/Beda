import { describe, expect, it } from 'vitest'
import { UPRIGHT_FEATURES, UPRIGHT_MODELS, uprightModel, uprightParams, uprightProblem } from '@qc/shared/threeD'
import { featureAnnotation, rowPositions, runHoles, shownLength, uprightOutline, uprightPieces, type P2, type Run } from './uprightGeometry'

const box = (points: readonly P2[]) => ({
  minX: Math.min(...points.map((p) => p[0])), maxX: Math.max(...points.map((p) => p[0])),
  minY: Math.min(...points.map((p) => p[1])), maxY: Math.max(...points.map((p) => p[1])),
})
/** The gap at height y between the two legs: the nearest metal either side of the middle line. */
const openingAt = (outline: readonly P2[], y: number) => {
  const xs: number[] = []
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]
    const b = outline[(i + 1) % outline.length]
    if ((a[1] - y) * (b[1] - y) < 0) xs.push(a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]))
  }
  return Math.min(...xs.filter((x) => x > 0)) - Math.max(...xs.filter((x) => x < 0))
}

describe('§30 the upright’s section', () => {
  it('draws every standard profile of the drawing to its A, D and C, symmetric and one piece', () => {
    expect(UPRIGHT_MODELS).toHaveLength(74)
    for (const model of UPRIGHT_MODELS) {
      const p = uprightParams(model)
      expect(uprightProblem(p), model.code).toBeNull()
      const outline = uprightOutline(p, 12)
      const b = box(outline)
      const width = model.flange ? Math.max(model.a, model.c + 2 * p.e) : model.a
      expect(b.maxX - b.minX, model.code).toBeCloseTo(width, 6)
      expect(b.minX, model.code).toBeCloseTo(-b.maxX, 6)
      expect(b.minY, model.code).toBeCloseTo(0, 6)
      expect(b.maxY, model.code).toBeCloseTo(model.d, 6)
      expect(openingAt(outline, (model.b + model.d) / 2), model.code).toBeCloseTo(model.c, 6)
      // The pieces follow one another without a gap.
      const pieces = uprightPieces(p)
      const end = (i: number): P2 => {
        const piece = pieces[i]
        return piece.kind === 'run' ? piece.to : [piece.centre[0] + piece.radius * Math.cos(piece.a1), piece.centre[1] + piece.radius * Math.sin(piece.a1)]
      }
      const start = (i: number): P2 => {
        const piece = pieces[i]
        return piece.kind === 'run' ? piece.from : [piece.centre[0] + piece.radius * Math.cos(piece.a0), piece.centre[1] + piece.radius * Math.sin(piece.a0)]
      }
      for (let i = 1; i < pieces.length; i++) expect(Math.hypot(end(i - 1)[0] - start(i)[0], end(i - 1)[1] - start(i)[1]), `${model.code} piece ${i}`).toBeLessThan(1e-6)
    }
  })

  it('reads the tables: the legs 22 in from the sides, the flanged profile 6 higher', () => {
    expect(uprightModel('up904018r')).toMatchObject({ a: 90, b: 41.5, c: 42.5, d: 75.3, th: 1.75, flange: true })
    expect(uprightModel('UP1005025P')).toMatchObject({ a: 100, b: 51.5, c: 51, d: 78.5, th: 2.5, flange: false })
    expect(uprightModel('UP1209035R')).toMatchObject({ a: 120, b: 91.5, c: 69, d: 123.5, th: 3.5 })
    expect(uprightModel('UP2007025P')).toMatchObject({ a: 200, b: 71.5, c: 151, d: 98.5, th: 2.5 })
    expect(uprightModel('UP999')).toBeUndefined()
  })

  it('bends at the inside radius and keeps the thickness', () => {
    const p = uprightParams(uprightModel('UP1005025R')!)
    const bends = uprightPieces(p).flatMap((x) => (x.kind === 'bend' ? [x] : []))
    // Two for each of the legs' tops, shoulders, sides and web corners, and the groove's four.
    expect(bends).toHaveLength(12)
    for (const b of bends.filter((x) => Math.abs(Math.abs(x.a1 - x.a0) - Math.PI / 2) < 1e-9)) expect(b.radius).toBeCloseTo(3.5 + 1.25, 6)
  })

  it('draws a web with no groove, a groove with no flat, and a profile without its flange', () => {
    const base = uprightParams(uprightModel('UP1005025P')!)
    for (const p of [{ ...base, grooveDepth: 0 }, { ...base, r: 0 }, base]) {
      expect(uprightProblem(p)).toBeNull()
      const b = box(uprightOutline(p, 12))
      expect([b.maxX - b.minX, b.maxY]).toEqual([expect.closeTo(100, 6), expect.closeTo(78.5, 6)])
    }
    const flat = uprightPieces({ ...base, grooveDepth: 0 }).filter((x): x is Run => x.kind === 'run' && x.tag === 'web')
    expect(flat).toHaveLength(1)
    // One run, both rows of slots.
    expect(new Set(runHoles({ ...base, grooveDepth: 0 }, flat[0], 300).map((h) => h.v.toFixed(3))).size).toBe(2)
  })
})

describe('§30 the upright’s holes and dimensions', () => {
  const p = uprightParams(uprightModel('UP1005025R')!)
  it('shows a few pitches of the length, never more than the part', () => {
    expect(shownLength(p)).toBe(300)
    expect(shownLength({ ...p, length: 120 })).toBe(120)
    expect(rowPositions(50, 300)).toEqual([25, 75, 125, 175, 225, 275])
  })

  it('puts slots on the web at K from each side and round holes on the sides at J and the legs at H', () => {
    const runs = uprightPieces(p).filter((x): x is Run => x.kind === 'run')
    const where = (run: Run, v: number): P2 => {
      const l = Math.hypot(run.to[0] - run.from[0], run.to[1] - run.from[1])
      return [run.from[0] + ((run.to[0] - run.from[0]) * v) / l, run.from[1] + ((run.to[1] - run.from[1]) * v) / l]
    }
    for (const run of runs) {
      const holes = runHoles(p, run, 300)
      if (run.tag === 'web') expect(Math.abs(where(run, holes[0].v)[0])).toBeCloseTo(p.a / 2 - p.k, 6)
      else if (run.tag === 'side') expect(where(run, holes[0].v)[1]).toBeCloseTo(p.j, 6)
      else if (run.tag === 'leg') expect(where(run, holes[0].v)[1]).toBeCloseTo(p.h, 6)
      else expect(holes).toEqual([])
      if (holes.length) expect(holes).toHaveLength(6)
    }
    // A hole that would cut into a bend is left out.
    expect(runHoles({ ...p, j: 3 }, runs.find((r) => r.tag === 'side')!, 300)).toEqual([])
  })

  it('draws each dimension across what it measures', () => {
    const measured = (f: (typeof UPRIGHT_FEATURES)[number]) => {
      const a = featureAnnotation(f, p)!
      const [q1, q2] = a.lines.at(-1)!
      return Math.hypot(q2[0] - q1[0], q2[1] - q1[1], q2[2] - q1[2])
    }
    expect(measured('A')).toBeCloseTo(100, 6)
    expect(measured('B')).toBeCloseTo(51.5, 6)
    expect(measured('C')).toBeCloseTo(51, 6)
    expect(measured('D')).toBeCloseTo(84.5, 6)
    expect(measured('TH')).toBeCloseTo(2.5, 6)
    expect(measured('E')).toBeCloseTo(15, 6)
    expect(measured('S')).toBeCloseTo(22, 6)
    expect(measured('G')).toBeCloseTo(8, 6)
    expect(measured('HP')).toBeCloseTo(50, 6)
    expect(measured('SP')).toBeCloseTo(50, 6)
    expect(measured('L')).toBeCloseTo(300, 6)
    for (const f of UPRIGHT_FEATURES) expect(featureAnnotation(f, p), f).not.toBeNull()
    expect(featureAnnotation('E', { ...p, flange: false })).toBeNull()
  })
})

// ============================================================================
// §30 — the APR upright (drawing H/B-1223) as geometry, in plain numbers: no
// drawing library here, so it is tested as arithmetic.
//
//   X across the web, Y up from the web's outer face, Z along the length; the
//   section is symmetric about X = 0, and the end the dimensions sit on is at
//   Z = shown length.
//
// The section is its centreline — straight runs joined by bends of the inside
// radius — given thickness on both sides. Each straight run is a plate (so it
// can carry real holes), each bend a piece of a ring.
// ============================================================================

import type { UprightFeature, UprightParams } from '@qc/shared/threeD'

export type P2 = readonly [x: number, y: number]
export type P3 = readonly [x: number, y: number, z: number]

export type RunTag = 'flange' | 'leg' | 'shoulder' | 'side' | 'web' | 'groove' | 'groove-flat'

/** A straight run of the centreline, between the bends at its ends. */
export interface Run {
  kind: 'run'
  tag: RunTag
  /** −1 on the left half, 1 on the right, 0 across the middle. */
  half: -1 | 0 | 1
  from: P2
  to: P2
}

/** A bend: the centreline's arc about `centre`, from angle `a0` to `a1` (radians, counter-clockwise positive). */
export interface Bend {
  kind: 'bend'
  centre: P2
  radius: number
  a0: number
  a1: number
}

export type Piece = Run | Bend

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]]
const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]]
const mul = (a: P2, k: number): P2 => [a[0] * k, a[1] * k]
const len = (a: P2) => Math.hypot(a[0], a[1])
const unit = (a: P2): P2 => mul(a, 1 / (len(a) || 1))
/** The normal to the left of a direction. */
export const leftOf = (d: P2): P2 => [-d[1], d[0]]

/** How far the groove's flat rises above the web's centreline; 0 when the web is flat. */
const grooveRise = (p: UprightParams) => (p.grooveDepth - p.th >= 0.5 ? p.grooveDepth - p.th : 0)

/** The centreline's corners from the left tip to the right, and the run between each two, named. */
export function uprightCorners(p: UprightParams): { points: P2[]; tags: { tag: RunTag; half: -1 | 0 | 1 }[] } {
  const h = p.th / 2
  const g = grooveRise(p)
  // The right half from the middle outwards: each corner with the run that leads to it.
  const right: { at: P2; tag: RunTag }[] = []
  // A groove with no flat comes to a peak on the middle line: one corner, shared by the halves.
  let peak: P2 | null = null
  if (g > 0) {
    if (p.r > 0.01) right.push({ at: [p.r / 2, h + g], tag: 'groove-flat' })
    else peak = [0, h + g]
    right.push({ at: [p.r / 2 + g, h], tag: 'groove' })
  }
  right.push({ at: [p.a / 2 - h, h], tag: 'web' })
  right.push({ at: [p.a / 2 - h, p.b - h], tag: 'side' })
  right.push({ at: [p.c / 2 + h, p.b - h], tag: 'shoulder' })
  right.push({ at: [p.c / 2 + h, p.flange ? p.d - h : p.d], tag: 'leg' })
  if (p.flange) right.push({ at: [p.c / 2 + p.e, p.d - h], tag: 'flange' })

  const points: P2[] = []
  const tags: { tag: RunTag; half: -1 | 0 | 1 }[] = []
  for (let i = right.length - 1; i >= 0; i--) {
    points.push([-right[i].at[0], right[i].at[1]])
    if (i > 0) tags.push({ tag: right[i].tag, half: -1 })
  }
  if (peak) {
    tags.push({ tag: right[0].tag, half: -1 })
    points.push(peak)
    tags.push({ tag: right[0].tag, half: 1 })
  } else {
    // Across the middle: the groove's flat, or a web with no groove.
    tags.push({ tag: right[0].tag, half: 0 })
  }
  for (let i = 0; i < right.length; i++) {
    points.push(right[i].at)
    if (i > 0) tags.push({ tag: right[i].tag, half: 1 })
  }
  return { points, tags }
}

/** The section's centreline as runs and bends, the corners rounded to the inside radius (less where a run is too short for it). */
export function uprightPieces(p: UprightParams): Piece[] {
  const { points, tags } = uprightCorners(p)
  const wanted = p.insideRadius + p.th / 2
  // How much of each run its two bends take.
  const cut: number[] = points.map(() => 0)
  const bends: (Bend | null)[] = points.map(() => null)
  for (let i = 1; i < points.length - 1; i++) {
    const din = unit(sub(points[i], points[i - 1]))
    const dout = unit(sub(points[i + 1], points[i]))
    const cross = din[0] * dout[1] - din[1] * dout[0]
    const turn = Math.atan2(cross, din[0] * dout[0] + din[1] * dout[1])
    if (Math.abs(turn) < 1e-6) continue
    const half = Math.tan(Math.abs(turn) / 2)
    const room = 0.48 * Math.min(len(sub(points[i], points[i - 1])), len(sub(points[i + 1], points[i])))
    const t = Math.min(wanted * half, room)
    const radius = t / half
    if (radius < 0.05) continue
    cut[i] = t
    const side = Math.sign(turn)
    const start = sub(points[i], mul(din, t))
    const centre = add(start, mul(leftOf(din), side * radius))
    const a0 = Math.atan2(start[1] - centre[1], start[0] - centre[0])
    bends[i] = { kind: 'bend', centre, radius, a0, a1: a0 + turn }
  }
  const pieces: Piece[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const d = unit(sub(points[i + 1], points[i]))
    const from = add(points[i], mul(d, cut[i]))
    const to = sub(points[i + 1], mul(d, cut[i + 1]))
    if (len(sub(to, from)) > 1e-6) pieces.push({ kind: 'run', ...tags[i], from, to })
    const bend = bends[i + 1]
    if (bend) pieces.push(bend)
  }
  return pieces
}

/** The section's outline: one closed ring round the metal, for the ends and for checking the sizes. */
export function uprightOutline(p: UprightParams, perBend = 6): P2[] {
  const h = p.th / 2
  const left: P2[] = []
  const right: P2[] = []
  for (const piece of uprightPieces(p)) {
    if (piece.kind === 'run') {
      const n = leftOf(unit(sub(piece.to, piece.from)))
      left.push(add(piece.from, mul(n, h)), add(piece.to, mul(n, h)))
      right.push(sub(piece.from, mul(n, h)), sub(piece.to, mul(n, h)))
    } else {
      const side = Math.sign(piece.a1 - piece.a0)
      for (let s = 0; s <= perBend; s++) {
        const a = piece.a0 + ((piece.a1 - piece.a0) * s) / perBend
        const dir: P2 = [Math.cos(a), Math.sin(a)]
        // Turning left, the centre is on the left: the left face is the inner one.
        left.push(add(piece.centre, mul(dir, piece.radius - side * h)))
        right.push(add(piece.centre, mul(dir, piece.radius + side * h)))
      }
    }
  }
  return [...left, ...right.reverse()]
}

// ---- What is shown of the length, and its holes ---------------------------------------

/** The length of the piece the model shows: a few pitches, never more than the part. */
export function shownLength(p: UprightParams): number {
  const pitch = Math.max(p.holePitch, p.slotPitch)
  const wanted = Math.max(300, Math.round((3 * p.a) / pitch) * pitch)
  return Math.min(p.length, Math.min(wanted, 800))
}

/** Where along Z a row of the given pitch has its holes. */
export function rowPositions(pitch: number, length: number): number[] {
  const out: number[] = []
  for (let z = pitch / 2; z <= length - pitch / 2 + 1e-6; z += pitch) out.push(Number(z.toFixed(4)))
  return out
}

/** The web's slot (the drawing's front hole): 20 long, 11.8 wide at the wide end, tapering to 9.2. */
export const SLOT = { length: 20, wide: 11.8, narrow: 9.2, straight: 7, taper: 10 } as const

export interface Hole {
  /** Along the length, and across the run from its `from` end, both to the hole's centre. */
  z: number
  v: number
  shape: 'round' | 'slot'
  diameter: number
}

/** The holes a run carries: slots on the web, round holes on the sides and the legs; none where they would not fit. */
export function runHoles(p: UprightParams, run: Run, length: number): Hole[] {
  const d = unit(sub(run.to, run.from))
  const reach = len(sub(run.to, run.from))
  const at = (point: P2) => (point[0] - run.from[0]) * d[0] + (point[1] - run.from[1]) * d[1]
  const fits = (v: number, across: number) => v - across / 2 >= 1 && v + across / 2 <= reach - 1
  if (run.tag === 'web') {
    if (length < SLOT.length + 4) return []
    // A web with no groove is one run and carries both rows.
    const sides = run.half === 0 ? [-1, 1] : [run.half]
    return sides.flatMap((side) => {
      const v = at([side * (p.a / 2 - p.k), p.th / 2])
      return fits(v, SLOT.wide) ? rowPositions(p.slotPitch, length).map((z): Hole => ({ z, v, shape: 'slot', diameter: SLOT.wide })) : []
    })
  }
  const round = (y: number, diameter: number): Hole[] => {
    const v = at([run.from[0], y])
    return diameter > 0 && fits(v, diameter) ? rowPositions(p.holePitch, length).map((z): Hole => ({ z, v, shape: 'round', diameter })) : []
  }
  if (run.tag === 'side') return round(p.j, p.sideHoleDia)
  if (run.tag === 'leg') return round(p.h, p.legHoleDia)
  return []
}

// ---- Where each dimension is drawn ----------------------------------------------------

export type ViewName = 'iso' | 'front' | 'side' | 'web'

/** A dimension drawn on the model: its lines, its arrowheads, and where its label and its balloon sit. */
export interface Annotation {
  /** Line segments: the extension lines and the dimension line. */
  lines: [P3, P3][]
  /** Arrowheads: the tip and the way it points. */
  arrows: { tip: P3; dir: P3 }[]
  label: P3
  view: ViewName
  /** How close the camera comes: 1 fits the whole model. */
  zoom: number
}

const span = (q1: P3, q2: P3, p1: P3, p2: P3): Pick<Annotation, 'lines' | 'arrows' | 'label'> => {
  const d: P3 = [q2[0] - q1[0], q2[1] - q1[1], q2[2] - q1[2]]
  const l = Math.hypot(...d) || 1
  const u: P3 = [d[0] / l, d[1] / l, d[2] / l]
  const back: P3 = [-u[0], -u[1], -u[2]]
  return {
    lines: [[p1, q1], [p2, q2], [q1, q2]],
    arrows: [{ tip: q1, dir: back }, { tip: q2, dir: u }],
    label: [(q1[0] + q2[0]) / 2, (q1[1] + q2[1]) / 2, (q1[2] + q2[2]) / 2],
  }
}

/** The annotation of a feature on these sizes; null where the profile has no such place (E without a flange). */
export function featureAnnotation(feature: UprightFeature, p: UprightParams): Annotation | null {
  const z = shownLength(p)
  const hw = p.a / 2
  const m = Math.max(9, Math.max(p.a, p.d) * 0.11)
  const legOuter = p.c / 2 + p.th
  const at = (x: number, y: number, zz = z): P3 => [x, y, zz]
  switch (feature) {
    case 'A':
      return { ...span(at(-hw, -1.7 * m), at(hw, -1.7 * m), at(-hw, 0), at(hw, 0)), view: 'front', zoom: 1 }
    case 'B':
      return { ...span(at(hw + 1.3 * m, 0), at(hw + 1.3 * m, p.b), at(hw, 0), at(hw, p.b)), view: 'front', zoom: 1 }
    case 'C':
      return { ...span(at(-p.c / 2, p.d + 1.5 * m), at(p.c / 2, p.d + 1.5 * m), at(-p.c / 2, p.d), at(p.c / 2, p.d)), view: 'front', zoom: 1 }
    case 'D': {
      const top = p.flange ? -(p.c / 2 + p.e) : -legOuter
      return { ...span(at(-hw - 1.6 * m, 0), at(-hw - 1.6 * m, p.d), at(-hw, 0), at(top, p.d)), view: 'front', zoom: 1 }
    }
    case 'TH': {
      const y = p.b * 0.55
      const s = span(at(-hw, y), at(-hw + p.th, y), at(-hw, y), at(-hw + p.th, y))
      // Too small to hold its own label: the label stands outside, on a leader.
      return { lines: [[at(-hw - 1.2 * m, y), at(-hw, y)], [at(-hw, y), at(-hw + p.th, y)]], arrows: s.arrows, label: at(-hw - 1.2 * m, y), view: 'front', zoom: 1.5 }
    }
    case 'E':
      if (!p.flange) return null
      return { ...span(at(p.c / 2, p.d + 0.7 * m), at(p.c / 2 + p.e, p.d + 0.7 * m), at(p.c / 2, p.d), at(p.c / 2 + p.e, p.d)), view: 'front', zoom: 1.3 }
    case 'S':
      return { ...span(at(-hw, p.b + 0.7 * m), at(-legOuter, p.b + 0.7 * m), at(-hw, p.b), at(-legOuter, p.b)), view: 'front', zoom: 1.3 }
    case 'G': {
      const x = p.r / 2 + grooveRise(p) + 0.5 * m
      return { ...span(at(x, 0), at(x, p.grooveDepth), at(x - 0.3 * m, 0), at(0, p.grooveDepth)), view: 'front', zoom: 1.5 }
    }
    case 'R': {
      const y = p.grooveDepth + 0.7 * m
      return { ...span(at(-p.r / 2, y), at(p.r / 2, y), at(-p.r / 2, p.grooveDepth), at(p.r / 2, p.grooveDepth)), view: 'front', zoom: 1.5 }
    }
    case 'K':
      return { ...span(at(hw - p.k, -0.8 * m), at(hw, -0.8 * m), at(hw - p.k, 0), at(hw, 0)), view: 'front', zoom: 1.2 }
    case 'J':
      return { ...span(at(hw + 0.6 * m, 0), at(hw + 0.6 * m, p.j), at(hw, 0), at(hw, p.j)), view: 'front', zoom: 1.2 }
    case 'H':
      return { ...span(at(hw + 2 * m, 0), at(hw + 2 * m, p.h), at(hw, 0), at(legOuter, p.h)), view: 'front', zoom: 1 }
    case 'HP': {
      const [z1, z2] = middlePair(rowPositions(p.holePitch, z), p.holePitch, z)
      const y = -0.9 * m
      return { ...span([hw, y, z1], [hw, y, z2], [hw, p.j, z1], [hw, p.j, z2]), view: 'side', zoom: 1 }
    }
    case 'SP': {
      const [z1, z2] = middlePair(rowPositions(p.slotPitch, z), p.slotPitch, z)
      const x = hw + 0.9 * m
      return { ...span([x, 0, z1], [x, 0, z2], [hw - p.k, 0, z1], [hw - p.k, 0, z2]), view: 'web', zoom: 1 }
    }
    case 'L': {
      const x = -hw - 1.2 * m
      return { ...span([x, 0, 0], [x, 0, z], [-hw, 0, 0], [-hw, 0, z]), view: 'iso', zoom: 1 }
    }
    case 'ANG': {
      // The corner of the web and the side, inside: a quarter arc between them.
      const c: P2 = [hw - p.th, p.th]
      const r = Math.min(1.1 * m, p.b * 0.4)
      const lines: [P3, P3][] = []
      const steps = 10
      for (let s = 0; s < steps; s++) {
        const a0 = Math.PI / 2 + (Math.PI / 2) * (s / steps)
        const a1 = Math.PI / 2 + (Math.PI / 2) * ((s + 1) / steps)
        lines.push([at(c[0] + r * Math.cos(a0), c[1] + r * Math.sin(a0)), at(c[0] + r * Math.cos(a1), c[1] + r * Math.sin(a1))])
      }
      const k = Math.SQRT1_2
      return { lines, arrows: [{ tip: at(c[0], c[1] + r), dir: [1, 0, 0] }, { tip: at(c[0] - r, c[1]), dir: [0, -1, 0] }], label: at(c[0] - r * k - 0.25 * m, c[1] + r * k + 0.25 * m), view: 'front', zoom: 1.4 }
    }
  }
}

/** Two neighbouring holes near the middle of the shown piece; a pitch about the middle when the piece holds fewer than two. */
function middlePair(positions: number[], pitch: number, length: number): [number, number] {
  if (positions.length < 2) return [Math.max(0, length / 2 - pitch / 2), Math.min(length, length / 2 + pitch / 2)]
  const i = Math.max(0, Math.floor(positions.length / 2) - 1)
  return [positions[i], positions[i + 1]]
}

/** The box round the model and its annotations' room, for the camera. */
export function uprightBounds(p: UprightParams): { min: P3; max: P3 } {
  const z = shownLength(p)
  const reach = p.flange ? Math.max(p.a / 2, p.c / 2 + p.e) : p.a / 2
  return { min: [-reach, 0, 0], max: [reach, p.d, z] }
}

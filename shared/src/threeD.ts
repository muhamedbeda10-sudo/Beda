// ============================================================================
// §30 — 3D, a trial. A part is defined once as a 3D model with its dimensions
// placed on it (name, nominal, tolerance); a technician then opens the part,
// picks a dimension from the list beside the model — the model turns to it and
// shows where it is measured and its nominal — and types the actual, judged
// against the tolerance by the same rule as an inspection's dimensions
// (rules.ts: dimensionStatus).
//
// The model is drawn from a template's parameters, not from an uploaded file.
// The first template is the APR upright of drawing H/B-1223 (Rev. G): its
// section from A, B, C, D and the thickness, with or without the return
// flange, and the standard profiles of the drawing's tables.
//
// The module writes only its own tables (three_d_*); the item dimensions in
// Configuration are read when a part takes its dimension names from an item.
// ============================================================================

import type { DimensionStatus } from './types'
import { dimensionStatus } from './rules'

export type ThreeDTemplate = 'upright'

export const THREE_D_TEMPLATES: readonly { id: ThreeDTemplate; name: string; drawing: string }[] = [
  { id: 'upright', name: 'APR upright profile', drawing: 'H/B-1223 Rev. G' },
]

/** The upright's section and what is shown of its length, in mm (drawing H/B-1223). */
export interface UprightParams {
  /** Overall width of the web. */
  a: number
  /** Height of the side, from the web's face to the shoulder's. */
  b: number
  /** The opening between the two legs. */
  c: number
  /** Overall height. */
  d: number
  /** Thickness. */
  th: number
  /** With the return flange (models …R) or without (…P). */
  flange: boolean
  /** The return flange's length, from the leg's inner face; used when `flange`. */
  e: number
  /** The piece's length: the nominal of L. The model shows a short piece of it. */
  length: number
  /** The groove in the middle of the web: its flat's width and its depth. */
  r: number
  grooveDepth: number
  /** Inside bend radius (note 4 of the drawing). */
  insideRadius: number
  /** The slots on the web: the row's distance from the side, and their pitch. */
  k: number
  slotPitch: number
  /** The round holes: the side row's height (J), the legs' row's height (H), their pitch and diameters. */
  j: number
  h: number
  holePitch: number
  sideHoleDia: number
  legHoleDia: number
}

/** What a part must say; the rest follows from it (uprightParams). */
export type UprightInput = Pick<UprightParams, 'a' | 'b' | 'c' | 'd' | 'th' | 'flange'> & Partial<UprightParams>

/** The whole set of parameters of an upright, the unsaid ones as the drawing has them; nothing else of `input` is kept. */
export function uprightParams(input: UprightInput): UprightParams {
  const { a, b, c, d, th, flange } = input
  return {
    a, b, c, d, th, flange,
    e: input.e ?? 15,
    length: input.length ?? 3000,
    r: input.r ?? 8,
    grooveDepth: input.grooveDepth ?? 8,
    insideRadius: input.insideRadius ?? 3.5,
    k: input.k ?? round(Math.min(20, a / 4.5)),
    slotPitch: input.slotPitch ?? 50,
    j: input.j ?? round(b / 2),
    h: input.h ?? round((b + d) / 2),
    holePitch: input.holePitch ?? 50,
    sideHoleDia: input.sideHoleDia ?? 11,
    legHoleDia: input.legHoleDia ?? 9,
  }
}

const round = (x: number, decimals = 2) => Number(x.toFixed(decimals))

/**
 * Why a set of parameters cannot be drawn, or null. The section must close:
 * the legs stand on shoulders inside the sides, above the side and below the
 * top, and the groove fits in the web.
 */
export function uprightProblem(p: UprightParams): string | null {
  const numbers: [string, number][] = [['A', p.a], ['B', p.b], ['C', p.c], ['D', p.d], ['Thickness', p.th], ['Length', p.length]]
  for (const [name, v] of numbers) if (!Number.isFinite(v) || v <= 0) return `${name} must be more than zero.`
  if (p.th > 12) return 'The thickness is at most 12 mm.'
  if (p.a > 1000 || p.d > 1000) return 'A and D are at most 1000 mm.'
  if (p.length > 20000) return 'The length is at most 20000 mm.'
  const shoulder = (p.a - p.c - 2 * p.th) / 2
  if (shoulder < p.th) return 'C is too wide for A: the legs must stand inside the sides (A − C − 2 × thickness, halved, is the shoulder).'
  if (p.b < 4 * p.th) return 'B is too small for this thickness.'
  if (p.d < p.b + 3 * p.th) return 'D must be more than B: the legs rise above the shoulders.'
  if (p.c < 4 * p.th) return 'C is too small for this thickness.'
  if (p.flange && (!Number.isFinite(p.e) || p.e < 2 * p.th || p.e > shoulder + p.th + 60)) return 'The return flange E is out of range.'
  if (!(p.grooveDepth >= 0) || p.grooveDepth > p.b / 2) return 'The groove is too deep.'
  if (!(p.r >= 0) || p.r + 2 * p.grooveDepth > p.a - 6 * p.th) return 'The groove is too wide for A.'
  if (!(p.insideRadius >= 0) || p.insideRadius > 20) return 'The inside radius is out of range.'
  for (const [name, v] of [['The hole pitch', p.holePitch], ['The slot pitch', p.slotPitch]] as const) if (!(v >= 20) || v > 1000) return `${name} is between 20 and 1000 mm.`
  for (const [name, v] of [['The side holes’ diameter', p.sideHoleDia], ['The legs’ holes’ diameter', p.legHoleDia]] as const) if (!(v >= 0) || v > 40) return `${name} is at most 40 mm.`
  if (!(p.k > 0) || p.k > p.a / 2) return 'K is between the side and the middle of the web.'
  if (!(p.j > 0) || p.j >= p.b) return 'J is between the web and the shoulder.'
  if (!(p.h > p.b) || p.h >= p.d) return 'H is between the shoulder and the top.'
  return null
}

// ---- The standard profiles of the drawing's tables ---------------------------------

export interface UprightModel {
  /** UP1005025R: the width, the side, the thickness, R with the return flange or P without. */
  code: string
  a: number
  b: number
  c: number
  d: number
  th: number
  flange: boolean
}

/** Each width with its sides and their thicknesses, as the tables list them. */
const FAMILIES: readonly [a: number, b: number, th: readonly number[]][] = [
  [90, 41.5, [1.75, 2]],
  [90, 51.5, [2]],
  [100, 41.5, [1.75, 2]],
  [100, 51.5, [2, 2.5]],
  [120, 51.5, [2, 2.5, 3, 3.5, 4]],
  [120, 66.5, [3, 3.5, 4]],
  [120, 91.5, [3, 3.5, 4]],
  [140, 51.5, [2, 2.5, 3, 3.5, 4]],
  [140, 66.5, [3, 3.5, 4]],
  [150, 66.5, [2.5, 3, 3.5, 4]],
  [200, 71.5, [2.5, 3, 3.5, 4]],
  [200, 91.5, [3, 3.5, 4]],
]

/**
 * The tables' rule, which every row of them follows: the legs stand 22 mm in
 * from the sides (C = A − 44 − 2 × thickness), the profile with the return
 * flange is B + 35.5 − thickness high, and the one without it 6 mm lower.
 */
export const UPRIGHT_MODELS: readonly UprightModel[] = FAMILIES.flatMap(([a, b, ths]) =>
  ths.flatMap((th) =>
    [true, false].map((flange): UprightModel => {
      const high = b + 35.5 - th
      const code = `UP${a}${Math.round(b - 1.5)}${th === 1.75 ? '18' : String(Math.round(th * 10))}${flange ? 'R' : 'P'}`
      return { code, a, b, c: a - 44 - 2 * th, d: round(flange ? high : high - 6, 1), th, flange }
    }),
  ),
)

export const uprightModel = (code: string | null | undefined): UprightModel | undefined => {
  const wanted = (code ?? '').trim().toUpperCase()
  return wanted ? UPRIGHT_MODELS.find((m) => m.code === wanted) : undefined
}

// ---- Where a dimension sits on the model -------------------------------------------

/** A place on the upright where a dimension is measured: the letters are the drawing's. */
export const UPRIGHT_FEATURES = ['A', 'B', 'C', 'D', 'TH', 'E', 'S', 'G', 'R', 'K', 'J', 'H', 'HP', 'SP', 'L', 'ANG'] as const
export type UprightFeature = (typeof UPRIGHT_FEATURES)[number]
/** A template's features; one template for now. */
export type ThreeDFeature = UprightFeature

export interface FeatureInfo {
  id: UprightFeature
  /** As the list names it when a part starts from the drawing. */
  name: string
  /** What it is, in a few words, for the person placing a dimension. */
  help: string
  unit: string
  /** The drawing's tolerance. */
  tolPlus: number
  tolMinus: number
  /** The nominal of these parameters; null when the drawing gives none. */
  nominal: (p: UprightParams) => number | null
  /** In the list a new part starts with. */
  standard: boolean
  /** Only on the profile with the return flange. */
  flangeOnly?: boolean
}

export const UPRIGHT_FEATURE_INFO: readonly FeatureInfo[] = [
  { id: 'A', name: 'A', help: 'Overall width of the web', unit: 'mm', tolPlus: 1, tolMinus: 1, nominal: (p) => p.a, standard: true },
  { id: 'B', name: 'B', help: 'Height of the side', unit: 'mm', tolPlus: 1, tolMinus: 0.5, nominal: (p) => p.b, standard: true },
  { id: 'C', name: 'C', help: 'Opening between the legs', unit: 'mm', tolPlus: 1.5, tolMinus: 0.5, nominal: (p) => p.c, standard: true },
  { id: 'D', name: 'D', help: 'Overall height', unit: 'mm', tolPlus: 1.5, tolMinus: 1.5, nominal: (p) => p.d, standard: true },
  { id: 'TH', name: 'Thickness', help: 'Thickness of the strip', unit: 'mm', tolPlus: 0.15, tolMinus: 0.15, nominal: (p) => p.th, standard: true },
  { id: 'E', name: 'E', help: 'Return flange (15 ÷ 20)', unit: 'mm', tolPlus: 5, tolMinus: 0, nominal: (p) => p.e, standard: true, flangeOnly: true },
  { id: 'S', name: 'Shoulder', help: 'From the side to the leg (22)', unit: 'mm', tolPlus: 1, tolMinus: 1, nominal: (p) => round((p.a - p.c - 2 * p.th) / 2), standard: false },
  { id: 'G', name: 'Groove depth', help: 'Depth of the web’s groove (8)', unit: 'mm', tolPlus: 1, tolMinus: 1, nominal: (p) => p.grooveDepth, standard: true },
  { id: 'R', name: 'R', help: 'Width of the groove’s flat', unit: 'mm', tolPlus: 1, tolMinus: 1, nominal: (p) => p.r, standard: false },
  { id: 'K', name: 'K', help: 'Slot row, from the side', unit: 'mm', tolPlus: 0.5, tolMinus: 0.5, nominal: (p) => p.k, standard: false },
  { id: 'J', name: 'J', help: 'Side hole row, from the web', unit: 'mm', tolPlus: 0.5, tolMinus: 0.5, nominal: (p) => p.j, standard: false },
  { id: 'H', name: 'H', help: 'Leg hole row, from the web', unit: 'mm', tolPlus: 0.5, tolMinus: 0.5, nominal: (p) => p.h, standard: false },
  { id: 'HP', name: 'Hole pitch', help: 'Between two round holes', unit: 'mm', tolPlus: 0.5, tolMinus: 0.5, nominal: (p) => p.holePitch, standard: true },
  { id: 'SP', name: 'Slot pitch', help: 'Between two slots of the web', unit: 'mm', tolPlus: 0.1, tolMinus: 0.1, nominal: (p) => p.slotPitch, standard: true },
  // Note 3d of the drawing: ±1.5 up to 5 m, ±2.5 above.
  { id: 'L', name: 'Length', help: 'Length of the piece', unit: 'mm', tolPlus: 1.5, tolMinus: 1.5, nominal: (p) => p.length, standard: true },
  { id: 'ANG', name: 'Angle', help: 'Web to side (90° ±1°)', unit: '°', tolPlus: 1, tolMinus: 1, nominal: () => 90, standard: false },
]

export const isUprightFeature = (v: unknown): v is UprightFeature => typeof v === 'string' && (UPRIGHT_FEATURES as readonly string[]).includes(v)
export const featureInfo = (id: UprightFeature): FeatureInfo => UPRIGHT_FEATURE_INFO.find((f) => f.id === id)!

/** The length's tolerance by the drawing's note 3d. */
export const lengthTolerance = (length: number): number => (length > 5000 ? 2.5 : 1.5)

/** The dimensions a part starts with when it is drawn from the drawing alone. */
export function standardDimensions(p: UprightParams): ThreeDDimensionInput[] {
  return UPRIGHT_FEATURE_INFO.filter((f) => f.standard && (!f.flangeOnly || p.flange)).map((f) => {
    const tol = f.id === 'L' ? lengthTolerance(p.length) : null
    return { name: f.name, feature: f.id, nominal: f.nominal(p), tolPlus: tol ?? f.tolPlus, tolMinus: tol ?? f.tolMinus, unit: f.unit }
  })
}

/**
 * The place on the model a dimension's name most likely means, so the names
 * the factory already uses for an item (Configuration → item dimensions) land
 * on the model without being placed one by one; null when the name says
 * nothing sure, and the person places it.
 */
export function guessFeature(name: string): UprightFeature | null {
  const text = name.trim()
  if (!text) return null
  const lower = text.toLowerCase()
  const exact = UPRIGHT_FEATURES.find((f) => f.toLowerCase() === lower)
  if (exact) return exact
  const has = (...words: string[]) => words.some((w) => lower.includes(w))
  if (has('thick', 'سمك', 'تخانة', 'تخانه')) return 'TH'
  if (has('pitch', 'خطوة', 'خطوه')) return has('slot', 'شق', 'front', 'web') ? 'SP' : 'HP'
  if (has('length', 'طول')) return 'L'
  if (has('angle', 'زاوية', 'زاويه')) return 'ANG'
  if (has('flange', 'lip', 'شفة', 'شفه')) return 'E'
  if (has('groove', 'rib', 'مجرى', 'مجري')) return has('width', 'عرض') ? 'R' : 'G'
  if (has('shoulder', 'كتف')) return 'S'
  if (has('opening', 'فتحة', 'فتحه')) return 'C'
  if (has('width', 'عرض')) return 'A'
  if (has('height', 'ارتفاع')) return has('side', 'جنب') ? 'B' : 'D'
  // A drawing letter standing alone in the name: "Dim A", "A (web)", "B=51.5".
  const letter = /(?:^|[^a-z])(th|[abcdehjkr])(?:[^a-z]|$)/i.exec(text)
  if (letter) return letter[1].toUpperCase() as UprightFeature
  return null
}

// ---- Parts -------------------------------------------------------------------------

export interface ThreeDDimensionInput {
  /** Kept when a saved dimension is changed; absent for a new one. */
  id?: string
  name: string
  /** Where it sits on the model; null when it is not a place on it (straightness, twist…). */
  feature: ThreeDFeature | null
  /** Null where there is no specification: a reading is then recorded but never judged. */
  nominal: number | null
  tolPlus: number
  tolMinus: number
  unit: string
}

export interface ThreeDDimension extends ThreeDDimensionInput {
  id: string
  sequence: number
}

export interface ThreeDPart {
  id: string
  name: string
  template: ThreeDTemplate
  /** The drawing's standard profile it was started from, or ''. */
  modelCode: string
  /** The item of the order sheet whose dimension names it took, or ''. */
  itemCode: string
  item: string
  drawing: string
  params: UprightParams
  dimensions: ThreeDDimension[]
  /** Pieces measured on it. */
  measurementCount: number
  version: number
  createdAt: string
  createdByName: string
  updatedAt: string | null
  updatedByName: string | null
}

export interface SaveThreeDPartRequest {
  name: string
  template: ThreeDTemplate
  modelCode: string
  itemCode: string
  item: string
  drawing: string
  params: UprightInput
  dimensions: ThreeDDimensionInput[]
  /** The version read, when correcting a saved part. */
  version?: number
}

/** An item of the order sheet with dimensions set in Configuration. */
export interface ThreeDItem {
  itemCode: string
  item: string
  dimensions: number
}

/** One of an item's configured dimensions, as a part takes it. */
export interface ThreeDItemDimension {
  name: string
  sequence: number
  nominal: number | null
  tolPlus: number
  tolMinus: number
  unit: string
}

// ---- Measurements ------------------------------------------------------------------

export type ThreeDResult = 'Pass' | 'Fail' | 'Incomplete'
export type ThreeDMeasurementStatus = 'open' | 'done'

export interface ThreeDReading {
  id: string
  /** The part's dimension it was taken from. */
  dimensionId: string
  name: string
  sequence: number
  feature: ThreeDFeature | null
  nominal: number | null
  tolPlus: number
  tolMinus: number
  unit: string
  actual: number | null
  status: DimensionStatus
  measuredAt: string | null
  measuredByName: string | null
}

/** One piece measured against a part: the list's row. */
export interface ThreeDMeasurementSummary {
  id: string
  partId: string
  partName: string
  orderNumber: string
  pieceLabel: string
  notes: string
  status: ThreeDMeasurementStatus
  result: ThreeDResult
  total: number
  measured: number
  failed: number
  createdAt: string
  createdById: string
  createdByName: string
  completedAt: string | null
  version: number
}

/** The piece with its readings and the part as it was when the piece was started. */
export interface ThreeDMeasurement extends ThreeDMeasurementSummary {
  template: ThreeDTemplate
  params: UprightParams
  readings: ThreeDReading[]
}

export interface StartThreeDMeasurementRequest {
  /** Kept on retries, so a lost response never starts a second piece. */
  submissionId: string
  partId: string
  orderNumber: string
  pieceLabel: string
  notes: string
}

export interface ThreeDMeasurementListQuery {
  q?: string
  partId?: string
  result?: ThreeDResult
  status?: ThreeDMeasurementStatus
  offset?: number
  limit?: number
}

export interface ThreeDMeasurementListResponse {
  measurements: ThreeDMeasurementSummary[]
  total: number
  hasMore: boolean
}

/** A reading's verdict: the inspection's own rule. */
export const readingStatus = (r: Pick<ThreeDReading, 'nominal' | 'tolPlus' | 'tolMinus' | 'actual'>): DimensionStatus => dimensionStatus(r)

/** A piece's verdict: one reading out of tolerance fails it; all measured and none out, it passes. */
export function threeDResult(readings: readonly Pick<ThreeDReading, 'actual' | 'status'>[]): ThreeDResult {
  if (readings.some((r) => r.status === 'Fail')) return 'Fail'
  return readings.length > 0 && readings.every((r) => r.actual !== null) ? 'Pass' : 'Incomplete'
}

/** The limits a reading is judged against, for the technician to read; null without a nominal. */
export function readingLimits(r: Pick<ThreeDReading, 'nominal' | 'tolPlus' | 'tolMinus'>): { min: number; max: number } | null {
  if (r.nominal === null) return null
  return { min: round(r.nominal - Math.abs(r.tolMinus), 4), max: round(r.nominal + Math.abs(r.tolPlus), 4) }
}

/** The next reading still to measure after `fromIndex`, going round; -1 when all are measured. */
export function nextUnmeasured(readings: readonly Pick<ThreeDReading, 'actual'>[], fromIndex: number): number {
  for (let step = 1; step <= readings.length; step++) {
    const i = (fromIndex + step) % readings.length
    if (readings[i].actual === null) return i
  }
  return -1
}

export const THREE_D_MAX_DIMENSIONS = 60

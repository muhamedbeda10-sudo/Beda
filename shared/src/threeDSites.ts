// ============================================================================
// §30 — 3D: the sites. A site is a racking installation drawn in 3D from its
// layout drawing, for the quality team on the site: they walk the model, read
// the drawing's dimensions on it, and pin inspection notes (a note or a defect)
// on the place they concern — each kept with where it is, who wrote it, the
// photos taken of it, and whether it is still open.
//
// The models are part of the code, one layout per site (a new site is drawn
// from its own drawing and added to THREE_D_SITES); the notes are the module's
// own table (three_d_site_notes).
//
// A layout holds what the drawing gives — where the rows stand, the aisles,
// the beam and rail levels, the uprights' heights and splices — in metres, in
// the model's axes: x along the building from its west wall, z across it from
// its north wall, y up from the floor. The components' own sections (upright,
// beam, bracing, base plate, rail) are not on a layout drawing: the model
// draws typical ones, and says so.
// ============================================================================

/** Selective pallet racking: runs of frames along x, back to back in pairs, beams at fixed levels. */
export interface SelectiveArea {
  /** Its name on the drawing. */
  name: string
  /** Where the runs start, from the west wall. */
  x0: number
  /** The uprights' section: its width along the run, its depth across it. */
  uprightWidth: number
  uprightDepth: number
  /** A frame's depth, upright face to upright face. */
  frameDepth: number
  /** The bays, west to east: each one's clear width between uprights. */
  bays: readonly number[]
  /** The frame lines, north to south: where each starts (its north face). Two lines 1350 apart are a back-to-back row. */
  runs: readonly number[]
  /** The top of each beam level, from the floor. Pallets also stand on the floor. */
  beamLevels: readonly number[]
  /** The frame's height, and where its uprights are spliced. */
  frameHeight: number
  splice: number
  /** The aisle ties: their top, and the frames (0 = the first) that carry one. */
  tieHeight: number
  tieFrames: readonly number[]
  /** Pallet positions, as the drawing counts them. */
  pallets: number
}

/** Shuttle (satellite) racking: lanes along x, pallets on rails, frames standing across the lanes. */
export interface ShuttleArea {
  name: string
  x0: number
  /** The lanes' length, rails and pallets (the plan's figure). */
  length: number
  /** The north face of the first upright line, the lanes' pitch and their number. */
  z0: number
  lanePitch: number
  lanes: number
  /** The uprights' width across the lanes and depth along them. */
  uprightWidth: number
  uprightDepth: number
  /** Pallets deep in a lane. */
  deep: number
  /** The top of each rail level, from the floor. */
  railLevels: readonly number[]
  /** The uprights' height and splice. */
  uprightHeight: number
  splice: number
  /** The frames along a lane (the rail detail): where the structure starts, each frame's start from there, its depth. */
  structureX0: number
  frameStarts: readonly number[]
  frameDepth: number
  /** The rails' joints from the structure's start, the two rails of a lane staggered. */
  railJointsNorth: readonly number[]
  railJointsSouth: readonly number[]
  pallets: number
}

/** A marked floor area: [x0, x1, z0, z1], with its pallet positions along x and z. */
export interface FloorArea {
  name: string
  box: readonly [number, number, number, number]
  along: number
  across: number
}

/** An opening in a wall: which wall, its centre along it (from the west or the north end), and its size. */
export interface SiteDoor {
  wall: 'north' | 'south' | 'west' | 'east'
  at: number
  width: number
  height: number
  kind: 'dock' | 'exit'
}

export interface WarehouseLayout {
  /** Clear inside size of the building, and its clear height. */
  length: number
  width: number
  clearHeight: number
  /** The building's grid along its length: the first line from the west wall's inside face, and the pitch. Columns stand on it. */
  grid: { first: number; pitch: number }
  /** The high windows: their sill, and their size. One to a grid bay. */
  windows: { sill: number; width: number; height: number }
  /** The doors, as near as the plan places them. */
  doors: readonly SiteDoor[]
  /** The pallet: its side, its loaded height and weight. */
  pallet: { side: number; height: number; weightKg: number }
  selective: SelectiveArea
  shuttle: ShuttleArea
  buffer: FloorArea
  /** What the drawing says twice, differently: shown on the model where it applies. */
  conflicts: readonly { where: 'aisle' | 'shuttle-length'; modelled: number; other: number; text: string }[]
}

export interface ThreeDSite {
  /** Kept on every note: never changed once a site has notes. */
  id: string
  name: string
  customer: string
  /** The drawing the model was drawn from. */
  drawing: string
  /** The racking, in a few words, for the site's card. */
  summary: string
  layout: WarehouseLayout
}

const CHEVRON_SELECTIVE_X0 = 3.6
const CHEVRON_SELECTIVE_LENGTH = 30.736
const CHEVRON_BAYS: readonly number[] = [...Array<number>(11).fill(2.55), 1.353]
// 1000 + 4 × 3450 + 3 × 2350 + 1000 = 22850 across a 24965 building: the rows stand centred.
const CHEVRON_WIDTH = 24.965
const CHEVRON_FIRST_RUN = round((CHEVRON_WIDTH - 22.85) / 2)
const CHEVRON_SHUTTLE_X0 = round(CHEVRON_SELECTIVE_X0 + CHEVRON_SELECTIVE_LENGTH + 4)

/** Chevron — LinkMisr layout/sections F-DS-01-03, opportunity KA159R5 (04-03-2024, preliminary). */
const CHEVRON: WarehouseLayout = {
  // 3600 + 30736 + 4000 + 32900 + 5384 along the plan.
  length: 76.62,
  width: CHEVRON_WIDTH,
  clearHeight: 15,
  // Eleven lines 7700 apart (77400 over the walls).
  grid: { first: -0.39, pitch: 7.7 },
  windows: { sill: 11.8, width: 3.6, height: 1.6 },
  doors: [
    ...(['west', 'east'] as const).flatMap((wall): SiteDoor[] => [
      { wall, at: 1.3, width: 1.2, height: 2.2, kind: 'exit' },
      { wall, at: 4.73, width: 3, height: 4.2, kind: 'dock' },
      { wall, at: round(CHEVRON_WIDTH - 4.73), width: 3, height: 4.2, kind: 'dock' },
      { wall, at: round(CHEVRON_WIDTH - 1.3), width: 1.2, height: 2.2, kind: 'exit' },
    ]),
    { wall: 'north', at: 35.8, width: 1.2, height: 2.2, kind: 'exit' },
    { wall: 'south', at: 35.9, width: 3, height: 4.2, kind: 'dock' },
    { wall: 'south', at: 40.2, width: 1.2, height: 2.2, kind: 'exit' },
  ],
  pallet: { side: 1.14, height: 1.2, weightKg: 1100 },
  selective: {
    name: 'Area 1',
    x0: CHEVRON_SELECTIVE_X0,
    // Thirteen uprights and twelve bays make the plan's 30736.
    uprightWidth: round((CHEVRON_SELECTIVE_LENGTH - CHEVRON_BAYS.reduce((a, b) => a + b, 0)) / 13, 5),
    uprightDepth: 0.07,
    frameDepth: 1,
    bays: CHEVRON_BAYS,
    runs: [0, 4.45, 5.8, 10.25, 11.6, 16.05, 17.4, 21.85].map((z) => round(CHEVRON_FIRST_RUN + z)),
    beamLevels: [1.5, 3, 4.5, 6, 7.5, 9, 10.5, 12],
    frameHeight: 12.75,
    splice: 6.45,
    tieHeight: 13.65,
    tieFrames: [0, 2, 4, 6, 8, 10, 12],
    pallets: 1656,
  },
  shuttle: {
    name: 'Area 2',
    x0: CHEVRON_SHUTTLE_X0,
    length: 32.9,
    z0: 1,
    lanePitch: 1.4,
    lanes: 14,
    uprightWidth: 0.1,
    uprightDepth: 0.07,
    deep: 27,
    railLevels: [0.35, 1.9, 3.45, 5, 6.55, 8.1, 9.65, 11.2],
    uprightHeight: 11.9,
    splice: 7.05,
    // The rail detail's 31500 of frames stands centred in the plan's 32900.
    structureX0: round(CHEVRON_SHUTTLE_X0 + 0.7),
    frameStarts: [0, ...Array.from({ length: 11 }, (_, i) => round(2.35 + i * 2.55)), 30.2],
    frameDepth: 1.3,
    railJointsNorth: [3.65, 11.3, 18.95, 26.6],
    railJointsSouth: [2.35, 10, 17.65, 25.3],
    pallets: 3024,
  },
  // 1735 south of the lanes, against the south wall: ten positions, five by two.
  buffer: { name: 'Buffering area', box: [62, 68.2, 22.435, CHEVRON_WIDTH], along: 5, across: 2 },
  conflicts: [
    { where: 'aisle', modelled: 3450, other: 3500, text: 'The plan gives the aisles 3450; the section gives 3500.' },
    { where: 'shuttle-length', modelled: 32900, other: 31500, text: 'The plan gives the lanes 32900; the rail detail adds up to 31500.' },
  ],
}

/** The sites, in the order they are listed. */
export const THREE_D_SITES: readonly ThreeDSite[] = [
  {
    id: 'chevron-ka159r5',
    name: 'Chevron warehouse',
    customer: 'Chevron',
    drawing: 'F-DS-01-03 · KA159R5 · 04-03-2024 (preliminary)',
    summary: 'Selective racking, 1,656 pallets on 9 levels · shuttle racking, 3,024 pallets in 14 lanes',
    layout: CHEVRON,
  },
]

export const threeDSite = (id: string | null | undefined): ThreeDSite | undefined => THREE_D_SITES.find((s) => s.id === id)

function round(x: number, decimals = 4): number {
  return Number(x.toFixed(decimals))
}

// ---- What follows from a layout -----------------------------------------------------

/** The selective area's frames along x: each upright's centre, west to east. */
export function selectiveFrames(a: SelectiveArea): number[] {
  const out = [a.x0 + a.uprightWidth / 2]
  for (const bay of a.bays) out.push(round(out[out.length - 1] + bay + a.uprightWidth, 5))
  return out
}

/** Where the selective area ends: the east face of its last upright. */
export const selectiveEnd = (a: SelectiveArea): number => round(a.x0 + a.bays.reduce((sum, b) => sum + b + a.uprightWidth, a.uprightWidth), 5)

/** The rows across the building, north to south: a single frame line, or two back to back. */
export function selectiveRows(a: SelectiveArea): [number, number][] {
  const rows: [number, number][] = []
  for (const z of a.runs) {
    const last = rows[rows.length - 1]
    // Back to back: the next line starts within half a frame of the last one's end.
    if (last && z - last[1] < a.frameDepth / 2) last[1] = round(z + a.frameDepth)
    else rows.push([z, round(z + a.frameDepth)])
  }
  return rows
}

/** The aisles' centres, north to south. */
export function selectiveAisles(a: SelectiveArea): number[] {
  const rows = selectiveRows(a)
  return rows.slice(1).map((row, i) => round((rows[i][1] + row[0]) / 2))
}

/** Pallet positions the selective area holds: two to a wide bay, one to a narrow one, on the floor and on every beam level. */
export function selectivePallets(a: SelectiveArea): number {
  const perRun = a.bays.reduce((n, bay) => n + (bay > 2 ? 2 : 1), 0)
  return perRun * a.runs.length * (a.beamLevels.length + 1)
}

export const shuttleEnd = (s: ShuttleArea): number => round(s.x0 + s.length)
/** The south face of the last upright line. */
export const shuttleSouth = (s: ShuttleArea): number => round(s.z0 + s.lanes * s.lanePitch + s.uprightWidth)
export const shuttlePallets = (s: ShuttleArea): number => s.lanes * s.deep * s.railLevels.length
/** A lane's number as the plan paints it: the highest at the north, 01 at the south. */
export const laneNumber = (s: ShuttleArea, index: number): string => String(s.lanes - index).padStart(2, '0')

// ---- Where a point is ---------------------------------------------------------------

export interface SitePoint {
  x: number
  y: number
  z: number
}

/** Whether a point is inside the building (a hand's width of give at the walls and above the roof line). */
export function insideSite(l: WarehouseLayout, p: SitePoint): boolean {
  const give = 0.25
  return [p.x, p.y, p.z].every(Number.isFinite) && p.x >= -give && p.x <= l.length + give && p.z >= -give && p.z <= l.width + give && p.y >= -give && p.y <= l.clearHeight + 1
}

const heightWords = (y: number): string => (y < 0.3 ? '' : ` · ${y.toFixed(1)} m up`)

/**
 * Where a point is, in the words a person on the site would use: the area, then
 * the row, bay and level of a rack — or the aisle beside it — or the lane,
 * position and level of the shuttle racking.
 */
export function sitePlace(l: WarehouseLayout, p: SitePoint): string {
  const a = l.selective
  const s = l.shuttle
  const near = 0.12
  if (p.x >= a.x0 - near && p.x <= selectiveEnd(a) + near) {
    const frames = selectiveFrames(a)
    let bay = frames.findIndex((_, i) => i < a.bays.length && p.x < frames[i + 1])
    if (bay < 0) bay = a.bays.length - 1
    const rows = selectiveRows(a)
    const row = rows.findIndex(([from, to]) => p.z >= from - near && p.z <= to + near)
    if (row >= 0) {
      const level = a.beamLevels.filter((top) => p.y >= top - 0.13).length + 1
      const top = p.y > a.frameHeight - 0.4 ? ' · top of the frame' : ` · Level ${level}`
      return `${a.name} · Row ${row + 1} · Bay ${bay + 1}${top}`
    }
    const aisles = selectiveAisles(a)
    const aisle = aisles.findIndex((_, i) => p.z > rows[i][1] && p.z < rows[i + 1][0])
    if (aisle >= 0) return `${a.name} · Aisle ${aisle + 1} · at bay ${bay + 1}${heightWords(p.y)}`
    return `${a.name} · beside the ${p.z < rows[0][0] ? 'north' : 'south'} wall · at bay ${bay + 1}${heightWords(p.y)}`
  }
  if (p.x >= s.x0 - near && p.x <= shuttleEnd(s) + near && p.z >= s.z0 - near && p.z <= shuttleSouth(s) + near) {
    const lane = Math.min(s.lanes - 1, Math.max(0, Math.floor((p.z - s.z0 - s.uprightWidth / 2) / s.lanePitch)))
    const position = Math.min(s.deep, Math.max(1, Math.floor(((p.x - s.x0) / s.length) * s.deep) + 1))
    const level = Math.max(1, s.railLevels.filter((top) => p.y >= top - 0.2).length)
    return `${s.name} · Lane ${laneNumber(s, lane)} · Position ${position} · Level ${level}`
  }
  const [bx0, bx1, bz0, bz1] = l.buffer.box
  if (p.x >= bx0 && p.x <= bx1 && p.z >= bz0 - near && p.z <= bz1 + near) return `${l.buffer.name}${heightWords(p.y)}`
  if (p.x < a.x0) return `West end, before ${a.name}${heightWords(p.y)}`
  if (p.x < s.x0) return `Cross aisle between ${a.name} and ${s.name}${heightWords(p.y)}`
  if (p.x <= shuttleEnd(s)) return `${s.name} · ${p.z < s.z0 ? 'north' : 'south'} side aisle${heightWords(p.y)}`
  return `East end, at the lanes’ faces${heightWords(p.y)}`
}

// ---- Inspection notes ---------------------------------------------------------------

export const SITE_NOTE_KINDS = ['Note', 'Defect'] as const
export type ThreeDSiteNoteKind = (typeof SITE_NOTE_KINDS)[number]
export type ThreeDSiteNoteStatus = 'Open' | 'Closed'

export const SITE_NOTE_MAX_TEXT = 2000
/** The most photos one note carries. */
export const SITE_NOTE_MAX_PHOTOS = 12
/** The most notes one site's model shows at once. */
export const SITE_NOTES_LIMIT = 1000

export interface ThreeDSiteNote {
  id: string
  site: string
  /** Its number on the site: what its pin reads. */
  number: number
  kind: ThreeDSiteNoteKind
  text: string
  x: number
  y: number
  z: number
  /** Where it is, in words (sitePlace), as it was when the note was written. */
  place: string
  /** Its photos, in the order they were taken. */
  imageIds: string[]
  status: ThreeDSiteNoteStatus
  closedAt: string | null
  closedByName: string | null
  /** What was done, said as it was closed. */
  closingRemark: string
  version: number
  createdAt: string
  createdById: string
  createdByName: string
  updatedAt: string | null
  updatedByName: string | null
}

export interface ThreeDSiteNotesResponse {
  notes: ThreeDSiteNote[]
  /** Notes on the site, when more than the model shows. */
  total: number
}

/** A site as its card shows it: the site and what is still open on it. */
export interface ThreeDSiteSummary {
  id: string
  name: string
  customer: string
  drawing: string
  summary: string
  notes: number
  openNotes: number
  openDefects: number
}

export interface AddThreeDSiteNoteRequest {
  /** Kept on retries, so a lost response never pins a second note. */
  submissionId: string
  kind: ThreeDSiteNoteKind
  text: string
  x: number
  y: number
  z: number
  imageIds: string[]
}

export interface EditThreeDSiteNoteRequest {
  kind: ThreeDSiteNoteKind
  text: string
  imageIds: string[]
  version: number
}

export interface CloseThreeDSiteNoteRequest {
  remark: string
  version: number
}

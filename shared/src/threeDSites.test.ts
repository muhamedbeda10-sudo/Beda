import { describe, expect, it } from 'vitest'
import { PERMISSION_IDS } from './permissions'
import {
  THREE_D_SITES, insideSite, laneNumber, selectiveAisles, selectiveEnd, selectiveFrames, selectivePallets, selectiveRows, shuttleEnd, shuttlePallets, shuttleSouth, sitePlace, threeDSite,
} from './threeDSites'

const chevron = threeDSite('chevron-ka159r5')!
const { layout } = chevron
const { selective: a, shuttle: s } = layout
const mm = (m: number) => Math.round(m * 1000)

describe('§30 the sites', () => {
  it('lists each site once, by an id that fits the notes’ column', () => {
    const ids = THREE_D_SITES.map((site) => site.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]{1,60}$/)
    expect(threeDSite('nowhere')).toBeUndefined()
    expect(PERMISSION_IDS).toContain('record-3d-site-notes')
  })
})

describe('§30 the Chevron layout, as drawing F-DS-01-03 gives it', () => {
  it('adds up along the building: 3600, the 30736 of selective racking, 4000, the 32900 of lanes, 5384', () => {
    expect(mm(a.x0)).toBe(3600)
    expect(mm(selectiveEnd(a) - a.x0)).toBe(30736)
    expect(mm(s.x0 - selectiveEnd(a))).toBe(4000)
    expect(mm(s.length)).toBe(32900)
    expect(mm(layout.length - shuttleEnd(s))).toBe(5384)
  })

  it('stands thirteen frames to a run: eleven bays of 2550 and one of 1353', () => {
    const frames = selectiveFrames(a)
    expect(frames).toHaveLength(13)
    expect(a.bays.map(mm)).toEqual([...Array<number>(11).fill(2550), 1353])
    // Clear between two uprights is the bay.
    expect(mm(frames[1] - frames[0] - a.uprightWidth)).toBe(2550)
    expect(mm(frames[12] - frames[11] - a.uprightWidth)).toBe(1353)
    expect(mm(frames[12] + a.uprightWidth / 2)).toBe(mm(selectiveEnd(a)))
  })

  it('sets the rows across the building: 1000, then 3450 aisles between 2350 doubles, then 1000', () => {
    const rows = selectiveRows(a)
    expect(rows.map(([from, to]) => mm(to - from))).toEqual([1000, 2350, 2350, 2350, 1000])
    expect(rows.slice(1).map((row, i) => mm(row[0] - rows[i][1]))).toEqual([3450, 3450, 3450, 3450])
    // Centred: as far from the north wall as from the south one.
    expect(mm(rows[0][0])).toBe(mm(layout.width - rows[4][1]))
    expect(selectiveAisles(a)).toHaveLength(4)
  })

  it('holds the pallets the drawing counts: 1,656 and 3,024', () => {
    expect(selectivePallets(a)).toBe(1656)
    expect(a.pallets).toBe(1656)
    expect(shuttlePallets(s)).toBe(3024)
    expect(s.pallets).toBe(3024)
    expect(layout.buffer.along * layout.buffer.across).toBe(10)
  })

  it('keeps the sections’ heights: beams every 1500 to 12000, rails every 1550 from 350 to 11200, the splices', () => {
    expect(a.beamLevels.map(mm)).toEqual([1500, 3000, 4500, 6000, 7500, 9000, 10500, 12000])
    expect(s.railLevels.map(mm)).toEqual([350, 1900, 3450, 5000, 6550, 8100, 9650, 11200])
    expect([mm(a.splice), mm(a.frameHeight - a.splice), mm(a.tieHeight - a.splice)]).toEqual([6450, 6300, 7200])
    expect([mm(s.splice), mm(s.uprightHeight - s.splice)]).toEqual([7050, 4850])
    // The top pallet's top is the drawing's overall height.
    expect(mm(a.beamLevels[7] + layout.pallet.height)).toBe(13200)
    expect(mm(s.railLevels[7] + layout.pallet.height)).toBe(12400)
  })

  it('stands the shuttle’s frames as the rail detail does: thirteen of 1300, 1250 apart, 1050 at the ends, 31500 in all', () => {
    expect(s.frameStarts).toHaveLength(13)
    const gaps = s.frameStarts.slice(1).map((start, i) => mm(start - s.frameStarts[i] - s.frameDepth))
    expect(gaps).toEqual([1050, ...Array<number>(10).fill(1250), 1050])
    expect(mm(s.frameStarts[12] + s.frameDepth)).toBe(31500)
    // Centred in the lanes' 32900.
    expect(mm(s.structureX0 - s.x0)).toBe(700)
    // The rails' pieces: 7650 between joints, the two rails staggered.
    for (const joints of [s.railJointsNorth, s.railJointsSouth]) expect(joints.slice(1).map((j, i) => mm(j - joints[i]))).toEqual([7650, 7650, 7650])
    expect(s.railJointsNorth[0]).not.toBe(s.railJointsSouth[0])
  })

  it('leaves 1000 north of the lanes and 1735 between them and the buffering area', () => {
    expect(mm(s.z0)).toBe(1000)
    expect(mm(layout.buffer.box[2] - shuttleSouth(s))).toBe(1735)
    expect(laneNumber(s, 0)).toBe('14')
    expect(laneNumber(s, 13)).toBe('01')
  })

  it('says where the drawing disagrees with itself', () => {
    expect(layout.conflicts.map((c) => [c.where, c.modelled, c.other])).toEqual([['aisle', 3450, 3500], ['shuttle-length', 32900, 31500]])
  })
})

describe('§30 where a point is on a site', () => {
  const rows = selectiveRows(a)
  const aisles = selectiveAisles(a)
  const frames = selectiveFrames(a)

  it('names a rack’s row, bay and level', () => {
    expect(sitePlace(layout, { x: frames[0] + 0.5, y: 0.6, z: rows[0][0] + 0.5 })).toBe('Area 1 · Row 1 · Bay 1 · Level 1')
    // On the first beam: the level it carries.
    expect(sitePlace(layout, { x: frames[4] + 1, y: 1.45, z: rows[2][0] + 0.2 })).toBe('Area 1 · Row 3 · Bay 5 · Level 2')
    expect(sitePlace(layout, { x: frames[12] - 0.3, y: 12.3, z: rows[4][1] - 0.1 })).toBe('Area 1 · Row 5 · Bay 12 · Level 9')
    expect(sitePlace(layout, { x: frames[2], y: 12.7, z: rows[1][0] })).toBe('Area 1 · Row 2 · Bay 3 · top of the frame')
  })

  it('names the aisle beside the racks, and how high', () => {
    expect(sitePlace(layout, { x: frames[1] + 1, y: 0, z: aisles[1] })).toBe('Area 1 · Aisle 2 · at bay 2')
    expect(sitePlace(layout, { x: frames[6] + 1, y: 13.6, z: aisles[3] })).toBe('Area 1 · Aisle 4 · at bay 7 · 13.6 m up')
  })

  it('names a lane by the plan’s number, with the position and level in it', () => {
    const lane = (index: number) => s.z0 + s.lanePitch * index + 0.75
    expect(sitePlace(layout, { x: s.x0 + 0.3, y: 0.3, z: lane(0) })).toBe('Area 2 · Lane 14 · Position 1 · Level 1')
    expect(sitePlace(layout, { x: shuttleEnd(s) - 0.3, y: 11.3, z: lane(13) })).toBe('Area 2 · Lane 01 · Position 27 · Level 8')
    expect(sitePlace(layout, { x: s.x0 + s.length / 2, y: 2, z: lane(6) })).toBe('Area 2 · Lane 08 · Position 14 · Level 2')
  })

  it('names the places between and around the racks', () => {
    expect(sitePlace(layout, { x: 1.5, y: 0, z: 12 })).toBe('West end, before Area 1')
    expect(sitePlace(layout, { x: selectiveEnd(a) + 2, y: 0, z: 12 })).toBe('Cross aisle between Area 1 and Area 2')
    expect(sitePlace(layout, { x: s.x0 + 5, y: 0, z: shuttleSouth(s) + 1 })).toBe('Area 2 · south side aisle')
    expect(sitePlace(layout, { x: 65, y: 0, z: 23.5 })).toBe('Buffering area')
    expect(sitePlace(layout, { x: layout.length - 2, y: 1.7, z: 10 })).toBe('East end, at the lanes’ faces · 1.7 m up')
  })

  it('knows the building from outside it', () => {
    expect(insideSite(layout, { x: 10, y: 3, z: 10 })).toBe(true)
    expect(insideSite(layout, { x: 0, y: 0, z: 0 })).toBe(true)
    expect(insideSite(layout, { x: -1, y: 3, z: 10 })).toBe(false)
    expect(insideSite(layout, { x: 10, y: 30, z: 10 })).toBe(false)
    expect(insideSite(layout, { x: 10, y: 3, z: layout.width + 1 })).toBe(false)
    expect(insideSite(layout, { x: Number.NaN, y: 3, z: 10 })).toBe(false)
  })
})

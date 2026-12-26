import { describe, expect, it } from 'vitest'
import { FORM_REGISTRY } from '@qc/shared/forms'
import type { FormRecord, InspectionSheetSample } from '@qc/shared/inspectionSheets'
import { sheetNotes } from './notes'
import { formLines, groupLines, pagesOfLines, whyNotTogether } from './selection'
import { FORM_TEMPLATES, formOfRecord, templateById } from './templates'

const TZ = 'Africa/Cairo'
const t = templateById('fq0205')!
// Every row of the form is measured but SH1, which is always OK.
const all = t.rows.filter((row) => row.label !== 'SH1').map((row) => ({ name: row.label, nominal: 10, tolPlus: 1, tolMinus: 1, unit: 'mm', actual: 10, status: 'Pass' }))
const sample = (hm: string, over: Partial<InspectionSheetSample> = {}): InspectionSheetSample => ({ index: 1, recordedAt: `2026-11-10T${hm}:00+02:00`, inspectorName: 'Insp', sampleQty: 2, drawing: 'D', coils: [{ coilNumber: 'C', thickness: 2 }], dimensions: all, defects: [], ...over })
const record = (over: Partial<FormRecord> = {}): FormRecord => ({
  key: 'k1', day: '2026-11-10', sessionIds: ['s'], orderNumber: '50001-A', customer: '', item: 'XL Upright 100', itemCode: 'U1', workCenterCode: '8', machine: '8-STAM', factory: 'Factory 2', process: 'forming',
  drawing: 'D', pivot: '45/2026', thicknessMm: 2, colour: '', inspectorName: 'Insp', quantity: 100, quantityFrom: 'production', rejectedBefore: 0, otherDays: [], samples: [sample('09:00')], ...over,
})
const held = [{ defectName: 'Scratch', qty: 1, disposition: 'Hold', notes: '' }]

describe('what is said before printing', () => {
  it('says nothing of a whole record', () => {
    expect(sheetNotes(t, record(), TZ)).toEqual({ problems: [], info: [] })
  })

  it('names what was not read, what is blank, and what is not marked OK', () => {
    expect(sheetNotes(t, record({ quantity: null, quantityFrom: null, samples: [sample('09:00', { dimensions: all.filter((d) => d.name !== 'R2'), defects: held })] }), TZ).problems).toEqual(['On hold: SH1 is not marked OK', 'Blank: Total Quantity', 'No reading was recorded for R2'])
    expect(sheetNotes(t, record({ samples: [sample('09:00', { dimensions: [] })] }), TZ).problems).toEqual(['No readings were recorded'])
  })

  it('names a coil that was not recorded, a rejection before the release and what another day holds', () => {
    expect(sheetNotes(t, record({ samples: [sample('09:00', { coils: [] })] }), TZ).problems).toEqual(['Blank: Coils NO.'])
    expect(sheetNotes(t, record({ rejectedBefore: 5 }), TZ).problems).toEqual(['5 rejected before release: SH1 is not marked OK'])
    expect(sheetNotes(t, record({ otherDays: [{ day: '2026-11-09', what: 'Hold' }] }), TZ).problems).toEqual(['On hold on 09/11/2026: SH1 is not marked OK'])
    const [line] = formLines([record({ workCenterCode: '31', rejectedBefore: 5 })], {}, TZ)
    expect(line.notes.problems).toEqual(['5 rejected before release: 1st Off is not marked OK'])
  })

  it('says when a measured value gives way to OK', () => {
    const measured = [...all, { ...all[0], name: 'SH1', actual: 9.6 }]
    expect(sheetNotes(t, record({ samples: [sample('09:00', { dimensions: measured })] }), TZ)).toEqual({ problems: [], info: ['Measured, and printed OK by the form’s rule: SH1 9.6'] })
  })

  it('warns of a time the form has no column for', () => {
    expect(sheetNotes(t, record({ samples: [sample('09:00'), sample('19:30')] }), TZ).problems).toEqual(['Recorded outside the form’s hours (7:30 PM): on a page of their own'])
    expect(sheetNotes(t, record({ samples: [sample('09:00'), sample('09:30')] }), TZ).info).toEqual(['More than one sample in an hour: the later one is on a page of its own'])
  })

  it('says when nothing was inspected and OK is printed all the same, and where the quantity is from', () => {
    expect(sheetNotes(t, record({ samples: [] }), TZ).problems).toEqual(['No inspection was recorded on this day, and SH1 is still printed OK'])
    expect(sheetNotes(t, record({ quantityFrom: 'closing' }), TZ).info).toHaveLength(1)
  })
})

describe('the form of a record', () => {
  it('is one its machine has: the only one, the one chosen, or the one its name says', () => {
    expect(formOfRecord(record())).toBe('fq0205')
    expect(formOfRecord(record({ item: 'XL Upright NP 100' }))).toBe('fq0206')
    expect(formOfRecord(record(), { U1: 'fq0207' })).toBe('fq0207')
    // A choice remembered from another machine is not this one's.
    expect(formOfRecord(record(), { U1: 'fq0208' })).toBe('fq0205')
    expect(formOfRecord(record({ item: 'Part 7' }))).toBeNull()
    expect(formOfRecord(record({ workCenterCode: '31' }))).toBe('fq0204')
    expect(formOfRecord(record({ workCenterCode: '10', item: 'XL Beam 120', process: '' }))).toBe('fpd0307')
  })

  it('has a layout for every form that is not still to come', () => {
    for (const f of FORM_REGISTRY) if (!f.multi && !f.pending) expect(templateById(f.id), f.code).toBeDefined()
    // The rows called always OK are on the form.
    for (const f of FORM_REGISTRY) for (const row of f.okRows ?? []) expect(templateById(f.id)!.rows.some((r) => r.label === row || r.en === row), `${f.code} ${row}`).toBe(true)
    for (const x of FORM_TEMPLATES) expect(FORM_REGISTRY.some((f) => f.id === x.id)).toBe(true)
  })
})

describe('the list and its sheets', () => {
  const general = (key: string, over: Partial<FormRecord> = {}) => record({ key, workCenterCode: '31', item: `Plate ${key}`, itemCode: key, ...over })
  const lines = formLines([record(), record({ key: 'k2', samples: [sample('09:00', { defects: held })] }), record({ key: 'k3', samples: [] }), general('a'), general('b'), general('c', { orderNumber: '50002-B' })], {}, TZ)

  it('tells ready from what needs a look and what was never inspected', () => {
    const g = groupLines(lines)
    expect([g.look, g.ready, g.uninspected].map((x) => x.map((l) => l.record.key))).toEqual([['k2'], ['k1', 'a', 'b', 'c'], ['k3']])
  })

  it('prints the ready ones, the items of one CUS number together', () => {
    const pages = pagesOfLines(groupLines(lines).ready, { timeZone: TZ, lengthCheck: false })
    expect(pages.map((p) => p.name)).toEqual(['F-Q-02-05', 'Inspection Sheet', 'Inspection Sheet'])
    expect(pages[1].cells.map((c) => c.v)).toEqual(expect.arrayContaining(['Plate a', 'Plate b']))
    expect(pages[1].cells.map((c) => c.v)).not.toContain('Plate c')
  })

  it('says why an item cannot join', () => {
    const [a] = [general('a')]
    expect(whyNotTogether([], a)).toBeNull()
    expect(whyNotTogether([a], general('b'))).toBeNull()
    expect(whyNotTogether([a], general('b', { orderNumber: 'X' }))).toBe('another CUS number')
    expect(whyNotTogether([a], general('b', { day: '2026-11-11' }))).toBe('another day')
    expect(whyNotTogether([a], general('b', { factory: 'Factory 3' }))).toBe('another factory')
  })
})

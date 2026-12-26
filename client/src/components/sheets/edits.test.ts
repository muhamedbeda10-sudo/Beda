import { describe, expect, it } from 'vitest'
import { FORM_REGISTRY } from '@qc/shared/forms'
import { cellId, cellText, type GPage } from '@qc/shared/formPages'
import type { FormRecord, InspectionSheetSample } from '@qc/shared/inspectionSheets'
import { buildFormSheet, buildItemsSheet } from './build'
import { FORM_CELL_TEXT_MAX, FORM_NAME_MAX } from '@qc/shared/issuedForms'
import { changed, formFields, placeEdits, withEdits, type SheetEdit } from './edits'
import { buildReport, isReport } from './reports'
import { codesOfLines, formLines, pagesOfLines } from './selection'
import { templateById } from './templates'

const TZ = 'Africa/Cairo'
const sample: InspectionSheetSample = {
  index: 1, recordedAt: '2026-11-10T09:00:00+02:00', inspectorName: 'Hany Fathy', sampleQty: 5, drawing: 'D-1', coils: [{ coilNumber: 'C-1', thickness: 2 }], defects: [],
  dimensions: [{ name: 'M', nominal: 100, tolPlus: 1, tolMinus: 1, unit: 'mm', actual: 104.4, status: 'Fail' }],
}
const record = (over: Partial<FormRecord> = {}): FormRecord => ({
  key: 'k1', day: '2026-11-10', sessionIds: ['s1'], orderNumber: '50001-A', customer: 'Beta', item: 'Upright one', itemCode: 'U1', workCenterCode: '8', machine: '8-STAM', factory: 'Factory 2', process: 'forming',
  drawing: 'D-0', pivot: '', thicknessMm: null, colour: '', inspectorName: 'Hany Fathy', quantity: 900, quantityFrom: 'production', rejectedBefore: 0, otherDays: [], samples: [sample], ...over,
})
const o = { timeZone: TZ, lengthCheck: true }
const pagesOf = (id: string, r: FormRecord | null) => (isReport(id) ? buildReport(id, r, TZ) : ['fq0204', 'fq0210'].includes(id) ? buildItemsSheet(id, r && [r]) : buildFormSheet(templateById(id)!, r, o))
const forms = FORM_REGISTRY.filter((f) => !f.pending).map((f) => f.id)
const sheet = pagesOf('fq0205', record())
const field = (name: string, pages = sheet) => formFields(pages).find((f) => f.name.endsWith(name))!

describe('the values of a form', () => {
  it.each(forms)('%s: every value has a name of its own, and the printed words have none', (id) => {
    const fields = formFields(pagesOf(id, record()))
    expect(fields.length).toBeGreaterThan(20)
    expect(new Set(fields.map((f) => f.name)).size).toBe(fields.length)
    // On the blank form nothing that can be changed has words in it: those are the form's own.
    expect(formFields(pagesOf(id, null)).filter((f) => f.value !== '')).toEqual([])
  })

  it('a reading is named by its hour and its row, and a value beside its words is without them', () => {
    expect(field('9:00 AM · M').value).toBe('104.4')
    expect(field('· Coils').value).toBe('C-1')
    expect(field('Total Quantity').value).toBe('900')
  })
})

describe('changing a form', () => {
  const edit = (name: string, to: string, pages = sheet): SheetEdit => { const f = field(name, pages); return { cell: f.cell, name: f.name, anchor: f.anchor, from: f.value, to, by: 'hand' } }

  it('changes the cell alone, keeps the words beside it, and leaves the drawn sheet as it was', () => {
    const before = JSON.stringify(sheet)
    const pages = withEdits(sheet, [edit('· Coils', 'C-9'), edit('9:00 AM · M', '100.4')])
    expect(JSON.stringify(sheet)).toBe(before)
    const now = pages.flatMap((p, i) => p.cells.map((c) => ({ id: cellId(i, c), c })))
    const was = sheet.flatMap((p) => p.cells)
    expect(now.filter(({ c }, i) => JSON.stringify(c) !== JSON.stringify(was[i]))).toHaveLength(2)
    expect(now.find((x) => x.id === field('· Coils').cell)!.c.v).toMatch(/\S.*C-9$/)
    const reading = now.find((x) => x.id === field('9:00 AM · M').cell)!.c
    expect(reading.v).toBe('100.4')
    // The red was the recorded reading's.
    expect(reading).not.toHaveProperty('fill')
  })

  it('brings a long text down to fit, keeps the whole of it, and gives a short one its size back', () => {
    const long = 'a remark that goes on '.repeat(80).trim()
    const cell = field('· Coils').cell
    const at = (to: string, from = sheet) => { const p = withEdits(from, [{ cell, to }]); return { p, c: p.flatMap((x, i) => x.cells.filter((c) => cellId(i, c) === cell))[0] } }
    const big = at(long)
    expect(big.c.size).toBeLessThan(8)
    expect(cellText(big.c)).toBe(long)
    const small = at('C-2', big.p)
    expect(cellText(small.c)).toBe('C-2')
    expect(small.c.size).toBe(at('C-2').c.size)
  })

  it('never writes over the form’s own words', () => {
    const heading = sheet[0].cells.find((c) => c.name === undefined && c.v)!
    expect(withEdits(sheet, [{ cell: cellId(0, heading), to: 'Another form' }])).toEqual(sheet)
  })

  it('back to what the record says is no change; a second change replaces the first', () => {
    const one = changed([], edit('Total Quantity', '800'))
    const two = changed(one, edit('Total Quantity', '850'))
    expect(two.map((e) => e.to)).toEqual(['850'])
    expect(changed(two, edit('Total Quantity', '900'))).toEqual([])
  })

  it('a change of a value the record has changed since is lost, and said', () => {
    const edits = [edit('Total Quantity', '800'), edit('· Coils', 'C-9')]
    const again = pagesOf('fq0205', record({ quantity: 950 }))
    const { live, lost } = placeEdits(again, edits)
    expect(live.map((e) => e.to)).toEqual(['C-9'])
    expect(lost.map((e) => e.to)).toEqual(['800'])
  })
})

describe('a change stays with its value', () => {
  const place = (from: GPage[], name: string, to: GPage[]) => {
    const f = field(name, from)
    return placeEdits(to, [{ cell: f.cell, name: f.name, anchor: f.anchor, from: f.value, to: 'X', by: 'hand' }])
  }
  const items = (keys: string[], form = 'fq0204') => buildItemsSheet(form, keys.map((k) => record({ key: k, item: `Item ${k}`, quantity: 100 })))

  it('when the length check page or a report is added or taken away', () => {
    const bare = buildFormSheet(templateById('fq0205')!, record(), { timeZone: TZ, lengthCheck: false })
    expect(place(bare, 'Total Quantity', sheet).live).toHaveLength(1)
    expect(place(sheet, 'Total Quantity', bare).live).toHaveLength(1)
    // One of the page that is gone is said to be away, and is back with it.
    const u1 = formFields(sheet).find((f) => f.name.startsWith('Length check'))!
    const edit: SheetEdit = { cell: u1.cell, name: u1.name, anchor: u1.anchor, from: u1.value, to: 'X', by: 'hand' }
    expect(placeEdits(bare, [edit])).toMatchObject({ live: [], lost: [], away: [edit] })
    expect(placeEdits(sheet, [edit]).live).toHaveLength(1)
    const together = [...buildReport('fpd0312', record(), TZ), ...sheet]
    const moved = place(sheet, 'Total Quantity', together).live[0]
    expect(moved.cell).not.toBe(field('Total Quantity').cell)
    expect(withEdits(together, [moved]).flatMap((p) => p.cells).filter((c) => c.v === 'X')).toHaveLength(1)
  })

  it.each(['fq0204', 'fq0210'])('%s: with its item when others are ticked before it, though their figures are the same', (form) => {
    const qty = form === 'fq0204' ? 'Qty' : 'QTY'
    const many = Array.from({ length: 20 }, (_, i) => `a${i}`)
    const now = items([...many, 'k'], form)
    const { live } = place(items(['k'], form), `Item 1 · ${qty}`, now)
    expect(live[0].name).toContain(`Item 21 · ${qty}`)
    const row = Number(live[0].cell.split(':')[1])
    const page = withEdits(now, live)[Number(live[0].cell.split(':')[0])]
    expect(page.cells.filter((c) => c.r === row).map((c) => String(c.v))).toEqual(expect.arrayContaining(['X', 'Item k']))
    expect(place(now, `Item 21 · ${qty}`, items(['a1'], form)).away).toHaveLength(1)
  })
})

describe('on a sheet of several items with their reports', () => {
  const at = (keys: string[], over: Partial<FormRecord> = {}) => pagesOfLines(formLines(keys.map((key) => record({ key, item: `Item ${key}`, workCenterCode: '23', ...over })), {}, TZ, { main: true, reports: ['fpd0312', 'fpd0313'] }), { timeZone: TZ, lengthCheck: false })
  const all = (pages: GPage[], of: string): SheetEdit[] => { const f = formFields(pages); return f.filter((x) => pages[Number(x.cell.split(':')[0])].of === of).map((x) => ({ cell: x.cell, name: x.name, anchor: x.anchor, from: x.value, to: 'X', by: 'hand' })) }

  it('a change of one item’s report is never on another’s', () => {
    const b = at(['b'])
    const edits = all(b, 'b')
    expect(edits.length).toBeGreaterThan(100)
    expect(placeEdits(at(['a']), edits).live).toEqual([])
    const both = at(['a', 'b'])
    const { live } = placeEdits(both, edits)
    expect(live).toHaveLength(edits.length)
    expect(new Set(live.map((e) => both[Number(e.cell.split(':')[0])].of))).toEqual(new Set(['b']))
  })
})

it('a change stays when a second sample in the hour adds a page', () => {
  const one = pagesOf('fq0205', record())
  const two = pagesOf('fq0205', record({ samples: [sample, { ...sample, index: 2, recordedAt: '2026-11-10T09:20:00+02:00' }] }))
  expect(two.length).toBeGreaterThan(one.length)
  const f = field('Total Quantity', one)
  const { live } = placeEdits(two, [{ cell: f.cell, name: f.name, anchor: f.anchor, from: f.value, to: 'X', by: 'hand' }])
  expect(live).toHaveLength(1)
  expect(live[0].name).toContain('(1)')
})

it('what is recorded can be changed though the form prints a name or a tolerance there: an added dimension, its tolerance, a time that is not the form’s', () => {
  const late = record({ samples: [{ ...sample, recordedAt: '2026-11-10T22:10:00+02:00', dimensions: [{ name: 'Odd one', nominal: 5, tolPlus: 0.3, tolMinus: 0.1, unit: 'mm', actual: 5, status: 'Pass' }] }] })
  for (const id of ['fq0205', 'fpd0307', 'fpd0313']) {
    const names = formFields(pagesOf(id, id === 'fpd0313' ? { ...late, samples: [{ ...late.samples[0], dimensions: ['Leg', 'Gap', 'Throat', 'Leg of the far end'].map((name) => ({ ...late.samples[0].dimensions[0], name })) }] } : late)).filter((f) => f.value !== '').map((f) => f.name)
    for (const wanted of [/Dimension · /, /Tolerance · /, /Time \d/]) expect(names.some((n) => wanted.test(n)), `${id} ${wanted}`).toBe(true)
  }
})

it.each(forms)('%s: the longest texts a record can hold are within what the server takes', (id) => {
  const long = (n: number) => 'ط'.repeat(n)
  const r = record({
    item: long(500), orderNumber: long(200), colour: long(200),
    samples: Array.from({ length: 3 }, () => ({ ...sample, inspectorName: long(120), drawing: long(200), coils: [{ coilNumber: long(200), thickness: 2 }], dimensions: [{ ...sample.dimensions[0], name: `Gap ${long(196)}` }], defects: [{ defectName: long(200), qty: 1, disposition: 'Hold', notes: long(2000) }] })),
  })
  for (const f of formFields(pagesOf(id, r))) {
    expect(f.name.length).toBeLessThanOrEqual(FORM_NAME_MAX)
    expect(f.value.length + 60).toBeLessThanOrEqual(FORM_CELL_TEXT_MAX)
  }
})

it('the codes of what is printed, in the order it is printed', () => {
  const lines = formLines([record({ workCenterCode: '23' })], {}, TZ, { main: true, reports: ['fpd0312'] })
  const codes = codesOfLines(lines)
  expect(codes).toHaveLength(2)
  expect(codes[1]).toBe('F-PD-03-12')
  const names = pagesOfLines(lines, { timeZone: TZ, lengthCheck: false }).map((p) => p.name)
  expect(names.at(-1)).toContain('F-PD-03-12')
  expect(codesOfLines(formLines([record({ workCenterCode: '23' })], {}, TZ, { main: false, reports: ['fpd0312'] }))).toEqual(['F-PD-03-12'])
})

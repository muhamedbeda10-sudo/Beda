import { describe, expect, it } from 'vitest'
import { FORM_REGISTRY } from '@qc/shared/forms'
import { cellId, cellText } from '@qc/shared/formPages'
import type { FormRecord, InspectionSheetSample } from '@qc/shared/inspectionSheets'
import { buildFormSheet, buildItemsSheet } from './build'
import { changed, formFields, liveEdits, withEdits } from './edits'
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
  const edit = (name: string, to: string) => ({ cell: field(name).cell, name: field(name).name, from: field(name).value, to, by: 'hand' as const })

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
    const { live, lost } = liveEdits(again, edits)
    expect(live.map((e) => e.to)).toEqual(['C-9'])
    expect(lost.map((e) => e.to)).toEqual(['800'])
  })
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

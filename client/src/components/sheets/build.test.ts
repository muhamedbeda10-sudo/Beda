import { describe, expect, it } from 'vitest'
import type { FormRecord, InspectionSheetSample, InspectionSheetSession } from '@qc/shared/inspectionSheets'
import { buildCustomSheet, buildDailySheet, buildFormSheet, defectRemarks, dimensionKey, fillRows, formRows, sampleDecision, sheetQuantities, sheetTime, timePages, toleranceText } from './build'
import type { GPage } from './grid'
import { FORM_TEMPLATES, suggestTemplate, templateById } from './templates'

const sample = (index: number, over: Partial<InspectionSheetSample> = {}): InspectionSheetSample => ({
  index,
  recordedAt: new Date(Date.UTC(2026, 10, 10, 6, index * 30)).toISOString(),
  inspectorName: 'Hany Fathy',
  sampleQty: 5,
  drawing: 'D-1',
  coils: [{ coilNumber: 'C-1', thickness: 2 }],
  dimensions: [
    { name: 'A', nominal: 100, tolPlus: 1, tolMinus: 1, unit: 'mm', actual: 100.2, status: 'Pass' },
    { name: 'step', nominal: 50, tolPlus: 0.5, tolMinus: 0.5, unit: 'mm', actual: 50.9, status: 'Fail' },
    { name: 'Web height', nominal: 30, tolPlus: 1, tolMinus: 0.5, unit: 'mm', actual: 30, status: 'Pass' },
  ],
  defects: [],
  ...over,
})

const session = (samples: InspectionSheetSample[], over: Partial<InspectionSheetSession> = {}): InspectionSheetSession => ({
  id: 's1', seq: 4, orderNumber: '50001-A', customer: 'Beta', item: 'XL Upright 100x70', itemCode: 'UP10070', workCenterCode: '31', machine: '31-STAM', factory: 'Factory 2', process: 'forming',
  drawing: 'D-0', planningWeek: '45/2026', thicknessMm: null, colour: '', inspectorName: 'Hany Fathy', startedAt: '2026-11-10T06:00:00.000Z', closedAt: null, status: 'Closed', finalQty: 900, producedQty: null,
  samples,
  ...over,
})

const record = (samples: InspectionSheetSample[], over: Partial<FormRecord> = {}): FormRecord => ({
  key: 'k1', day: '2026-11-10', sessionIds: ['s1'], orderNumber: '50001-A', customer: 'Beta', item: 'XL Upright 100x70', itemCode: 'UP10070', workCenterCode: '8', machine: '8-STAM', factory: 'Factory 2', process: 'forming',
  drawing: 'D-0', pivot: '45/2026', thicknessMm: null, colour: '', inspectorName: 'Hany Fathy', quantity: 900, quantityFrom: 'production', rejectedBefore: 0, otherDays: [], samples, ...over,
})
/** A sample at this time of 10 November, Cairo time. */
const at = (hm: string, over: Partial<InspectionSheetSample> = {}): InspectionSheetSample => sample(1, { recordedAt: `2026-11-10T${hm}:00+02:00`, ...over })
const HELD = [{ defectName: 'Scratch', qty: 1, disposition: 'Hold', notes: '' }]

const text = (page: GPage) => page.cells.map((c) => String(c.v ?? ''))
const TZ = 'Africa/Cairo'

describe('the forms’ words', () => {
  it('writes a tolerance as the forms do', () => {
    expect(toleranceText(0.5, 0.5)).toBe('± 0.5')
    expect(toleranceText(1, 0.5)).toBe('(+1)(-0.5)')
    expect(toleranceText(null, null)).toBe('')
  })

  it('knows a dimension by its name, case, spaces and marks aside', () => {
    expect(dimensionKey('STEP (P)')).toBe(dimensionKey('step'))
    expect(dimensionKey('Angel')).toBe(dimensionKey('angle'))
    expect(dimensionKey(' r 1 ')).toBe('R1')
    expect(dimensionKey('L<3000')).not.toBe(dimensionKey('L>3000'))
  })

  it('tells the time on the factory’s clock', () => {
    expect(sheetTime('2026-11-10T06:05:00.000Z', TZ)).toBe('8:05 AM')
    expect(sheetTime('2026-11-10T13:30:00.000Z', TZ, false)).toBe('15:30')
  })
})

describe('a session on its form', () => {
  it('fills the form’s rows by name, and adds what the form does not list', () => {
    const t = templateById('fq0205')!
    const rows = fillRows(t.rows, [sample(1), sample(2)])
    expect(rows.slice(0, t.rows.length).map((r) => r.label)).toEqual(t.rows.map((r) => r.label))
    expect(rows.find((r) => r.label === 'A')).toMatchObject({ tol: '± 1', read: { text: '100.2' }, missing: false, readings: [{ text: '100.2', fail: false }, { text: '100.2', fail: false }] })
    expect(rows.find((r) => r.label === 'STEP (P)')!.readings[0]).toEqual({ text: '50.9', fail: true })
    // A row of the form with nothing recorded keeps the paper's tolerance, empty.
    expect(rows.find((r) => r.label === 'B')).toMatchObject({ tol: '± 2', read: null, missing: true, readings: [null, null] })
    expect(rows[rows.length - 1]).toMatchObject({ label: 'Web height', tol: '(+1)(-0.5)' })
    expect(rows).toHaveLength(t.rows.length + 1)
  })

  it('gives the form’s two H rows a reading each', () => {
    const t = templateById('fq0208')!
    const x = sample(1, { dimensions: [{ name: 'H', nominal: 60, tolPlus: 0.5, tolMinus: 0.5, unit: 'mm', actual: 60.1, status: 'Pass' }, { name: 'H pitch', nominal: 50, tolPlus: 0.1, tolMinus: 0.1, unit: 'mm', actual: 50, status: 'Pass' }] })
    const hs = fillRows(t.rows, [x]).filter((r) => r.label === 'H')
    expect(hs.map((r) => r.readings[0]?.text)).toEqual(['60.1', '50'])
  })

  it('keeps both readings when a sample has one name twice', () => {
    const dim = (name: string, actual: number, status = 'Pass') => ({ name, nominal: actual, tolPlus: 1, tolMinus: 1, unit: 'mm', actual, status })
    // The form with two H rows takes them in order; a form with one row adds the second under the rest.
    const two = fillRows(templateById('fq0208')!.rows, [sample(1, { dimensions: [dim('H', 50.1), dim('H', 14.2)] })])
    expect(two.filter((r) => r.label === 'H').map((r) => [r.readings[0]?.text, r.missing])).toEqual([['50.1', false], ['14.2', false]])
    const again = fillRows(templateById('fq0205')!.rows, [sample(1, { dimensions: [dim('A', 120, 'Fail'), dim('A', 100)] })])
    expect(again.filter((r) => r.label === 'A').map((r) => [r.readings[0]?.text, r.readings[0]?.fail])).toEqual([['120', true], ['100', false]])
  })

  it('puts a dimension recorded under a longer name on the row its code names', () => {
    const named = (names: string[]) => sample(1, { dimensions: names.map((name, i) => ({ name, nominal: i, tolPlus: 1, tolMinus: 1, unit: 'mm', actual: i, status: 'Pass' })) })
    const reading = (rows: ReturnType<typeof fillRows>, label: string) => rows.find((r) => r.label === label)?.readings[0]?.text
    const t = templateById('fq0205')!
    const rows = fillRows(t.rows, [named(['Width A', 'B (Depth)', 'C-flange', 'Radius R 2', 'Angle 90°', 'Web height'])])
    expect([reading(rows, 'A'), reading(rows, 'B'), reading(rows, 'C'), reading(rows, 'R2'), reading(rows, 'Angel')]).toEqual(['0', '1', '2', '3', '4'])
    // Only what names no row of the form is added under it.
    expect(rows.slice(t.rows.length).map((r) => r.label)).toEqual(['Web height'])
    // The form's own name wins over a code: "A" takes the row, "Width A" is added under it.
    const both = fillRows(t.rows, [named(['Width A', 'A'])])
    expect(reading(both, 'A')).toBe('1')
    expect(both.slice(t.rows.length).map((r) => r.label)).toEqual(['Width A'])
    // The welding form: D1(Left) on D 1; a word names a row the form has as a word.
    const weld = fillRows(templateById('fpd0307')!.rows, [named(['D1(Left)', 'D2 (Right)'])])
    expect([reading(weld, 'D 1'), reading(weld, 'D 2')]).toEqual(['0', '1'])
    expect(reading(fillRows(templateById('fq0217')!.rows, [named(['Slot width'])]), 'SLOT')).toBe('0')
    // A small word is no code: "a" does not take row A.
    expect(reading(fillRows(t.rows, [named(['width of a flange'])]), 'A')).toBeUndefined()
  })

  it('works out the quantities, the decision and the remarks', () => {
    const held = sample(2, { defects: [{ defectName: 'Scratch', qty: 2, disposition: 'Hold', notes: '' }, { defectName: 'Burr', qty: 1, disposition: 'Scrap', notes: '' }] })
    expect(sheetQuantities(900, [sample(1), held])).toEqual({ total: '900', sample: '10', accepted: '7', rejected: '1', hold: '2', repair: '0' })
    // With no sample nothing was counted: blank, not zero.
    expect(sheetQuantities(900, [])).toEqual({ total: '900', sample: '', accepted: '', rejected: '', hold: '', repair: '' })
    expect(sampleDecision(held)).toBe('Rejected')
    expect(sampleDecision(sample(1))).toBe('Out of tol.')
    expect(sampleDecision(sample(1, { dimensions: [] }))).toBe('Accepted')
    expect(defectRemarks([held, held])).toBe('Scratch ×4 (Hold); Burr ×2 (Scrap)')
  })

  it('puts each sample under the hour it was recorded in, and the rest on a page of their real times', () => {
    const t = templateById('fq0205')!
    const samples = [at('08:00'), at('09:47'), at('09:59'), at('15:59'), at('16:00'), at('21:05')]
    expect(timePages(samples, TZ)).toEqual([
      { hours: true, columns: [0, 1, null, null, null, null, null, 3] },
      { hours: false, columns: [2, 4, 5, null, null, null, null, null] },
    ])
    const pages = buildFormSheet(t, record(samples), { timeZone: TZ, lengthCheck: true })
    expect(pages.map((p) => p.name)).toEqual(['F-Q-02-05 (1)', 'F-Q-02-05 (2)', 'Length check'])
    expect(text(pages[0])).toEqual(expect.arrayContaining(['STAM Upright - Check Sheet\nModel: XL Upright', '50001-A', 'XL Upright 100x70 (UP10070)', '10/11/2026', '2 mm', '8:00 AM', '10:00 AM', '3:00 PM', 'F-Q-02-05', 'ISSUE NO.: 02', '30/06/2022', '900', '30']))
    expect(text(pages[1])).toEqual(expect.arrayContaining(['9:59 AM', '4:00 PM', '9:05 PM']))
    expect(text(pages[1])).not.toContain('10:00 AM')
    expect(text(pages[2])).toEqual(expect.arrayContaining(['Length Dimension Check', 'U12', '9600 mm', 'Total Length']))
    // The column of 9:00 holds the first reading of the hour, and 10:00 stays empty.
    const under = (page: GPage, head: string, row: string) => {
      const c = page.cells.find((x) => x.v === head)!.c
      const r = page.cells.find((x) => x.c === 0 && x.v === row)!.r
      return page.cells.find((x) => x.c === c && x.r === r)!.v
    }
    expect([under(pages[0], '9:00 AM', 'A'), under(pages[0], '10:00 AM', 'A')]).toEqual(['100.2', ''])
    for (const page of pages) {
      // Every cell sits inside the grid.
      for (const c of page.cells) {
        expect(c.c + (c.cs ?? 1)).toBeLessThanOrEqual(page.cols.length)
        expect(c.r + (c.rs ?? 1)).toBeLessThanOrEqual(page.rows.length)
      }
    }
    // A night's samples have no hour on the form: one page, of their own times.
    expect(timePages([at('22:00'), at('02:00')], TZ).map((p) => p.hours)).toEqual([false])
    // Every sample stands in exactly one column, however many there are.
    const many = Array.from({ length: 40 }, (_, i) => at(`${String(i % 24).padStart(2, '0')}:30`))
    expect(timePages(many, TZ).flatMap((p) => p.columns.filter((i) => i !== null)).sort((a, b) => a! - b!)).toEqual(many.map((_, i) => i))
  })

  it('fills the always-OK row for every sample, and for none when the item was held or failed', () => {
    const t = templateById('fq0205')!
    const clean = sample(1, { dimensions: [{ name: 'A', nominal: 100, tolPlus: 1, tolMinus: 1, unit: 'mm', actual: 100.2, status: 'Pass' }] })
    const row = (samples: InspectionSheetSample[]) => formRows(t, record(samples)).find((r) => r.label === 'SH1')!
    expect(row([clean, clean])).toMatchObject({ ok: true, read: { text: 'OK' }, readings: [{ text: 'OK' }, { text: 'OK' }] })
    // With no sample at all the field is still OK, as the form's rule says.
    expect(row([])).toMatchObject({ read: { text: 'OK' }, readings: [] })
    const blank = { read: { text: '', hole: true }, readings: [{ text: '', hole: true }, { text: '', hole: true }] }
    expect(row([clean, { ...clean, defects: HELD }])).toMatchObject(blank)
    // The second sample's step is out of tolerance.
    expect(row([clean, sample(2)])).toMatchObject(blank)
    // What was measured on the row stays when OK does not.
    const measured = { ...clean, defects: HELD, dimensions: [{ name: 'SH1', nominal: 9.5, tolPlus: 1, tolMinus: 1, unit: 'mm', actual: 9.6, status: 'Pass' }] }
    expect(row([measured])).toMatchObject({ read: { text: '9.6' }, readings: [{ text: '9.6' }] })
    expect(formRows(t, null).find((r) => r.label === 'SH1')).toMatchObject({ read: null })
  })

  it('writes the Decision OK on the forms where it always is, and leaves it blank for a held item', () => {
    const t = templateById('fq0218')!
    const clean = at('09:00', { dimensions: [] })
    const decision = (samples: InspectionSheetSample[], form = t) => {
      const [page] = buildFormSheet(form, record(samples), { timeZone: TZ })
      const r = page.cells.find((c) => c.v === 'Decision')!.r
      return page.cells.filter((c) => c.r === r && c.c >= 3 && c.c <= 10).map((c) => [c.v, c.hole ?? false])[1]
    }
    expect(decision([clean])).toEqual(['OK', false])
    expect(decision([{ ...clean, defects: HELD }])).toEqual(['', true])
    expect(decision([{ ...clean, defects: HELD }], templateById('fq0205')!)).toEqual(['Hold', false])
  })

  it('takes one of two rows that stand for each other as enough', () => {
    const t = templateById('fq0217')!
    const rows = formRows(t, record([sample(1, { dimensions: [{ name: 'L<3000', nominal: 2400, tolPlus: 1, tolMinus: 1, unit: 'mm', actual: 2400, status: 'Pass' }] })]))
    expect(rows.filter((r) => r.label.startsWith('L')).map((r) => r.missing)).toEqual([false, false])
    expect(rows.find((r) => r.label === 'C')!.missing).toBe(true)
  })

  it('comes out blank, with the paper’s hours, when there is no session', () => {
    for (const t of FORM_TEMPLATES) {
      const [page] = buildFormSheet(t, null, { timeZone: TZ })
      expect(text(page)).toEqual(expect.arrayContaining([t.code, t.kind === 'welding' ? '15:00' : '3:00 PM']))
      // No cell lies over another.
      const taken = new Set<string>()
      for (const c of page.cells) for (let r = c.r; r < c.r + (c.rs ?? 1); r++) for (let k = c.c; k < c.c + (c.cs ?? 1); k++) {
        expect(taken.has(`${r}:${k}`), `${t.id} ${r}:${k}`).toBe(false)
        taken.add(`${r}:${k}`)
      }
    }
  })

  it('puts the welding form’s defects under their codes, the rest in the remarks', () => {
    const t = templateById('fpd0307')!
    const x = sample(1, { dimensions: [{ name: 'D1', nominal: 3, tolPlus: 0.5, tolMinus: 0.5, unit: 'mm', actual: 3.2, status: 'Pass' }], defects: [{ defectName: 'WD3 - تقطيع خط اللحام', qty: 2, disposition: 'Repair', notes: '' }, { defectName: 'زوايا مفتوحة', qty: 1, disposition: 'Hold', notes: '' }, { defectName: 'Spatter', qty: 4, disposition: 'Repair', notes: '' }] })
    const [page] = buildFormSheet(t, record([x], { process: 'welding' }), { timeZone: TZ })
    const cells = text(page)
    expect(cells).toEqual(expect.arrayContaining(['XL Beams', '45/2026', '3.2', 'Remarks : Spatter ×4 (Repair)']))
    // A piece on hold: the visual inspection is not marked OK.
    expect(cells).not.toContain('OK')
    expect(text(buildFormSheet(t, record([{ ...x, defects: [] }]), { timeZone: TZ })[0])).toContain('OK')
    const qtyLeftOf = (code: string) => {
      const cell = page.cells.find((c) => c.v === code)!
      return page.cells.filter((c) => c.r === cell.r && c.c < cell.c).sort((a, b) => b.c - a.c)[1].v
    }
    expect(qtyLeftOf('WD3')).toBe('2')
    expect(qtyLeftOf('WD7')).toBe('1')
  })

  it('suggests the form from the item, the process and the factory', () => {
    const of = (item: string, process = 'forming', factory = 'Factory 2') => suggestTemplate({ item, process, factory, machine: '' })
    expect(of('XL Upright 100x70')).toBe('fq0205')
    expect(of('XL Upright NP 100')).toBe('fq0206')
    expect(of('XL Upright NP 100', 'forming', 'Factory 4')).toBe('fq0208')
    expect(of('Boxed Beam 2700')).toBe('fq0209')
    expect(of('Mesh shelf 1200')).toBe('fq0213')
    expect(of('Shuttle Rail 5000')).toBe('fq0218')
    expect(of('XL Beam 2700', 'welding')).toBe('fpd0307')
    expect(of('Longspan beam double', 'welding')).toBe('fpd0310')
    expect(of('Longspan beam', 'welding')).toBeNull()
    expect(of('Base plate')).toBeNull()
  })
})

describe('the Inspection Sheet', () => {
  it('has a row for every item, sixteen to a page, the first-off OK and the coil empty', () => {
    const records = Array.from({ length: 18 }, (_, i) => record([sample(1, { dimensions: [] })], { key: `k${i}`, workCenterCode: String(30 + i) }))
    const pages = buildDailySheet(records)
    expect(pages).toHaveLength(2)
    expect(text(pages[0])).toEqual(expect.arrayContaining(['Inspection Sheet', 'Date: 10/11/2026', 'Factory: Factory 2', 'F - Q - 02 - 04', '30', '45', '50001-A', '45/2026', '900', 'OK', 'Hany Fathy']))
    expect(text(pages[0])).not.toContain('46')
    expect(text(pages[0])).not.toContain('C-1')
    expect(text(pages[1])).toContain('47')
    expect(text(buildDailySheet(null)[0])).toContain('Date: ')
  })

  it('leaves the first-off of a held item blank and marked', () => {
    const [page] = buildDailySheet([record([sample(1, { dimensions: [], defects: HELD })]), record([], { key: 'k2' })])
    const offs = page.cells.filter((c) => c.c === 5 && c.cs === 1).slice(1, 3)
    expect(offs.map((c) => [c.v, c.hole])).toEqual([['', true], ['OK', false]])
  })
})

it('filters a non-standard sheet by factory day and coil and marks every page', () => {
  const design = { name: 'QC', label: 'Run', definition: { columns: [{ field: 'quantity' as const, label: 'Qty' }] } }
  const data = session([...Array.from({ length: 13 }, (_,i) => sample(i)), sample(13, { coils: [], sampleQty: 80 }),
    sample(14, { sampleQty: 92, recordedAt: '2026-11-10T23:00:00Z' })])
  const pages = buildCustomSheet(design, data, TZ, '10/11/2026', 'C-1')
  expect(pages).toHaveLength(2)
  for (const page of pages) expect(text(page)).toContain('Non-standard, not an issued form')
  expect(pages.flatMap(text).filter(v => v === '5')).toHaveLength(13)
  expect(pages.flatMap(text)).not.toContain('92')
  expect(pages.flatMap(text)).not.toContain('80')
  expect(buildCustomSheet(design, data, TZ).flatMap(text)).toContain('92')
})

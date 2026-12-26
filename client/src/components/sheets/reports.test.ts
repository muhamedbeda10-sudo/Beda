import { describe, expect, it } from 'vitest'
import type { FormRecord, InspectionSheetPt, InspectionSheetSample } from '@qc/shared/inspectionSheets'
import { GridBuilder, type GPage } from './grid'
import { reportNotes } from './notes'
import { buildPtReport, buildVtReport, ptTotals, vtDefectRow } from './reports'
import { formLines, pagesOfLines, papersOf } from './selection'

const TZ = 'Africa/Cairo'
const pt = (over: Partial<InspectionSheetPt> = {}): InspectionSheetPt => ({
  cleanerLot: 'CL1', penetrantLot: 'PN1', developerLot: 'DV1', cleanerName: 'Cleaner X', penetrantName: 'Penetrant X', developerName: 'Developer X', connectorCoil: 'CN1', sampleSize: '', indicationType: '', indicationSize: '', finalResult: '', notes: '',
  lengths: [{ lengthMm: 70, accepted: true }, { lengthMm: 80.5, accepted: false }], ...over,
})
const dim = (name: string, actual: number, status: 'Pass' | 'Fail' = 'Pass') => ({ name, nominal: 4, tolPlus: 1, tolMinus: 1, unit: 'mm', actual, status })
const sample = (hm: string, over: Partial<InspectionSheetSample> = {}): InspectionSheetSample => ({
  index: 1, recordedAt: `2026-11-10T${hm}:00+02:00`, inspectorName: 'Insp', sampleQty: 2, drawing: 'D', coils: [{ coilNumber: 'C1', thickness: 2 }],
  dimensions: [dim('Gap', 1), dim('Throat', 4.1), dim('Leg', 5.2)], defects: [], ...over,
})
const record = (over: Partial<FormRecord> = {}): FormRecord => ({
  key: 'k1', day: '2026-11-10', sessionIds: ['s'], orderNumber: '50001-A', customer: '', item: 'Beam', itemCode: 'B1', workCenterCode: '10', machine: '10-Weld', factory: 'Factory 2', process: 'welding',
  drawing: 'D', pivot: '45/2026', thicknessMm: 2, colour: '', inspectorName: 'Insp', quantity: 20, quantityFrom: 'production', rejectedBefore: 0, otherDays: [], samples: [sample('09:00', { pt: pt() })], ...over,
})
const defect = (defectName: string, qty: number) => ({ defectName, qty, disposition: 'Repair', notes: '' })
/** The texts of the row that starts with a label. */
const row = (page: GPage, label: string) => {
  const at = page.cells.find((c) => c.v === label)!
  return page.cells.filter((c) => c.r === at.r).map((c) => c.v ?? '')
}
const texts = (pages: GPage[]) => pages.flatMap((p) => p.cells.map((c) => c.v ?? ''))

describe('the penetrant report', () => {
  it('puts each test under its hour, a tested length to a piece, and adds the day up', () => {
    const r = record({ samples: [sample('09:00', { pt: pt() }), sample('10:00'), sample('11:00', { pt: pt({ penetrantLot: 'PN2', lengths: [{ lengthMm: 60, accepted: true }] }) })] })
    const [page, ...more] = buildPtReport(r, TZ)
    expect(more).toEqual([])
    expect(page.portrait).toBe(true)
    expect(row(page, '9:00')).toEqual(['9:00', '2', '70 ; 80.5 mm', '', '', '1', '1', 'Reject / Repair'])
    // A sample with no test leaves its hour empty.
    expect(row(page, '10:00')).toEqual(['10:00', '', '', '', '', '', '', ''])
    expect(row(page, '11:00')).toEqual(['11:00', '1', '60 mm', '', '', '1', '0', 'Accept'])
    expect(texts([page])).toContain('PN1, PN2')
    expect(ptTotals(r)).toEqual({ tested: 3, accepted: 2, rejected: 1, percent: 15 })
    expect(texts([page])).toContain('15 %')
  })

  it('keeps what an older record typed', () => {
    const [page] = buildPtReport(record({ samples: [sample('09:00', { pt: pt({ sampleSize: '4 pcs', indicationType: 'Linear', indicationSize: '2', finalResult: 'Repaired' }) })] }), TZ)
    expect(row(page, '9:00')).toEqual(['9:00', '4 pcs', '70 ; 80.5 mm', 'Linear', '2', '1', '1', 'Repaired'])
  })

  it('is blank without a record, with the values the paper prints', () => {
    const [page] = buildPtReport(null, TZ)
    expect(page.name).toBe('F-PD-03-12')
    expect(row(page, '8:00').slice(1).join('')).toBe('')
    expect(texts([page])).toEqual(expect.arrayContaining(['1000 Lux', 'Min. 5 %', '7/7/2025']))
    expect(page.cells.some((c) => c.hole)).toBe(false)
  })

  it('says what is missing before printing', () => {
    expect(reportNotes('fpd0312', record({ samples: [sample('09:00')] }), TZ).problems).toEqual(['PT report: no penetrant test was recorded on this day'])
    expect(reportNotes('fpd0312', record({ samples: [sample('09:00', { pt: pt({ lengths: [] }) })] }), TZ).problems).toEqual(['PT report: 1 penetrant test has no tested length recorded and is not on the report'])
    expect(reportNotes('fpd0312', record({ samples: [sample('09:00', { pt: pt({ cleanerName: '' }) })] }), TZ).info.join()).toMatch(/left blank: Cleaner/)
    expect(reportNotes('fpd0312', record(), TZ).problems).toEqual([])
    expect(reportNotes('fpd0312', record({ quantity: 1000 }), TZ).problems).toEqual(['PT report: 2 tested of 1000, under the form’s 5 %'])
    expect(reportNotes('fpd0312', record({ quantity: null }), TZ).problems).toEqual(['PT report: blank: Total Manfactured QTY, Sample %'])
  })
})

describe('the visual inspection report', () => {
  it('writes the welding dimensions and the defects under their hours, and loses no defect', () => {
    const r = record({ samples: [sample('09:00', { defects: [defect('Spatter', 2), defect('Burn mark', 1)] }), sample('10:00', { dimensions: [dim('Leg', 7, 'Fail')], defects: [defect('WD2', 3)] })] })
    const [page] = buildVtReport(r, TZ)
    const at = (label: string) => row(page, label)
    expect(at('Throat')).toEqual(['Throat', '± 1', '', '4.1', '', '', '', '', '', ''])
    expect(at('Leg')).toEqual(['Leg', '± 1', '', '5.2', '7', '', '', '', '', ''])
    expect(at('Spatter/غلو')).toEqual(['Spatter/غلو', '', '2', '', '', '', '', '', ''])
    expect(at('Porosity/بخبخه')).toEqual(['Porosity/بخبخه', '', '', '3', '', '', '', '', ''])
    expect(at('Burn mark')).toEqual(['Burn mark', '', '1', '', '', '', '', '', ''])
  })

  it('knows a defect by its English, its Arabic or its code, and a dimension’s fault is not the weld’s', () => {
    expect(['Undercut', 'تآكل المعدن', 'WD1', 'بخبخة لحام', 'Lack of fusion', 'شرخ'].map(vtDefectRow)).toEqual([6, 6, 0, 1, 3, 2])
    expect(['WD9', 'WD10', 'ترحيل الابعاد', 'Scratch', 'زوايا مغلوقة', 'WD8', 'Excess penetration', 'اختراق زائد', 'اختراق زايد'].map(vtDefectRow)).toEqual(Array(9).fill(-1))
    expect(['Over-lap', 'Under-cut', 'شروخ', 'مقاس اصغر من المطلوب', 'غَلو', 'غلو/Spatter', 'Excess spatter'].map(vtDefectRow)).toEqual([5, 6, 2, 8, 0, 0, 0])
  })

  it('names the coils, the connector’s with them, more than three in the last place', () => {
    const coils = ['C1', 'C2', 'C3'].map((coilNumber) => ({ coilNumber, thickness: 2 }))
    expect(texts(buildVtReport(record({ samples: [sample('09:00', { coils, pt: pt() })] }), TZ))).toEqual(expect.arrayContaining(['P1. C1', 'P2. C2', 'P3. C3, CN1']))
  })

  it('leaves out no reading of the weld: a second one has a row of its own', () => {
    const r = record({ samples: [sample('09:00', { dimensions: [dim('Leg 1', 5), dim('Leg 2', 9, 'Fail'), dim('Throat L', 4), dim('Throat R', 8, 'Fail'), dim('Gap', 1), dim('Length', 1200)] })] })
    const [page] = buildVtReport(r, TZ)
    const failed = page.cells.filter((c) => c.color === '#C00000').map((c) => c.v)
    expect(failed.sort()).toEqual(['8', '9'])
    expect(texts([page])).toEqual(expect.arrayContaining(['5', '4', '1', 'Leg 2']))
    expect(texts([page])).not.toContain('1200')
    const odd = record({ samples: [sample('09:00', { dimensions: [dim('Gap', 1), dim('Fit_up', 9, 'Fail'), dim('Fit – up', 8, 'Fail'), dim('Leg', 4), dim('LegL', 5), dim('LegR', 7, 'Fail'), dim('Length', 1210, 'Fail')] })] })
    expect(buildVtReport(odd, TZ)[0].cells.filter((c) => c.color === '#C00000').map((c) => c.v).sort()).toEqual(['7', '8', '9'])
    // What is not of the weld is on the main sheet, and said.
    expect(reportNotes('fpd0313', odd, TZ).info).toContain('VT report: out of tolerance, and on the main sheet only: Length')
    const twice = buildVtReport(record({ samples: [sample('09:00', { dimensions: [dim('Leg', 5), dim('Leg', 9, 'Fail')] })] }), TZ)
    expect(twice[0].cells.filter((c) => c.color === '#C00000').map((c) => c.v)).toEqual(['9'])
  })

  it('names a sample outside the paper’s hours on each report that prints it', () => {
    const r = record({ samples: [sample('09:00', { pt: pt() }), sample('09:30'), sample('21:10')] })
    const vt = reportNotes('fpd0313', r, TZ)
    expect(vt.problems.join()).toMatch(/recorded outside the form’s hours \(9:10 PM\)/)
    expect(vt.info.join()).toMatch(/more than one sample in an hour/)
    // Neither of them was tested: the PT report has nothing to say of them.
    expect(reportNotes('fpd0312', r, TZ).problems).toEqual([])
  })

  it('names a reading that was not recorded', () => {
    expect(reportNotes('fpd0313', record({ samples: [sample('09:00', { dimensions: [dim('Leg', 5)] })] }), TZ).problems).toEqual(['VT report: no reading was recorded for Fit up - Gap, Throat'])
  })
})

describe('the papers of an item', () => {
  it('offers the reports at the welding stations only, and always prints one paper', () => {
    const all = { main: false, reports: ['fpd0313', 'fpd0312'] }
    expect(papersOf('Factory 2', '10', all)).toEqual({ main: false, reports: ['fpd0313', 'fpd0312'] })
    expect(papersOf('Factory 2', '8', all)).toEqual({ main: true, reports: [] })
  })

  it('prints each item’s reports after its main sheet, and says only what the printed papers need', () => {
    const lines = formLines([record(), record({ key: 'k2', workCenterCode: '31' })], {}, TZ, { main: true, reports: ['fpd0312'] })
    const names = pagesOfLines(lines, { timeZone: TZ, lengthCheck: false }).map((p) => `${p.name} ${p.portrait ? 'standing' : 'lying'}`)
    expect(names).toEqual(['F-PD-03-07 lying', 'F-PD-03-12 standing', 'Inspection Sheet lying'])
    expect(formLines([record()], {}, TZ).flatMap((l) => [...l.notes.problems, ...l.notes.info]).some((x) => /PT|VT/.test(x))).toBe(false)
  })

  it('a report fits its page', () => {
    for (const page of [...buildPtReport(record(), TZ), ...buildVtReport(record(), TZ)]) expect(page.rows.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(273.5)
    expect(new GridBuilder('x', [1], true).page().portrait).toBe(true)
  })
})

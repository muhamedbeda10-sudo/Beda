// ============================================================================
// Forms: the welding stations' two reports, printed with the main welding
// sheet: the visual inspection (VT, F-PD-03-13) and the liquid penetrant test
// (PT, F-PD-03-12). Both stand on the page. They are filled from the same
// samples as the main sheet, each under its hour; the values the paper prints
// for the process are the paper's own. What the application does not record
// (the WPS, the welder's number, the status after a repair) is left to be
// written by hand, and is said before printing.
// ============================================================================

import type { FormRecord, InspectionSheetPt, InspectionSheetSample } from '@qc/shared/inspectionSheets'
import { distinct, fillRows, nameOf, particulars, readingStyle, sheetNumber, sheetQuantities, sheetTime, timePages, type TimePage } from './build'
import { GridBuilder, PAGE_W_MM, type CellStyle, type GPage } from './grid'
import { NEW_LOGO, PT_FORM, VT_FORM, WELD_DEFECTS, type FormRow } from './templates'

export type ReportId = 'fpd0313' | 'fpd0312'

const GREY = '#D9D9D9'
const BAND = '#F2F2F2'
const NAME: CellStyle = { bold: true, size: 9, align: 'left', fill: GREY }
const HEAD: CellStyle = { bold: true, size: 9, fill: GREY }
const VALUE: CellStyle = { size: 9 }
const PRINTED: CellStyle = { bold: true, size: 9 }
/** A cell that holds a value, by what it holds; what the paper prints for the process is not one. */
const named = (name: string, style: CellStyle): CellStyle => (style === PRINTED ? style : { ...style, name })
const HOURS = ['8:00', '9:00', '10:00', '11:00', '12:00', '1:00', '2:00', '3:00']

/** The welding dimensions the VT report asks for, by the names they may be recorded under. */
const VT_ROWS: FormRow[] = [
  { label: 'Fit up - Gap', tol: '', aka: ['Gap', 'Fit up', 'Root gap'] },
  { label: 'Throat', tol: '', aka: ['Weld throat', 'Throat thickness'] },
  { label: 'Leg', tol: '', aka: ['Leg length', 'Weld leg'] },
]

/** The VT report's defects, each with the words a recorded defect is known by. */
const VT_DEFECTS: { label: string; words: string[] }[] = [
  { label: 'Spatter/غلو', words: ['spatter', ' غلو ', ' الغلو '] },
  { label: 'Porosity/بخبخه', words: ['porosity', 'بخبخ'] },
  { label: 'Crack/شرخ', words: ['crack', 'شرخ', 'شروخ'] },
  { label: 'Lack of Fusion/ نقص او عدم انصهار', words: ['fusion', 'انصهار'] },
  { label: 'Lack of Penetration/ عدم او نقص اختراق او غرز', words: ['penetration', 'اختراق', 'غرز'] },
  { label: 'Over lap/ عدم اندماج', words: ['overlap', 'over lap', 'اندماج'] },
  { label: 'Undercut/ تآكل في حافة المعدن الأساسي', words: ['undercut', 'under cut', 'تاكل'] },
  { label: 'Oversize/ مقاس أكبر من المطلوب', words: ['oversize', 'over size', 'اكبر من'] },
  { label: 'Undersize/ مقاس اقل من المطلوب', words: ['undersize', 'under size', 'اقل من', 'اصغر من'] },
  { label: 'Shifting/ ترحيل أو انحراف اللحام', words: ['shifting', 'ترحيل', 'انحراف'] },
]
const LACK_OF_PENETRATION = VT_DEFECTS.findIndex((d) => d.label.startsWith('Lack of Penetration'))

/** A name to compare: its words one space apart, and Arabic letters written one way (no vowel marks, one alef, one final ha). */
const plain = (s: string) => s.toLowerCase().normalize('NFC').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}]+/gu, ' ')

/**
 * The report's row a recorded defect belongs to; -1 when it names none of them.
 * A code of the main sheet (WD1, WD2…) is known by the words it stands for
 * there. What is said of the dimensions (ابعاد) is not a defect of the weld.
 */
export function vtDefectRow(name: string): number {
  const code = /^\s*WD\s*0?(\d{1,2})\b/i.exec(name)
  const words = plain(` ${name} ${code ? (WELD_DEFECTS.find((w) => w.code === `WD${code[1]}`)?.ar ?? '') : ''} `)
  if (words.includes('ابعاد')) return -1
  const at = VT_DEFECTS.findIndex((d) => d.words.some((w) => words.includes(w)))
  // Too much penetration is not a lack of it.
  return at === LACK_OF_PENETRATION && /excess|over|زائد|زايد|زياده/.test(words) ? -1 : at
}

/** The day's penetrant tests: a sample counts once a length of its weld was tested. */
export const testedSamples = (r: FormRecord): (InspectionSheetSample & { pt: InspectionSheetPt })[] =>
  r.samples.filter((x): x is InspectionSheetSample & { pt: InspectionSheetPt } => (x.pt?.lengths.length ?? 0) > 0)

export interface PtTotals {
  tested: number
  accepted: number
  rejected: number
  /** Of what was made that day; null when that is not known. */
  percent: number | null
}

/** Each tested length is one tested piece, as the application counts them against the 5%. */
export function ptTotals(r: FormRecord): PtTotals {
  const lengths = testedSamples(r).flatMap((x) => x.pt.lengths)
  const accepted = lengths.filter((l) => l.accepted).length
  return { tested: lengths.length, accepted, rejected: lengths.length - accepted, percent: r.quantity ? (lengths.length / r.quantity) * 100 : null }
}

/** A dimension of the weld, by its name: "Leg 2", "LegR", "Throat R", "Fit-up", "Fit_up". */
const WELD_DIMENSION = /gap|throat|fit\P{L}*up|(^|\P{L})leg(s|[lr]h?|left|right)?(\P{L}|$)/iu

/**
 * The dimensions the VT report asks for, as recorded. A second reading of one
 * ("Leg 2", "Throat R") follows as a row of its own: none is left out. The
 * item's other dimensions are on its main sheet.
 */
export const vtRows = (r: FormRecord) => fillRows(VT_ROWS, r.samples).filter((row, i) => i < VT_ROWS.length || WELD_DIMENSION.test(row.label))

/** The dimensions out of tolerance that the VT report has no row for: they are on the main sheet alone. */
export const vtLeftOut = (r: FormRecord): string[] => fillRows(VT_ROWS, r.samples).filter((row, i) => i >= VT_ROWS.length && !WELD_DIMENSION.test(row.label) && row.readings.some((x) => x?.fail)).map((row) => row.label)

/** The coils of the day's samples, the connector's with them. */
export const heatNumbers = (r: FormRecord): string[] => distinct(r.samples.flatMap((x) => [...x.coils.map((c) => c.coilNumber), x.pt?.connectorCoil ?? '']))

const band = (g: GridBuilder, title: string, mark: string, logoTo: number, departmentFrom: number) => {
  const last = g.cols.length - 1
  const a = g.row(11)
  g.put(a, 0, logoTo, '', { border: false, fill: BAND })
  g.image(NEW_LOGO, a, 0, logoTo)
  if (departmentFrom > logoTo + 1) g.put(a, logoTo + 1, departmentFrom - 1, '', { border: false, fill: BAND })
  g.put(a, departmentFrom, last, 'Quality Department', { bold: true, size: 13, border: false, fill: BAND })
  g.put(g.row(7), 0, last, title, { bold: true, size: 13, border: false, fill: BAND })
  g.put(g.row(6), 0, last, mark, { bold: true, size: 11, border: false, fill: BAND })
}
const gap = (g: GridBuilder, height: number) => g.put(g.row(height), 0, g.cols.length - 1, '', { border: false })
const heads = (page: TimePage, samples: InspectionSheetSample[], timeZone: string) =>
  page.columns.map((at, i) => (page.hours ? HOURS[i] : at === null ? '' : sheetTime(samples[at].recordedAt, timeZone)))
const pageName = (code: string, n: number, of: number) => (of > 1 ? `${code} (${n + 1})` : code)

/** The rows given what is left of the page, within what a row wants. */
function spread(g: GridBuilder, rows: number[], min: number, max: number): void {
  const fixed = g.rows.reduce((n, h, i) => (rows.includes(i) ? n : n + h), 0)
  const each = Math.min(max, Math.max(min, (PAGE_W_MM - fixed) / rows.length))
  for (const i of rows) g.rows[i] = each
}

/** The liquid penetrant report (PT): the day's tested weld lengths under their hours, the consumables' lots and the totals. */
export function buildPtReport(r: FormRecord | null, timeZone: string): GPage[] {
  const samples = r ? testedSamples(r) : []
  const p = r ? particulars(r) : null
  const totals = r ? ptTotals(r) : null
  const lot = (of: 'cleanerLot' | 'penetrantLot' | 'developerLot') => distinct(samples.map((x) => x.pt[of])).join(', ')
  const product = (of: 'cleanerName' | 'penetrantName' | 'developerName') => distinct(samples.map((x) => x.pt[of])).join(', ')
  const hole = (v: string): CellStyle => ({ ...VALUE, hole: r !== null && v === '' })
  const notes = distinct(samples.map((x) => x.pt.notes)).join('; ')
  const pages = timePages(samples, timeZone)
  return pages.map((page, n) => {
    const g = new GridBuilder(pageName(PT_FORM.code, n, pages.length), [8.4, 7.7, 8.9, 9.9, 8.9, 8.9, 8.9, 9.7, 9.9, 8.9, 10.9, 8.9, 8.9], true)
    band(g, 'Liquid Penetrant - Report', '(PT)', 4, 9)
    gap(g, 5)
    const flexible: number[] = []
    const line = (height = 7) => { const i = g.row(height); flexible.push(i); return i }
    // A name and its value at the left; at the right the same, its value from the column given.
    const pair = (left: [string, string, CellStyle], right: [string, string, CellStyle], nameTo: number) => {
      const i = line()
      g.put(i, 0, 3, left[0], NAME)
      g.put(i, 4, 6, left[1], named(left[0], left[2]))
      g.put(i, 7, nameTo, right[0], NAME)
      g.put(i, nameTo + 1, 12, right[1], named(right[0], right[2]))
    }
    const v = (value: string): [string, CellStyle] => [value, hole(value)]
    pair(['Order', ...v(p?.order ?? '')], ['Factory', ...v(r?.factory ?? '')], 7)
    pair(['Drawing NO', ...v(p?.drawing ?? '')], ['Surface condition', 'As welded', PRINTED], 8)
    pair(['Light intensity', '1000 Lux', PRINTED], ['Surface temperature', 'Not less than 10 c , Not higher than 50 c.', PRINTED], 8)
    pair(['Method', 'Visible / Colour contrast', PRINTED], ['Weld type', 'Fillet', PRINTED], 8)
    pair(['Time after cleaning', 'Till Drying', PRINTED], ['Specs', 'ISO 3452-1 (G.principles) & ISO 23277 (Tolerances).', PRINTED], 7)
    const consumable = (left: [string, string, CellStyle], name: string, made: string, value: string) => {
      const i = line()
      g.put(i, 0, 3, left[0], NAME)
      g.put(i, 4, 6, left[1], named(left[0], left[2]))
      g.put(i, 7, 7, name, NAME)
      g.put(i, 8, 9, made, named(name, VALUE))
      g.put(i, 10, 10, 'lot/batch No', { ...NAME, size: 8 })
      g.put(i, 11, 12, value, { ...VALUE, hole: samples.length > 0 && value === '', name: `${name} · lot/batch No` })
    }
    consumable(['Penetrant time / Dwell time', '10 Min', PRINTED], 'Cleaner', product('cleanerName'), lot('cleanerLot'))
    consumable(['Developing time', '10 Min', PRINTED], 'Penetrant', product('penetrantName'), lot('penetrantLot'))
    consumable(['Date', ...v(p?.date ?? '')], 'Developer', product('developerName'), lot('developerLot'))
    const part = line()
    g.put(part, 0, 3, 'Part Description', NAME)
    g.put(part, 4, 12, p?.product ?? '', named('Part Description', hole(p?.product ?? '')))
    const inspector = distinct(samples.map((x) => x.inspectorName)).join(', ')
    pair(['PT Inspector', ...v(inspector)], ['Test Freq.', 'Min. 5 %', PRINTED], 8)
    gap(g, 5)

    const h0 = g.row(6)
    const h1 = g.row(6)
    g.put(h0, 0, 0, 'Time', HEAD, 2)
    g.put(h0, 1, 2, 'Sample Size', HEAD, 2)
    g.put(h0, 3, 4, 'Tested-Weld Length', HEAD, 2)
    g.put(h0, 5, 7, 'Interpretation', HEAD)
    g.put(h1, 5, 6, 'Type of indication', { ...HEAD, size: 8 })
    g.put(h1, 7, 7, 'Size', { ...HEAD, size: 8 })
    g.put(h0, 8, 10, 'Evaluation', HEAD)
    g.put(h1, 8, 8, 'Accept', { ...HEAD, size: 8 })
    g.put(h1, 9, 10, 'Reject / Repair', { ...HEAD, size: 8 })
    g.put(h0, 11, 12, 'Final Result', HEAD, 2)
    heads(page, samples, timeZone).forEach((time, i) => {
      const at = page.columns[i]
      const pt = at === null ? null : samples[at].pt
      const hour = time || `Row ${i + 1}`
      const ri = line()
      const accepted = pt?.lengths.filter((l) => l.accepted).length ?? 0
      const rejected = pt ? pt.lengths.length - accepted : 0
      g.put(ri, 0, 0, time, page.hours ? PRINTED : { ...PRINTED, name: `Time ${i + 1}` })
      g.put(ri, 1, 2, pt ? pt.sampleSize || String(pt.lengths.length) : '', named(`${hour} · Sample Size`, VALUE))
      g.put(ri, 3, 4, pt ? `${pt.lengths.map((l) => sheetNumber(l.lengthMm)).join(' ; ')} mm` : '', named(`${hour} · Tested-Weld Length`, VALUE))
      g.put(ri, 5, 6, pt?.indicationType ?? '', named(`${hour} · Type of indication`, VALUE))
      g.put(ri, 7, 7, pt?.indicationSize ?? '', named(`${hour} · Size`, VALUE))
      g.put(ri, 8, 8, pt ? String(accepted) : '', named(`${hour} · Accept`, VALUE))
      g.put(ri, 9, 10, pt ? String(rejected) : '', named(`${hour} · Reject / Repair`, rejected ? { ...VALUE, bold: true, color: '#C00000' } : VALUE))
      g.put(ri, 11, 12, pt ? pt.finalResult || (rejected ? 'Reject / Repair' : 'Accept') : '', named(`${hour} · Final Result`, VALUE))
    })
    g.put(g.row(17), 0, 12, `Remarks: ${notes}`, { bold: notes === '', size: 9, align: 'left', valign: 'top', name: 'Remarks', lead: 'Remarks: ' })
    g.put(g.row(6), 0, 12, 'For acceptance criteria, kindly refer to work instructions (WI-PD-03-03).', { bold: true, size: 8, align: 'left' })
    const t0 = g.row(11)
    const t1 = g.row(11)
    const sums: [string, string, number, number][] = [
      ['Total Manfactured QTY', sheetNumber(r?.quantity), 0, 1],
      ['Total Sample QTY', samples.length ? String(totals!.tested) : '', 2, 3],
      ['Sample %', samples.length && totals!.percent !== null ? `${sheetNumber(Math.floor((totals!.tested * 1000) / r!.quantity!) / 10)} %` : '', 4, 4],
      ['Accepted QTY', samples.length ? String(totals!.accepted) : '', 5, 6],
      ['Rejected/Repair QTY', samples.length ? String(totals!.rejected) : '', 7, 8],
    ]
    for (const [label, value, a, b] of sums) {
      g.put(t0, a, b, label, HEAD)
      g.put(t1, a, b, value, { ...VALUE, hole: r !== null && value === '', name: label })
    }
    g.put(t0, 9, 12, 'Status after Repair', HEAD)
    g.put(t1, 9, 9, 'Accepted', { ...HEAD, size: 8 })
    g.put(t1, 10, 10, '', named('Status after Repair · Accepted', VALUE))
    g.put(t1, 11, 11, 'Rejected', { ...HEAD, size: 8 })
    g.put(t1, 12, 12, '', named('Status after Repair · Rejected', VALUE))
    gap(g, 6)
    const f = g.row(7)
    ;([['Form Code', 0, 1, HEAD], [PT_FORM.code, 2, 4, PRINTED], ['Issue NO', 5, 6, HEAD], [PT_FORM.issue, 7, 8, PRINTED], ['Issue Date', 9, 10, HEAD], [PT_FORM.issueDate, 11, 12, PRINTED]] as [string, number, number, CellStyle][]).forEach(([text, a, b, style]) => g.put(f, a, b, text, style))
    spread(g, flexible, 6, 9.5)
    return g.page()
  })
}

/** The visual inspection report (VT): the welding dimensions and the defects found, each under its hour. */
export function buildVtReport(r: FormRecord | null, timeZone: string): GPage[] {
  const samples = r?.samples ?? []
  const p = r ? particulars(r) : null
  const q = r ? sheetQuantities(r.quantity, samples) : null
  const rows = r ? vtRows(r) : fillRows(VT_ROWS, [])
  const heats = r ? heatNumbers(r) : []
  const hole = (v: string): CellStyle => ({ ...VALUE, hole: r !== null && v === '' })
  // A defect that names none of the paper's rows follows under them, by its own name.
  const others = distinct(samples.flatMap((x) => x.defects.map((d) => d.defectName))).filter((name) => vtDefectRow(name) < 0)
  const quantity = (x: InspectionSheetSample, match: (name: string) => boolean) => x.defects.filter((d) => match(d.defectName)).reduce((n, d) => n + d.qty, 0)
  const defects = [
    ...VT_DEFECTS.map((d, i) => ({ label: d.label, extra: false, match: (name: string) => vtDefectRow(name) === i })),
    ...others.map((label) => ({ label, extra: true, match: (name: string) => name.trim() === label })),
  ]
  const pages = timePages(samples, timeZone)
  return pages.map((page, n) => {
    const g = new GridBuilder(pageName(VT_FORM.code, n, pages.length), [12.3, 9, 10, 9, 9, 9, 9, 9, 9, 9, 9], true)
    band(g, 'Visual inspection - Report', '(VT)', 2, 8)
    gap(g, 4)
    const flexible: number[] = []
    const line = () => { const i = g.row(7); flexible.push(i); return i }
    const pair = (left: [string, string, CellStyle], right: [string, string, CellStyle]) => {
      const i = line()
      g.put(i, 0, 1, left[0], NAME)
      g.put(i, 2, 3, left[1], named(left[0], left[2]))
      g.put(i, 4, 5, right[0], NAME)
      g.put(i, 6, 10, right[1], named(right[0], right[2]))
    }
    const v = (value: string): [string, CellStyle] => [value, hole(value)]
    pair(['Order NO', ...v(p?.order ?? '')], ['Welding process', 'MAG 135   Mechanized (    )       Semiautomatic (     )'.replace(/ /g, '\u00A0'), PRINTED])
    pair(['Drawing NO', ...v(p?.drawing ?? '')], ['Specs', 'ISO 17637 (VT) & ISO 5817 level B (Tolerances)', PRINTED])
    pair(['WPS NO', '', VALUE], ['Factory', ...v(r?.factory ?? '')])
    pair(['Weld type', 'Fillet', PRINTED], ['Date', ...v(p?.date ?? '')])
    const heat = line()
    g.put(heat, 0, 1, 'VT inspector', NAME)
    g.put(heat, 2, 3, p?.inspector ?? '', named('VT inspector', hole(p?.inspector ?? '')))
    g.put(heat, 4, 5, 'Heat.NO / Coil.NO', NAME)
    ;[[6, 7], [8, 9], [10, 10]].forEach(([a, b], i) => {
      // More coils than the paper's three places share the last.
      const text = (i === 2 ? heats.slice(2) : heats.slice(i, i + 1)).join(', ')
      g.put(heat, a, b, `P${i + 1}. ${text}`, { ...VALUE, align: 'left', bold: text === '', hole: i === 0 && samples.length > 0 && text === '', name: `Heat.NO / Coil.NO P${i + 1}`, lead: `P${i + 1}. ` })
    })
    const freq = line()
    g.put(freq, 0, 1, 'Test Freq.', NAME)
    g.put(freq, 2, 3, '100%', PRINTED)
    g.put(freq, 4, 6, 'Welder/Welding operator NO', NAME)
    g.put(freq, 7, 10, '', named('Welder/Welding operator NO', VALUE))
    const part = line()
    g.put(part, 0, 1, 'Part Description', NAME)
    g.put(part, 2, 10, p?.product ?? '', named('Part Description', hole(p?.product ?? '')))
    const strip = g.row(36)
    g.put(strip, 0, 10, '')
    g.image(VT_FORM.strip, strip, 0, 10)

    const times = heads(page, samples, timeZone)
    const dims = line()
    g.put(dims, 0, 1, 'Welding Dimensions', NAME)
    g.put(dims, 2, 2, 'Tolerance', HEAD)
    times.forEach((time, i) => g.put(dims, 3 + i, 3 + i, time, page.hours ? HEAD : { ...HEAD, name: `Time ${i + 1}` }))
    for (const row of rows) {
      const ri = line()
      g.put(ri, 0, 1, row.label, { ...NAME, fill: undefined, name: row.extra ? nameOf('Dimension', row.label) : undefined })
      g.put(ri, 2, 2, row.tol, { size: 9, name: row.ownTol ? nameOf('Tolerance', row.label) : undefined })
      page.columns.forEach((at, i) => {
        const reading = at === null ? null : (row.readings[at] ?? null)
        g.put(ri, 3 + i, 3 + i, reading?.text ?? '', { ...readingStyle(reading, at !== null && row.missing), name: nameOf(times[i] || `Column ${i + 1}`, row.label) })
      })
    }
    gap(g, 4)
    const head = line()
    g.put(head, 0, 2, 'Welding defects / Profile', NAME)
    times.forEach((time, i) => g.put(head, 3 + i, 3 + i, time, page.hours ? HEAD : { ...HEAD, name: `Defects · Time ${i + 1}` }))
    for (const d of defects) {
      const ri = line()
      g.put(ri, 0, 2, d.label, { ...NAME, size: 8, fill: undefined, name: d.extra ? nameOf('Defect', d.label) : undefined })
      page.columns.forEach((at, i) => {
        const found = at === null ? 0 : quantity(samples[at], d.match)
        g.put(ri, 3 + i, 3 + i, found ? sheetNumber(found) : '', named(nameOf(times[i] || `Column ${i + 1}`, d.label)!, VALUE))
      })
    }
    g.put(g.row(6), 0, 10, 'For acceptance criteria, kindly refer to work instructions (WI-PD-03-01)', { bold: true, size: 9, align: 'left', fill: GREY })
    gap(g, 3)
    const t0 = g.row(6)
    const t1 = g.row(7)
    const sums: [string, string, number, number][] = [
      ['First off', samples.length ? sheetTime(samples[0].recordedAt, timeZone) : '', 0, 0], ['Total QTY', q?.total ?? '', 1, 2], ['Accepted', q?.accepted ?? '', 3, 3], ['Rejected', q?.rejected ?? '', 4, 4], ['Hold', q?.hold ?? '', 5, 5], ['Repair', q?.repair ?? '', 6, 6],
    ]
    for (const [label, value, a, b] of sums) {
      g.put(t0, a, b, label, HEAD)
      g.put(t1, a, b, value, { ...VALUE, hole: r !== null && value === '', name: label })
    }
    g.put(t0, 7, 10, 'Status after Repair', HEAD)
    g.put(t1, 7, 7, 'Accepted', HEAD)
    g.put(t1, 8, 8, '', named('Status after Repair · Accepted', VALUE))
    g.put(t1, 9, 9, 'Rejected', HEAD)
    g.put(t1, 10, 10, '', named('Status after Repair · Rejected', VALUE))
    gap(g, 4)
    const f = g.row(7)
    ;([['Form code', 0, 1, HEAD], [VT_FORM.code, 2, 3, PRINTED], ['Issue NO', 4, 5, HEAD], [VT_FORM.issue, 6, 6, PRINTED], ['Issue Date', 7, 8, HEAD], [VT_FORM.issueDate, 9, 10, PRINTED]] as [string, number, number, CellStyle][]).forEach(([text, a, b, style]) => g.put(f, a, b, text, style))
    spread(g, flexible, 4.5, 7.5)
    return g.page()
  })
}

/** A report's pages for a record; blank, as the paper is, without one. */
export const buildReport = (id: ReportId, r: FormRecord | null, timeZone: string): GPage[] => (id === 'fpd0312' ? buildPtReport : buildVtReport)(r, timeZone)

/** The short name of a report, as people call it. */
export const reportName = (id: string): string => (id === 'fpd0312' ? 'PT report' : 'VT report')

export const isReport = (id: string): id is ReportId => id === 'fpd0312' || id === 'fpd0313'

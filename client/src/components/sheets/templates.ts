// ============================================================================
// Forms: the factory's controlled forms, as their paper has them: each
// form's code, issue and issue date, its title, the dimensions it lists with
// their tolerances, and its drawings (client/public/forms, cut from the
// approved forms). A session's readings fill a form's rows by the dimension's
// name; a dimension the form does not list is added under them.
// ============================================================================

import { factoryNumber, formsOfMachine } from '@qc/shared/forms'
import type { FormRecord } from '@qc/shared/inspectionSheets'

export interface FormImage {
  src: string
  w: number
  h: number
}

export interface FormRow {
  /** The row's name as the paper prints it (welding: its letter). */
  label: string
  /** The tolerance as the paper prints it; a session's own tolerance replaces it. */
  tol: string
  /** Welding: what the letter measures, Arabic and English. */
  ar?: string
  en?: string
  /** Other names the dimension may be recorded under. */
  aka?: string[]
  /** Rows of one group stand for each other, as "L<3000" and "L>3000" do: one of them read is enough. */
  oneOf?: string
}

export interface FormTemplate {
  id: string
  kind: 'check' | 'welding'
  /** What the list of forms calls it. */
  name: string
  code: string
  issue: string
  issueDate: string
  /** The title's lines. */
  title: string[]
  rows: FormRow[]
  /** Check sheets: the quantities beside the table (most forms) or under it (the beams' form). */
  panel?: 'side' | 'below'
  /** The section drawn in the side panel. */
  side?: FormImage
  /** The drawing across the page. */
  strip?: FormImage
  /** The form's visual check: its listed defects. */
  visual?: string[]
  /** The form's second page: the length check, filled by hand. */
  lengthCheck?: { lengths: string[]; pieces: number }
}

const img = (name: string, w: number, h: number): FormImage => ({ src: `/forms/${name}.png`, w, h })
export const FORM_LOGO: FormImage = img('logo', 511, 123)

const r = (label: string, tol = '', aka?: string[]): FormRow => ({ label, tol, aka })
const LENGTHS = ['1200 mm', '2400 mm', '3600 mm', '4800 mm', '6000 mm', '7200 mm', '8400 mm', '9600 mm']

const weldCommon = (tol: string): FormRow[] => [
  { label: 'D 1', tol: `± ${tol}`, ar: 'سقوط لحام الكونكتور شمال', en: 'L/H Conn Downweld' },
  { label: 'D 2', tol: `± ${tol}`, ar: 'سقوط لحام الكونكتور يمين', en: 'R/H Conn Downweld' },
  { label: 'M', tol: `± ${tol}`, ar: 'سقوط اللحام الافقي', en: 'Horizontal Downweld' },
]
const weldTail: FormRow[] = [
  { label: 'T', tol: '(-0)(+1)', ar: 'تخانة خط اللحام', en: 'Welding Line Thickness' },
  { label: 'Y', tol: '(-0)', ar: 'طول خط اللحام', en: 'Welding Line Length' },
  { label: '', tol: '', ar: 'الفحص الظاهري', en: 'Visual inspection', aka: ['Visual'] },
  { label: '', tol: '1 Degree / meter', ar: 'الالتواء', en: 'Torsion' },
]
const SQUARENESS: FormRow = { label: 'Z1=Z2', tol: '± 0.5', ar: 'قطرين الكمرة', en: 'Beam Squareness', aka: ['Z1', 'Z2', 'Z'] }

/** The welding station's defect codes, as its form lists them. */
export const WELD_DEFECTS: { code: string; ar: string }[] = [
  { code: 'WD1', ar: 'غلو اللحام' },
  { code: 'WD2', ar: 'بخبخة لحام' },
  { code: 'WD3', ar: 'تقطيع خط اللحام' },
  { code: 'WD4', ar: 'وجود قطع مكان اللحام' },
  { code: 'WD5', ar: 'ابعاد اللحام غير متطابقة' },
  { code: 'WD6', ar: 'لحم في مكان خطأ' },
  { code: 'WD7', ar: 'زوايا مفتوحة' },
  { code: 'WD8', ar: 'زوايا مقفولة' },
  { code: 'WD9', ar: 'ترحيل الابعاد' },
  { code: 'WD10', ar: 'ابعاد خارج السماحية' },
]

export const FORM_TEMPLATES: readonly FormTemplate[] = [
  {
    id: 'fq0205', kind: 'check', name: 'F-Q-02-05 — STAM Upright, XL Upright (F2)', code: 'F-Q-02-05', issue: '02', issueDate: '30/06/2022',
    title: ['STAM Upright - Check Sheet', 'Model: XL Upright'],
    rows: [r('A', '± 1'), r('B', '± 2'), r('C', '± 0.5'), r('D', '± 1'), r('E', '± 0.25'), r('F', '± 0.5'), r('SH1'), r('STEP (P)', '± 0.5', ['Step', 'P']), r('H', '± 0.1'), r('R1', '± 0.5'), r('R2', '± 0.5'), r('G', '± 1'), r('Angel', '90± 1', ['Angle'])],
    side: img('fq0205-side', 448, 628), strip: img('fq0205-strip', 2287, 259), lengthCheck: { lengths: LENGTHS, pieces: 12 },
  },
  {
    id: 'fq0206', kind: 'check', name: 'F-Q-02-06 — STAM Upright, XL Upright NP (F2)', code: 'F-Q-02-06', issue: '02', issueDate: '30/06/2022',
    title: ['STAM Upright - Check Sheet', 'Model: XL Upright - NP'],
    rows: [r('A', '± 1'), r('B', '± 2'), r('C', '± 0.5'), r('D', '± 1'), r('E', '± 0.25'), r('F', '± 0.5'), r('SH2'), r('STEP (P)', '± 0.5', ['Step', 'P']), r('H', '± 0.1'), r('R1', '± 0.5'), r('R2', '± 0.5'), r('M', '± 1.5'), r('N', '± 1.5'), r('K', '± 1.5'), r('L', '± 1.5'), r('Angel', '90± 1', ['Angle'])],
    side: img('fq0206-side', 448, 623), strip: img('fq0206-strip', 2287, 334), lengthCheck: { lengths: LENGTHS, pieces: 12 },
  },
  {
    id: 'fq0207', kind: 'check', name: 'F-Q-02-07 — STAM Upright, Long Span (F2)', code: 'F-Q-02-07', issue: '01', issueDate: '14/11/2021',
    title: ['STAM Upright', 'Model: Long Span'],
    rows: [r('A', '± 0.5'), r('B', '± 1'), r('C', '± 0.5'), r('D', '± 0.5'), r('E', '± 0.5'), r('F', '± 0.1'), r('G', '± 0.5'), r('SH3'), r('STEP (P)', '± 0.5', ['Step', 'P']), r('H', '± 0.1'), r('R1', '± 0.5 °'), r('R2', '± 0.5 °'), r('M', '± 0.5'), r('N', '± 0.5'), r('K', '± 1'), r('Angel', '90± 1', ['Angle'])],
    side: img('fq0207-side', 348, 589), strip: img('fq0207-strip', 1798, 254),
  },
  {
    id: 'fq0208', kind: 'check', name: 'F-Q-02-08 — STAM Upright, XL Upright NP (F4)', code: 'F-Q-02-08', issue: '02', issueDate: '30/06/2022',
    title: ['STAM Upright - Check Sheet - F4', 'Model: XL Upright - NP'],
    rows: [r('A', '± 1'), r('K', '± 0.5'), r('J', '± 0.5'), r('B', '(+1)(-0.5)'), r('H', '± 0.5'), r('D', '± 1.5'), r('C', '(+1.5)(-0.5)'), r('SH5'), r('Step (P)', '± 0.5', ['Step', 'P']), r('H', '± 0.1', ['H2', 'H pitch', 'Hole pitch']), r('M', '± 1'), r('N', '± 1'), r('R1', '± 0.5 °'), r('R2', '± 0.5 °'), r('I', '± 1'), r('G', '± 1'), r('Angle', '90± 1', ['Angel'])],
    side: img('fq0208-side', 448, 728), strip: img('fq0208-strip', 2287, 331), lengthCheck: { lengths: [...LENGTHS, '10800 mm'], pieces: 10 },
  },
  {
    id: 'fq0209', kind: 'check', name: 'F-Q-02-09 — STAM Beams, Boxed Beam', code: 'F-Q-02-09', issue: '04', issueDate: '14/11/2021',
    title: ['STAM Beams', 'Model: Boxed Beam'], panel: 'below',
    rows: [r('A', '-1'), r('B', '± 1'), r('L', '± 0.5'), r('R1', '± 0.5 °'), r('R2', '± 0.5 °')],
    strip: img('fq0209-strip', 1798, 239),
  },
  {
    id: 'fq0211', kind: 'check', name: 'F-Q-02-11 — Gasp. F3, XL Bracing', code: 'F-Q-02-11', issue: '01', issueDate: '25/11/2021',
    title: ['Gasp. - F3', 'Model: XL Bracing'],
    rows: [r('A', '± 1'), r('B', '± 0.5'), r('D', '± 0.2'), r('Ø', '± 0.1', ['Dia', 'Diameter', 'Hole', 'O']), r('N', '± 0.2'), r('M', '± 0.5'), r('L', '± 1'), r('Angel', '(-2) °', ['Angle']), r('Visual')],
    strip: img('fq0211-strip', 1439, 440),
  },
  {
    id: 'fq0213', kind: 'check', name: 'F-Q-02-13 — Mesh Shelf inspection report', code: 'F-Q-02-13', issue: '01', issueDate: '24/06/2024',
    title: ['Mesh Shelf inspection report'],
    rows: [r('W'), r('D', '(+2/-0)'), r('G'), r('A (150mm)', '± 0.7', ['A']), r('Y (75mm)', '± 0.6', ['Y']), r('D1 & D2', '± 0.5', ['D1', 'D2']), r('R1', '± 0.7'), r('R2'), r('R3')],
    visual: ['ترحيل السلك', 'ترحيل مقاس عصب', 'وضع السلك مقلوب', 'فك العصب'],
    side: img('fq0213-side', 664, 803), strip: img('fq0213-strip', 1220, 283),
  },
  {
    id: 'fq0217', kind: 'check', name: 'F-Q-02-17 — Gasparini F3, Medium Span Upright', code: 'F-Q-02-17', issue: '01', issueDate: '25/12/2024',
    title: ['Gasparini - Check Sheet - F3', 'Model: Medium Span Upright'],
    rows: [r('A', '± 0.5'), { ...r('B(RF)', '(+2)(-0.5)', ['B RF']), oneOf: 'B' }, { ...r('B(WRF)', '(+2)(-1)', ['B WRF']), oneOf: 'B' }, r('C', '± 0.5'), r('D', '± 0.5'), r('E', '± 1'), r('F', '± 0.5'), r('G', '± 1'), r('Step (P)', '± 0.5', ['Step', 'P']), r('H', '± 1'), r('SLOT', '± 0.1'), r('R', '± 0.5 °'), { ...r('L<3000', '± 1.5'), oneOf: 'L' }, { ...r('L>3000', '± 3'), oneOf: 'L' }],
    side: img('fq0217-side', 446, 764), strip: img('fq0217-strip', 2296, 332), lengthCheck: { lengths: LENGTHS, pieces: 12 },
  },
  {
    id: 'fq0218', kind: 'check', name: 'F-Q-02-18 — Gasparini F3, Shuttle Rail', code: 'F-Q-02-18', issue: '01', issueDate: '25/12/2024',
    title: ['Gasparini - Check Sheet - F3', 'Model: Shuttle Rail'],
    rows: [r('A', '± 1.5'), r('B', '(+1.5)(0)'), r('C', '± 0.5'), r('D', '± 0.5'), r('E', '± 1'), r('I', '± 1.5'), r('H', '± 0.5'), r('M', '± 2'), r('R Φ11', '± 0.1', ['R', 'Φ11', 'R11']), r('Φ Option', '± 0.1', ['Option']), r('F', '(+0.5)(-1)'), r('G', '(+0.5)(-1)'), r('K', '(+0.5)(-1)'), r('J', '(+0.5)(-1)'), { ...r('L<5000', '± 1'), oneOf: 'L' }, { ...r('L>5000', '± 2'), oneOf: 'L' }],
    side: img('fq0218-side', 446, 1068), strip: img('fq0218-strip', 1167, 431), lengthCheck: { lengths: LENGTHS, pieces: 12 },
  },
  {
    id: 'fq0219', kind: 'check', name: 'F-Q-02-19 — Gasparini F3, Euro Upright', code: 'F-Q-02-19', issue: '01', issueDate: '25/12/2024',
    title: ['Gasparini - Check Sheet - F3', 'Model: Euro Upright'],
    rows: [r('A', '± 1'), r('B', '± 0.2'), r('C', '± 0.2'), r('D', '± 1'), r('E', '± 0.2'), r('F', '± 0.2'), r('G', '(+2)(-1)'), r('K', '± 0.3'), r('L', '± 0.3'), r('M', '± 0.2'), r('H', '± 0.3'), r('S', '± 0.3'), r('ANGEL 90', '0.5', ['Angle 90']), r('ANGEL 30', '0.5', ['Angle 30'])],
    strip: img('fq0219-strip', 1691, 388),
  },
  {
    id: 'fpd0307', kind: 'welding', name: 'F-PD-03-07 — Welding station, XL Beams', code: 'F - PD - 03 - 07', issue: '06', issueDate: '17/3/2022',
    title: ['Check Sheet - Welding Station', 'XL Beams'],
    rows: [...weldCommon('0.5'), { label: 'F', tol: '(-1)(+0)', ar: 'طول الكمرة', en: 'Top Hock Centers' }, SQUARENESS, ...weldTail],
    strip: img('fpd0307-strip', 1755, 273),
  },
  {
    id: 'fpd0308', kind: 'welding', name: 'F-PD-03-08 — Welding station, Shuttle Support Beam', code: 'F - PD - 03 - 08', issue: '06', issueDate: '17/03/2022',
    title: ['Check Sheet - Welding Station', 'Shuttle Support Beam'],
    rows: [
      { label: 'A', tol: '(-1) (+3)', ar: 'المسافة الداخلية 1', en: 'Between Brackets 1' },
      { label: 'C', tol: '(-0) (+1)', ar: 'المسافة الداخلية 2', en: 'Between Brackets 2' },
      { label: 'E', tol: '± 0.5', ar: 'المسافة بين سنتر الكونكتور', en: 'Between Connectors centers' },
      SQUARENESS,
      { label: 'F', tol: '(-1)(+0)', ar: 'طول الكمرة', en: 'Top Hock Centers' },
      { label: 'X', tol: '± 1', ar: 'المسافة بين البراكت و الكونكتور', en: 'Between Bracket & Connector' },
      { label: 'M', tol: '± 0.5', ar: 'سقوط اللحام الافقي', en: 'Horizontal Downweld' },
      { label: 'N', tol: '± 0.5', ar: 'سقوط اللحام الراسي', en: 'Vertical Downweld' },
      ...weldTail,
    ],
    strip: img('fpd0308-strip', 1755, 232),
  },
  {
    id: 'fpd0309', kind: 'welding', name: 'F-PD-03-09 — Welding station, Longspan Single', code: 'F - PD - 03 - 09', issue: '06', issueDate: '17/03/2022',
    title: ['Check Sheet - Welding Station', 'LONGSPAN - Single'],
    rows: [...weldCommon('0.25'), { label: 'F', tol: '± 0.5', ar: 'طول الكمرة', en: 'Top Hock Centers' }, SQUARENESS, ...weldTail],
    strip: img('fpd0309-strip', 1755, 237),
  },
  {
    id: 'fpd0310', kind: 'welding', name: 'F-PD-03-10 — Welding station, Longspan Double', code: 'F - PD - 03 - 10', issue: '06', issueDate: '17/03/2022',
    title: ['Check Sheet - Welding Station', 'LONGSPAN - Double'],
    rows: [...weldCommon('0.25'), { label: 'F', tol: '± 0.5', ar: 'طول الكمرة', en: 'Top Hock Centers' }, SQUARENESS, ...weldTail],
    strip: img('fpd0310-strip', 1755, 237),
  },
]

/** The daily Inspection Sheet's document control. */
export const DAILY_FORM = { code: 'F - Q - 02 - 04', issue: '1', issueDate: '14/11/2021' }

export const templateById = (id: string): FormTemplate | undefined => FORM_TEMPLATES.find((t) => t.id === id)

/**
 * The form an item most likely belongs on, from its name, its machine's
 * process and its factory; null when nothing in the name says. A guess the
 * person can change.
 */
export function suggestTemplate(s: { item: string; process: string; factory: string; machine: string }): string | null {
  const text = `${s.item} ${s.machine}`.toLowerCase()
  const has = (...words: string[]) => words.some((w) => text.includes(w))
  const longSpan = has('long span', 'longspan', 'long-span')
  if (s.process === 'welding') {
    if (has('shuttle')) return 'fpd0308'
    if (longSpan) return has('double') ? 'fpd0310' : has('single') ? 'fpd0309' : null
    return has('beam') ? 'fpd0307' : null
  }
  if (has('mesh')) return 'fq0213'
  if (has('bracing', 'brace')) return 'fq0211'
  if (has('rail')) return 'fq0218'
  if (has('euro')) return 'fq0219'
  if (has('medium')) return 'fq0217'
  if (has('beam')) return 'fq0209'
  if (longSpan) return 'fq0207'
  if (has('upright')) {
    if (factoryNumber(s.factory) === '4') return 'fq0208'
    return /\bnp\b/.test(text) ? 'fq0206' : 'fq0205'
  }
  return null
}

/**
 * The form of a record: the one its machine has; of several, the one last
 * chosen for the item, or the one its name says. Null when the person has to
 * choose. Never a form the machine does not have.
 */
export function formOfRecord(r: Pick<FormRecord, 'item' | 'itemCode' | 'factory' | 'machine' | 'workCenterCode'>, chosen: Record<string, string> = {}): string | null {
  const { forms } = formsOfMachine(r.factory, r.workCenterCode)
  if (forms.length === 1) return forms[0].id
  const has = (id: string | null | undefined) => (id && forms.some((f) => f.id === id) ? id : null)
  return has(chosen[itemKey(r)]) ?? has(suggestTemplate({ ...r, process: forms.every((f) => f.id.startsWith('fpd')) ? 'welding' : 'forming' }))
}

/** What a chosen form is remembered by. */
export const itemKey = (r: { item: string; itemCode: string }): string => r.itemCode || r.item

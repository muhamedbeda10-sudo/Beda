// ============================================================================
// Forms: which of the factory's controlled forms belongs to which machine, and
// the rules every form is filled by. A new machine or a new form is a line in
// FORM_REGISTRY, not new logic.
// ============================================================================

import type { FormRecord, InspectionSheetSample } from './inspectionSheets'

/** One form of the registry: where it is used and what on it is always OK. */
export interface FormRule {
  /** The layout's id (client/src/components/sheets/templates.ts). */
  id: string
  code: string
  name: string
  /** The machines it belongs to: the factory's number and the machines' numbers. */
  uses: { factory: string; machines: string[] }[]
  /** A report printed with the machine's own sheet, not in its place. */
  report?: boolean
  /** Several items on one sheet: the same CUS number, day and factory. */
  multi?: boolean
  /** Rows that are always OK, by the label the form prints; on a sheet of several items, columns. */
  okRows?: string[]
  /** The Decision row is always OK. */
  okDecision?: boolean
  /** The layout is not in the application yet: the machine is given the general sheet until it is. */
  pending?: boolean
}

/** The sheet of every machine that has no form of its own. */
export const GENERAL_FORM = 'fq0204'

const STAM_F2 = [{ factory: '2', machines: ['8'] }]
const GASPARINI = { factory: '3', machines: ['19', '40'] }
const WELDING = [{ factory: '2', machines: ['10'] }, { factory: '4', machines: ['58'] }]
/** Every welding station, the foot plates' with them. */
const STATIONS = [{ factory: '2', machines: ['10', '23'] }, { factory: '4', machines: ['58', '22'] }]
const VISUAL = ['Visual inspection']

export const FORM_REGISTRY: readonly FormRule[] = [
  { id: 'fq0205', code: 'F-Q-02-05', name: 'STAM XL Upright', uses: STAM_F2, okRows: ['SH1'] },
  { id: 'fq0206', code: 'F-Q-02-06', name: 'STAM XL Upright NP', uses: STAM_F2, okRows: ['SH2'] },
  { id: 'fq0207', code: 'F-Q-02-07', name: 'STAM Long Span', uses: [...STAM_F2, GASPARINI], okRows: ['SH3'] },
  { id: 'fq0208', code: 'F-Q-02-08', name: 'STAM XL Upright NP (F4)', uses: [{ factory: '4', machines: ['24'] }], okRows: ['SH5'] },
  { id: 'fq0209', code: 'F-Q-02-09', name: 'STAM Boxed Beam', uses: [{ factory: '2', machines: ['9'] }] },
  { id: 'fq0211', code: 'F-Q-02-11', name: 'Gasparini XL Bracing', uses: [GASPARINI], okRows: ['Visual'], okDecision: true },
  { id: 'fq0213', code: 'F-Q-02-13', name: 'Mesh Shelf', uses: [{ factory: '2', machines: ['52', '55'] }] },
  { id: 'fq0217', code: 'F-Q-02-17', name: 'Medium Span Upright', uses: [GASPARINI] },
  { id: 'fq0218', code: 'F-Q-02-18', name: 'Shuttle Rail', uses: [GASPARINI], okDecision: true },
  { id: 'fq0219', code: 'F-Q-02-19', name: 'Euro Upright', uses: [GASPARINI], okDecision: true },
  { id: 'fpd0307', code: 'F-PD-03-07', name: 'Welding, XL Beams', uses: WELDING, okRows: VISUAL },
  { id: 'fpd0308', code: 'F-PD-03-08', name: 'Welding, Shuttle Support Beam', uses: [{ factory: '4', machines: ['22'] }], okRows: VISUAL },
  { id: 'fpd0309', code: 'F-PD-03-09', name: 'Welding, Long Span Single', uses: WELDING, okRows: VISUAL },
  { id: 'fpd0310', code: 'F-PD-03-10', name: 'Welding, Long Span Double', uses: WELDING, okRows: VISUAL },
  { id: 'fpd0313', code: 'F-PD-03-13', name: 'Visual inspection report (VT)', uses: STATIONS, report: true },
  { id: 'fpd0312', code: 'F-PD-03-12', name: 'Liquid penetrant report (PT)', uses: STATIONS, report: true },
  { id: 'fq0210', code: 'F-Q-02-10', name: 'Final Inspection, Painting', uses: [{ factory: '1', machines: ['7'] }, { factory: '2', machines: ['11'] }, { factory: '4', machines: ['48'] }], multi: true, okRows: ['Painting & Packing', 'Dimensions'] },
  { id: 'fpd0311', code: 'F-PD-03-11', name: 'Welding, Foot Plate', uses: [{ factory: '2', machines: ['23'] }], pending: true },
  { id: GENERAL_FORM, code: 'F-Q-02-04', name: 'Inspection Sheet', uses: [], multi: true, okRows: ['1st Off'] },
]

export const formRule = (id: string): FormRule | undefined => FORM_REGISTRY.find((f) => f.id === id)

const westernDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))

/** A machine's number, however its code is written: "8", "08", "M8" and "M 08" are one machine. */
export function machineNumber(code: string): string {
  const m = /^m?0*(\d+)$/.exec(westernDigits(code).toLowerCase().replace(/[\s.\-/]+/g, ''))
  return m ? m[1] : ''
}

/** A factory's number: "Factory 2", "F2" and the extension of Factory 2 all give 2. */
export const factoryNumber = (name: string): string => /\d+/.exec(westernDigits(name))?.[0] ?? ''

/**
 * The forms of a machine, in the registry's order, and any of its forms that
 * the application does not have yet, and the reports printed with them. A machine with no form of its own is on
 * the general sheet, and so, for now, is one whose only form is still to come.
 * A machine whose factory was never written is known by its number alone.
 */
export function formsOfMachine(factory: string, workCenterCode: string): { forms: FormRule[]; pending: FormRule[]; reports: FormRule[] } {
  const machine = machineNumber(workCenterCode)
  const at = factoryNumber(factory)
  const own = machine ? FORM_REGISTRY.filter((f) => f.uses.some((u) => u.machines.includes(machine) && (!at || u.factory === at))) : []
  const forms = own.filter((f) => !f.pending && !f.report)
  return { forms: forms.length ? forms : [formRule(GENERAL_FORM)!], pending: own.filter((f) => f.pending), reports: own.filter((f) => f.report) }
}

/** The dispositions that keep a field from being OK by itself. A repair is a check the piece did not pass as made. */
const NOT_OK: [string, string][] = [['Rejected', 'rejected'], ['Scrap', 'scrapped'], ['Hold', 'on hold'], ['Repair', 'for repair']]

/** The words for the dispositions found, and for a failed reading ("Fail"), in one order. */
const wordsOf = (found: Set<string>) => NOT_OK.filter(([d]) => found.has(d)).map(([, words]) => words)

/**
 * Why an always-OK field stays blank for an item: pieces rejected, held or
 * sent for repair, a reading out of tolerance, on this day or another day of
 * the same sessions, or pieces rejected before the release. Empty when nothing
 * stands against OK. Judged over the whole item, not sample by sample: one
 * held piece leaves the item unmarked.
 */
export function okBlockers(r: Pick<FormRecord, 'rejectedBefore' | 'otherDays'> & { samples: Pick<InspectionSheetSample, 'defects' | 'dimensions'>[] }): string[] {
  const out = wordsOf(new Set(r.samples.flatMap((x) => x.defects.map((d) => d.disposition))))
  const failed = Array.from(new Set(r.samples.flatMap((x) => x.dimensions.filter((d) => d.status === 'Fail').map((d) => d.name))))
  if (failed.length) out.push(`out of tolerance (${failed.join(', ')})`)
  if (r.rejectedBefore > 0) out.push(`${r.rejectedBefore} rejected before release`)
  for (const day of Array.from(new Set(r.otherDays.map((o) => o.day))).sort()) {
    const found = new Set(r.otherDays.filter((o) => o.day === day).map((o) => o.what))
    const words = [...wordsOf(found), ...(found.has('Fail') ? ['out of tolerance'] : [])]
    if (words.length) out.push(`${words.join(' and ')} on ${day.split('-').reverse().join('/')}`)
  }
  return out
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Whether two items may lie on one sheet: the same CUS number, the same day, the same factory. An item with no CUS number goes alone. */
export function canShareSheet(a: FormRecord, b: FormRecord): boolean {
  if (a.key === b.key) return true
  return a.day === b.day && a.orderNumber.trim() !== '' && same(a.orderNumber, b.orderNumber) && same(a.factory, b.factory)
}

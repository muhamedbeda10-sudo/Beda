// ============================================================================
// Forms: what a filled form leaves blank and why, said before it is printed.
// Nothing is estimated: a value the records do not hold is named here and
// stays blank on the paper.
// ============================================================================

import { formRule, okBlockers } from '@qc/shared/forms'
import type { FormRecord, InspectionSheetSample } from '@qc/shared/inspectionSheets'
import { PT_MIN_TEST_FREQUENCY_PCT } from '@qc/shared/rules'
import { buildFormSheet, buildItemsSheet, formRows, hasColumn, particulars, sampleHour, sheetTime } from './build'
import type { GPage } from './grid'
import { buildReport, heatNumbers, ptTotals, reportName, testedSamples, vtLeftOut, vtRows, type ReportId } from './reports'
import type { FormTemplate } from './templates'

export interface FormNotes {
  /** What someone should look at before printing. */
  problems: string[]
  /** What is worth knowing, with nothing to correct. */
  info: string[]
}

const NO_FORM = 'Choose its form: this machine has several'
const uniq = (list: string[]) => Array.from(new Set(list))
const listed = (names: string[]) => names.join(', ')

/** What the item's own record says, whatever form it goes on. */
function recordNotes(r: FormRecord, okFields: string[]): FormNotes {
  const problems: string[] = []
  const info: string[] = []
  const blockers = okBlockers(r)
  if (r.samples.length === 0) problems.push(`No inspection was recorded on this day${okFields.length ? `, and ${listed(okFields)} ${okFields.length > 1 ? 'are' : 'is'} still printed OK` : ''}`)
  if (blockers.length) problems.push(`${blockers.join(', ')}${okFields.length ? `: ${listed(okFields)} ${okFields.length > 1 ? 'are' : 'is'} not marked OK` : ''}`.replace(/^./, (c) => c.toUpperCase()))
  if (r.quantityFrom === 'closing') info.push('The production record has no row for this day: the quantity is the one the inspection was closed with')
  return { problems, info }
}

const blanksOf = (fields: [string, string][]) => fields.filter(([, v]) => v.trim() === '').map(([name]) => name)

/** What to know about a record on a check sheet or a welding sheet. */
export function sheetNotes(t: FormTemplate, r: FormRecord, timeZone: string): FormNotes {
  const rule = formRule(t.id)
  const rows = formRows(t, r)
  const okFields = [...rows.filter((x) => x.ok).map((x) => x.en ?? x.label), ...(rule?.okDecision && r.samples.length ? ['Decision'] : [])]
  const { problems, info } = recordNotes(r, okFields)
  const p = particulars(r)
  const blanks = blanksOf([
    ['CUS NO', p.order], ['Drawing No.', p.drawing], ['Product Description', p.product], ['Quality inspector', p.inspector],
    ...(t.kind === 'welding' ? (t.noPivot ? [] : [['Pivot', p.pivot]]) : t.visual ? [] : [['Material Thickness', p.thickness]]) as [string, string][],
    ...(t.kind === 'check' && r.samples.length ? [['Coils NO.', r.samples.flatMap((x) => x.coils.map((c) => c.coilNumber)).join('')]] as [string, string][] : []),
    ['Total Quantity', r.quantity === null ? '' : String(r.quantity)],
  ])
  if (blanks.length) problems.push(`Blank: ${listed(blanks)}`)
  const name = (x: { label: string; en?: string }) => x.label || x.en || ''
  const missing = rows.filter((x) => x.missing)
  if (missing.length) problems.push(missing.length === rows.filter((x) => !x.ok).length ? 'No readings were recorded' : `No reading was recorded for ${listed(uniq(missing.map(name)))}`)
  const partly = rows.filter((x) => !x.ok && !x.missing && x.readings.some((v) => v !== null) && x.readings.some((v) => v === null))
  if (partly.length) info.push(`Not measured in every sample: ${listed(uniq(partly.map(name)))}`)
  const measured = rows.filter((x) => x.measured !== null)
  if (measured.length && okBlockers(r).length === 0) info.push(`Measured, and printed OK by the form’s rule: ${listed(measured.map((x) => `${name(x)} ${x.measured}`))}`)
  const { late, doubled } = offHours(r.samples, timeZone)
  if (late) problems.push(sentence(late))
  if (doubled) info.push(sentence(doubled))
  return { problems, info }
}

/** What to know about one item on a form that holds several. */
export function itemNotes(form: string, r: FormRecord): FormNotes {
  const { problems, info } = recordNotes(r, formRule(form)?.okRows ?? [])
  const quantity = r.quantity === null ? '' : String(r.quantity)
  const blanks = blanksOf(form === 'fq0210'
    ? [['Factory', r.factory], ['Cus', r.orderNumber], ['Product Description', r.item], ['Color', r.colour], ['QTY', quantity]]
    : [['Factory', r.factory], ['Cus', r.orderNumber], ['Item Description', r.item], ['Drawing No.', particulars(r).drawing], ['Pivot', r.pivot], ['Qty', quantity]])
  if (blanks.length) problems.push(`Blank: ${listed(blanks)}`)
  return { problems, info }
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** The samples that leave the first page: recorded outside the form's hours, or second in an hour. */
function offHours(samples: Pick<InspectionSheetSample, 'recordedAt'>[], timeZone: string): { late: string; doubled: string } {
  const late = samples.filter((x) => !hasColumn(x.recordedAt, timeZone))
  const hours = samples.filter((x) => hasColumn(x.recordedAt, timeZone)).map((x) => sampleHour(x.recordedAt, timeZone))
  return {
    late: late.length ? `recorded outside the form’s hours (${listed(late.map((x) => sheetTime(x.recordedAt, timeZone)))}): on a page of their own` : '',
    doubled: new Set(hours).size < hours.length ? 'more than one sample in an hour: the later one is on a page of its own' : '',
  }
}

const cuts = new WeakMap<FormRecord, Map<string, boolean>>()

/** Whether a text of the record is cut on a form: its pages are drawn to see, once for a record and a form. */
function isCut(r: FormRecord, form: string, timeZone: string, pages: () => GPage[]): boolean {
  const known = cuts.get(r) ?? new Map<string, boolean>()
  cuts.set(r, known)
  const key = `${form} ${timeZone}`
  let cut = known.get(key)
  if (cut === undefined) {
    cut = pages().some((p) => p.cells.some((c) => c.cut !== undefined))
    known.set(key, cut)
  }
  return cut
}
const CUT = 'A text is longer than its place on the form and is cut, marked “…”'

/** What to know about a record on one of the welding stations' reports. */
export function reportNotes(id: ReportId, r: FormRecord, timeZone: string): FormNotes {
  const problems: string[] = []
  const info: string[] = []
  const p = particulars(r)
  const own = (list: string[], mark: string) => list.map((x) => `${mark}: ${x}`)
  const common: [string, string][] = [['Order', p.order], ['Drawing NO', p.drawing], ['Factory', r.factory], ['Part Description', p.product]]
  if (id === 'fpd0312') {
    const tests = testedSamples(r)
    const untold = r.samples.filter((x) => x.pt && x.pt.lengths.length === 0).length
    if (untold) problems.push(`${untold} penetrant ${untold === 1 ? 'test has' : 'tests have'} no tested length recorded and ${untold === 1 ? 'is' : 'are'} not on the report`)
    if (tests.length === 0 && !untold) problems.push('no penetrant test was recorded on this day')
    if (tests.length) {
      const lots = blanksOf([['Cleaner lot', tests.map((x) => x.pt.cleanerLot).join('')], ['Penetrant lot', tests.map((x) => x.pt.penetrantLot).join('')], ['Developer lot', tests.map((x) => x.pt.developerLot).join('')]])
      const blanks = [...blanksOf(common), ...lots]
      if (blanks.length) problems.push(`blank: ${listed(blanks)}`)
      const names = blanksOf([['Cleaner', tests.map((x) => x.pt.cleanerName).join('')], ['Penetrant', tests.map((x) => x.pt.penetrantName).join('')], ['Developer', tests.map((x) => x.pt.developerName).join('')]])
      if (names.length) info.push(`the product’s name is not known for its lot, and is left blank: ${listed(names)}`)
      const { percent, rejected, tested } = ptTotals(r)
      if (percent === null) problems.push('blank: Total Manfactured QTY, Sample %')
      else if (percent < PT_MIN_TEST_FREQUENCY_PCT) problems.push(`${tested} tested of ${r.quantity}, under the form’s ${PT_MIN_TEST_FREQUENCY_PCT} %`)
      if (rejected) info.push(`${rejected} of ${tested} tested lengths Reject / Repair`)
      const typed = tests.every((x) => x.pt.indicationType && x.pt.indicationSize)
      info.push(`to be written by hand, the application does not record them: ${typed ? '' : 'Type of indication, Size, '}Status after Repair`)
    }
  } else {
    const blanks = blanksOf([...common, ['VT inspector', p.inspector], ['Total QTY', r.quantity === null ? '' : 'known'], ...(r.samples.length ? [['Heat.NO / Coil.NO', heatNumbers(r).join('')]] as [string, string][] : [])])
    if (blanks.length) problems.push(`blank: ${listed(blanks)}`)
    const missing = vtRows(r).filter((x) => x.missing)
    if (missing.length) problems.push(`no reading was recorded for ${listed(missing.map((x) => x.label))}`)
    const leftOut = vtLeftOut(r)
    if (leftOut.length) info.push(`out of tolerance, and on the main sheet only: ${listed(leftOut)}`)
    info.push('to be written by hand, the application does not record them: WPS NO, Welding process, Welder NO, Status after Repair')
  }
  const { late, doubled } = offHours(id === 'fpd0312' ? testedSamples(r) : r.samples, timeZone)
  if (late) problems.push(late)
  if (doubled) info.push(doubled)
  if (isCut(r, id, timeZone, () => buildReport(id, r, timeZone))) problems.push('a text is longer than its place and is cut, marked “…”')
  const mark = reportName(id)
  return { problems: own(problems, mark), info: own(info, mark) }
}

/** A record's notes on its form; with no form chosen yet, that is the note. */
export function recordFormNotes(r: FormRecord, form: string | null, template: FormTemplate | undefined, timeZone: string): FormNotes {
  const multi = form !== null && formRule(form)?.multi
  if (!multi && !template) return { problems: [NO_FORM], info: [] }
  const notes = multi ? itemNotes(form, r) : sheetNotes(template!, r, timeZone)
  if (isCut(r, form ?? template!.id, timeZone, () => (multi ? buildItemsSheet(form, [r]) : buildFormSheet(template!, r, { timeZone })))) notes.problems.push(CUT)
  return notes
}

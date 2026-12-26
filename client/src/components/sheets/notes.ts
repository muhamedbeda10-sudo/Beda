// ============================================================================
// Forms: what a filled form leaves blank and why, said before it is printed.
// Nothing is estimated: a value the records do not hold is named here and
// stays blank on the paper.
// ============================================================================

import { formRule, okBlockers } from '@qc/shared/forms'
import type { FormRecord } from '@qc/shared/inspectionSheets'
import { buildFormSheet, buildItemsSheet, formRows, hasColumn, particulars, sampleHour, sheetTime } from './build'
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
  const late = r.samples.filter((x) => !hasColumn(x.recordedAt, timeZone))
  if (late.length) problems.push(`Recorded outside the form’s hours (${listed(late.map((x) => sheetTime(x.recordedAt, timeZone)))}): on a page of their own`)
  const hours = r.samples.filter((x) => hasColumn(x.recordedAt, timeZone)).map((x) => sampleHour(x.recordedAt, timeZone))
  if (new Set(hours).size < hours.length) info.push('More than one sample in an hour: the later one is on a page of its own')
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

const cuts = new WeakMap<FormRecord, Map<string, boolean>>()

/** Whether a text of the record is cut on its form: the pages are drawn to see, once for a record and a form. */
function isCut(r: FormRecord, form: string, template: FormTemplate | undefined, timeZone: string): boolean {
  const known = cuts.get(r) ?? new Map<string, boolean>()
  cuts.set(r, known)
  const key = `${form} ${timeZone}`
  let cut = known.get(key)
  if (cut === undefined) {
    const pages = template ? buildFormSheet(template, r, { timeZone }) : buildItemsSheet(form, [r])
    cut = pages.some((p) => p.cells.some((c) => c.cut !== undefined))
    known.set(key, cut)
  }
  return cut
}

/** A record's notes on its form; with no form chosen yet, that is the note. */
export function recordFormNotes(r: FormRecord, form: string | null, template: FormTemplate | undefined, timeZone: string): FormNotes {
  const multi = form !== null && formRule(form)?.multi
  if (!multi && !template) return { problems: [NO_FORM], info: [] }
  const notes = multi ? itemNotes(form, r) : sheetNotes(template!, r, timeZone)
  if (isCut(r, form ?? template!.id, multi ? undefined : template, timeZone)) notes.problems.push('A text is longer than its place on the form and is cut, marked “…”')
  return notes
}

// ============================================================================
// Forms: the list of records told apart and put on their sheets. Which need a
// look, which are ready, which were made with no inspection; and the sheets a
// set of records prints on, the items of one CUS number, day and factory
// sharing the forms that hold several.
// ============================================================================

import { canShareSheet, formRule, formsOfMachine } from '@qc/shared/forms'
import type { FormRecord } from '@qc/shared/inspectionSheets'
import { buildFormSheet, buildItemsSheet } from './build'
import type { GPage } from './grid'
import { recordFormNotes, reportNotes, type FormNotes } from './notes'
import { buildReport, type ReportId } from './reports'
import { formOfRecord, templateById } from './templates'

export interface FormLine {
  record: FormRecord
  /** The form it goes on; null until the person chooses. */
  form: string | null
  /** Its form holds several items. */
  multi: boolean
  /** The main sheet is printed; without it, only the reports are. */
  main: boolean
  /** The welding station's reports printed with it. */
  reports: ReportId[]
  notes: FormNotes
}

/** Which of a welding item's papers are printed: its main sheet and its reports, one or more of them. */
export interface Papers {
  main: boolean
  reports: string[]
}
export const MAIN_ONLY: Papers = { main: true, reports: [] }

/** The papers of a machine's items: its reports among those chosen, and the main sheet when it is chosen or there is nothing else. */
export function papersOf(factory: string, workCenterCode: string, papers: Papers): { main: boolean; reports: ReportId[] } {
  const reports = formsOfMachine(factory, workCenterCode).reports.map((f) => f.id as ReportId).filter((id) => papers.reports.includes(id))
  return { main: papers.main || reports.length === 0, reports }
}

export function formLines(records: FormRecord[], chosen: Record<string, string>, timeZone: string, papers: Papers = MAIN_ONLY): FormLine[] {
  return records.map((record) => {
    const form = formOfRecord(record, chosen)
    const { main, reports } = papersOf(record.factory, record.workCenterCode, papers)
    const all = [...(main ? [recordFormNotes(record, form, form ? templateById(form) : undefined, timeZone)] : []), ...reports.map((id) => reportNotes(id, record, timeZone))]
    const notes = { problems: all.flatMap((n) => n.problems), info: all.flatMap((n) => n.info) }
    return { record, form, multi: form !== null && formRule(form)?.multi === true, main, reports, notes }
  })
}

export function groupLines(lines: FormLine[]): { look: FormLine[]; ready: FormLine[]; uninspected: FormLine[] } {
  return {
    look: lines.filter((l) => l.record.samples.length > 0 && l.notes.problems.length > 0),
    ready: lines.filter((l) => l.record.samples.length > 0 && l.notes.problems.length === 0),
    uninspected: lines.filter((l) => l.record.samples.length === 0),
  }
}

/** Why an item cannot join the ones ticked; null when it can. */
export function whyNotTogether(ticked: FormLine[], line: FormLine): string | null {
  if (!ticked.length) return null
  if (ticked[0].form !== line.form) return 'another form'
  const a = ticked[0].record
  const r = line.record
  if (canShareSheet(a, r)) return null
  if (a.day !== r.day) return 'another day'
  if (!a.orderNumber.trim() || !r.orderNumber.trim()) return 'no CUS number'
  return a.orderNumber.trim().toLowerCase() !== r.orderNumber.trim().toLowerCase() ? 'another CUS number' : 'another factory'
}

/** The pages these lines print on, in their order, each item's reports after its main sheet; a line with no form chosen has no main sheet. */
export function pagesOfLines(lines: FormLine[], o: { timeZone: string; lengthCheck: boolean }): GPage[] {
  const pages: GPage[] = []
  const done = new Set<string>()
  // Several items' reports can stand on one sheet: each page says whose it is.
  const own = (l: FormLine, drawn: GPage[]) => drawn.map((p) => ({ ...p, of: l.record.key }))
  const reports = (l: FormLine) => own(l, l.reports.flatMap((id) => buildReport(id, l.record, o.timeZone)))
  for (const l of lines) {
    if (done.has(l.record.key)) continue
    if (l.multi && l.main) {
      const together = lines.filter((x) => x.multi && x.main && x.form === l.form && !done.has(x.record.key) && canShareSheet(l.record, x.record))
      together.forEach((x) => done.add(x.record.key))
      pages.push(...buildItemsSheet(l.form!, together.map((x) => x.record)), ...together.flatMap(reports))
    } else {
      done.add(l.record.key)
      if (l.main && l.form !== null) pages.push(...own(l, buildFormSheet(templateById(l.form)!, l.record, o)))
      pages.push(...reports(l))
    }
  }
  return pages
}

/** What a change belongs to: one item, or the items that can share a sheet. */
export const scopeOf = ({ record: r, multi, form }: FormLine): string =>
  JSON.stringify(multi && r.orderNumber.trim() ? [form, r.day, r.orderNumber.trim().toLowerCase(), r.factory.trim().toLowerCase()] : [r.key])

/** The codes of the forms these lines print on, in the order of pagesOfLines. */
export const codesOfLines = (lines: FormLine[]): string[] =>
  Array.from(new Set(lines.flatMap((l) => [...(l.main && l.form !== null ? [l.form] : []), ...l.reports]))).map((id) => formRule(id)!.code)

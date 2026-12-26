// ============================================================================
// Forms: the list of records told apart and put on their sheets. Which need a
// look, which are ready, which were made with no inspection; and the sheets a
// set of records prints on, the items of one CUS number, day and factory
// sharing the forms that hold several.
// ============================================================================

import { canShareSheet, formRule } from '@qc/shared/forms'
import type { FormRecord } from '@qc/shared/inspectionSheets'
import { buildFormSheet, buildItemsSheet } from './build'
import type { GPage } from './grid'
import { recordFormNotes, type FormNotes } from './notes'
import { formOfRecord, templateById } from './templates'

export interface FormLine {
  record: FormRecord
  /** The form it goes on; null until the person chooses. */
  form: string | null
  /** Its form holds several items. */
  multi: boolean
  notes: FormNotes
}

export function formLines(records: FormRecord[], chosen: Record<string, string>, timeZone: string): FormLine[] {
  return records.map((record) => {
    const form = formOfRecord(record, chosen)
    return { record, form, multi: form !== null && formRule(form)?.multi === true, notes: recordFormNotes(record, form, form ? templateById(form) : undefined, timeZone) }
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

/** The pages these lines print on, in their order; a line with no form chosen has none. */
export function pagesOfLines(lines: FormLine[], o: { timeZone: string; lengthCheck: boolean }): GPage[] {
  const pages: GPage[] = []
  const done = new Set<string>()
  for (const l of lines) {
    if (l.form === null || done.has(l.record.key)) continue
    if (l.multi) {
      const together = lines.filter((x) => x.multi && x.form === l.form && !done.has(x.record.key) && canShareSheet(l.record, x.record))
      together.forEach((x) => done.add(x.record.key))
      pages.push(...buildItemsSheet(l.form, together.map((x) => x.record)))
    } else {
      done.add(l.record.key)
      pages.push(...buildFormSheet(templateById(l.form)!, l.record, o))
    }
  }
  return pages
}

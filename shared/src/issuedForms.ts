// ============================================================================
// Forms: the forms issued. An issued form is kept as it was printed: its
// pages, the records it was filled from, each change made by hand or
// proposed by the assistant and accepted, who issued it and when. It is never
// changed or removed; a change is another issue. A change is of the printed
// form alone, never of the production or quality record.
// ============================================================================

import type { GPage } from './formPages'
import { FORM_RECORDS_MAX, type FormRecord } from './inspectionSheets'

/** A cell changed before printing. */
export interface FormEdit {
  /** cellId of the changed cell. */
  cell: string
  /** What the cell is, in the form's words: "10:00 · M". */
  name: string
  from: string
  to: string
  by: 'hand' | 'assistant'
}

export const FORM_EDIT_TEXT_MAX = 19_000
/** The longest text a cell holds: a day's remarks, whole. */
export const FORM_CELL_TEXT_MAX = 20_000
/** The longest name of a value: the page, the hour, and the dimension's name as it was recorded. */
export const FORM_NAME_MAX = 1_000
export const FORM_EDITS_MAX = 500
export const ISSUED_FORM_PAGES_MAX = 100
/** Every item the list can hold may be ticked together. */
export const ISSUED_FORM_RECORDS_MAX = FORM_RECORDS_MAX
export const FORM_ASSIST_REQUEST_MAX = 2_000
export const FORM_ASSIST_FIELDS_MAX = 2_500

/** The list the records were picked from: the server reads them again by it. */
export interface FormSourceQuery {
  from: string
  to: string
  factory?: string
  workCenterCode?: string
  orderNumber?: string
  /** The keys of the picked records. */
  keys: string[]
}

export interface IssueFormRequest {
  /** One press, one issue: sent again, it gives back the form already issued. */
  submissionId: string
  /** The forms' codes, in the order they print: "F-PD-03-07". */
  codes: string[]
  source: FormSourceQuery
  /** The records as the form was filled from them: a record that changed since is not issued. */
  records: FormRecord[]
  pages: GPage[]
  edits: FormEdit[]
}

export interface IssuedFormSummary {
  id: string
  number: number
  codes: string[]
  /** The factory day of its records. */
  day: string
  orderNumber: string
  items: string[]
  machine: string
  factory: string
  editCount: number
  issuedAt: string
  issuedByName: string
}

export interface IssuedForm extends IssuedFormSummary {
  pages: GPage[]
  edits: FormEdit[]
  records: FormRecord[]
}

export interface IssuedFormsResponse {
  forms: IssuedFormSummary[]
  hasMore: boolean
}

/** A cell the assistant is told of. */
export interface FormAssistField {
  cell: string
  name: string
  value: string
}

export interface FormAssistRequest {
  source: FormSourceQuery
  fields: FormAssistField[]
  request: string
  /** What was asked and answered before it, on this form. */
  before: { request: string; reply: string }[]
}

export interface FormAssistResponse {
  reply: string
  changes: { cell: string; to: string }[]
  /** Proposed with a figure that is in neither the request, the form nor its records: not offered. */
  refused: { cell: string; to: string }[]
}

/** Every number in a text, written one way: Arabic digits as 0-9, "4,50" as 4.5. */
export function numbersIn(text: string): string[] {
  const western = text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, '')
  return (western.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => String(Number(n.replace(',', '.'))))
}

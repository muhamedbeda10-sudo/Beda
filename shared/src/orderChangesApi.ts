// §7.7.2 — the order sheet's change history as the API returns it (Planning → Changes).

import type { OrderChangeType } from './orderChanges'

export type OrderImportSource = 'file' | 'sync' | 'clear'

/** One upload of the order sheet, one Access sync run, or one "Remove all current order lines". */
export interface OrderChangeBatch {
  id: string
  source: OrderImportSource
  /** UTC instants; the app shows them in the factory's time zone. */
  startedAt: string
  /** Null while it runs, or when it stopped part way. */
  finishedAt: string | null
  userName: string
  /** The file's name, or the sync agent's source. */
  fileName: string | null
  /** Data rows in the file (or rows the sync read), when known. */
  rowsInFile: number | null
  /** Rows sent to be written: the file's rows that changed something (a sync sends them all). */
  rowsSent: number
  /** Lines added, changed, removed and left out; fieldChanges counts the changed lines' fields. */
  added: number
  changed: number
  removed: number
  missing: number
  fieldChanges: number
  /** Lines the file left out that are not listed one by one (the file plainly was not the whole sheet). */
  missingNotListed: number
  note: string | null
}

export interface OrderChangeBatchesResponse {
  batches: OrderChangeBatch[]
  /** Whether there are more after this page. */
  more: boolean
}

/** One line of the history: a whole line added, removed or left out, or one field of it changed. */
export interface OrderChangeRow {
  id: number
  batchId: string
  at: string
  source: OrderImportSource
  userName: string
  fileName: string | null
  orderId: string | null
  lineKey: string
  orderNumber: string | null
  workCenterCode: string | null
  itemCode: string | null
  type: OrderChangeType
  /** The field's key (ORDER_HISTORY_FIELDS), for a change. */
  field: string | null
  oldValue: string | null
  newValue: string | null
  note: string | null
}

export interface OrderChangesResponse {
  changes: OrderChangeRow[]
  more: boolean
}

/** The most changes the summary after an upload carries (the rest are in Planning → Changes). */
export const ORDER_UPLOAD_SUMMARY_MAX = 1000

/**
 * What finishing a file's batch did — the lines it left out, and those back in it — and the upload's changes for the
 * summary shown right after it: material changes first, then the other fields, then the lines added, removed and left
 * out; at most ORDER_UPLOAD_SUMMARY_MAX.
 */
export interface OrderImportBatchFinishResponse {
  batch: OrderChangeBatch
  changes: OrderChangeRow[]
  /** Whether the upload has more changes than `changes` holds. */
  more: boolean
  /** How many of its field changes are to the material (all of them, listed or not). */
  materialChanges: number
}

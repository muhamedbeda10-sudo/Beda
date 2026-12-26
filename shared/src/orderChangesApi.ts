// §7.7.2 — the order sheet's change history as the API returns it (Administration → Order changes).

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
  /** History steps the import went on without (one could not get its lock in time): above 0, the record is incomplete. */
  historyGaps: number
  /** Rows of the file that arrived after the upload had ended (recorded in it all the same). */
  rowsAfterFinish: number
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

/** The most changes the summary after an upload carries (the rest are in Administration → Order changes). */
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

/** The most Order IDs one request carries to an upload's end (POST /orders/import/batches/:id/keys, or the end itself). */
export const ORDER_IMPORT_KEYS_CHUNK = 20_000
/** The longest Order ID a line can have: a longer one in the file can never match a line, and is not sent. */
export const ORDER_LINE_KEY_MAX = 120

/**
 * An upload's Order IDs as compared: trimmed, lower case, once each; one longer than an Order ID can be is no line's.
 * The browser sends these (and counts them for `keyCount`); the server reads what it gets the same way.
 */
export function orderFileKeys(keys: Iterable<string>): string[] {
  const out = new Set<string>()
  for (const k of keys) {
    const key = k.trim().toLowerCase()
    if (key !== '' && key.length <= ORDER_LINE_KEY_MAX) out.add(key)
  }
  return Array.from(out)
}

/** The Order IDs of an upload, sent in chunks before its end (the batch is made if no row was written yet). */
export interface OrderImportBatchKeysRequest {
  keys: string[]
  fileName?: string
  fileRows?: number
}

/**
 * The end of an upload: its Order IDs inline (at most ORDER_IMPORT_KEYS_CHUNK), or sent before in chunks with
 * `keyCount` the number of distinct ones sent, so an end that did not get them all is refused (409) and can be retried.
 */
export interface OrderImportBatchFinishRequest {
  keys?: string[]
  keyCount?: number
  fileRows?: number
  fileName?: string
}

// §7.7.2 — what an upload of the order sheet changed, as the dialog shown when it ends reads it: the material changes
// first, then the other fields, then the lines added, removed and left out, with the upload's counts. Nothing to show
// (null) when the upload changed nothing.

import { ORDER_HISTORY_FIELDS } from '@qc/shared/orderChanges'
import type { OrderChangeRow, OrderImportBatchFinishResponse } from '@qc/shared/orderChangesApi'

export interface UploadChangeSummary {
  batchId: string
  fileName: string | null
  added: number
  /** Lines changed, and the fields changed across them. */
  changed: number
  fieldChanges: number
  removed: number
  /** Current lines the file did not carry: listed one by one, or only counted when the file was part of the sheet. */
  notInFile: number
  notInFileListed: boolean
  /** Every material change of the upload, listed or not. */
  materialCount: number
  material: OrderChangeRow[]
  otherFields: OrderChangeRow[]
  addedLines: OrderChangeRow[]
  removedLines: OrderChangeRow[]
  missingLines: OrderChangeRow[]
  /** The upload has more changes than are listed here (they are in Administration → Order changes). */
  more: boolean
  /** History steps skipped while it was written (they could not wait): its record is incomplete when above 0. */
  historyGaps: number
}

const byLine = (a: OrderChangeRow, b: OrderChangeRow) =>
  (a.orderNumber ?? '').localeCompare(b.orderNumber ?? '', undefined, { numeric: true }) ||
  a.lineKey.localeCompare(b.lineKey, undefined, { numeric: true }) ||
  a.id - b.id

/** The upload's summary, or null when it added, changed, removed and left out nothing (and its record is whole). */
export function summariseUpload(res: OrderImportBatchFinishResponse): UploadChangeSummary | null {
  const b = res.batch
  const notInFile = b.missing + b.missingNotListed
  if (b.added + b.changed + b.removed + notInFile === 0 && res.changes.length === 0 && !b.historyGaps) return null
  const of = (pick: (r: OrderChangeRow) => boolean) => res.changes.filter(pick).sort(byLine)
  return {
    batchId: b.id,
    fileName: b.fileName,
    added: b.added,
    changed: b.changed,
    fieldChanges: b.fieldChanges,
    removed: b.removed,
    notInFile,
    notInFileListed: b.missingNotListed === 0,
    materialCount: res.materialChanges,
    material: of((r) => r.type === 'changed' && r.field === 'material'),
    otherFields: of((r) => r.type === 'changed' && r.field !== 'material'),
    addedLines: of((r) => r.type === 'added'),
    removedLines: of((r) => r.type === 'removed'),
    missingLines: of((r) => r.type === 'missing'),
    more: res.more,
    historyGaps: b.historyGaps ?? 0,
  }
}

/** The counts in a few words: "2 added · 3 changed (5 fields) · 1 not in file". */
export function uploadCountsText(s: UploadChangeSummary): string {
  const n = (v: number) => v.toLocaleString()
  const parts = [`${n(s.added)} added`, `${n(s.changed)} changed${s.fieldChanges ? ` (${n(s.fieldChanges)} ${s.fieldChanges === 1 ? 'field' : 'fields'})` : ''}`]
  if (s.removed) parts.push(`${n(s.removed)} removed`)
  parts.push(`${n(s.notInFile)} not in file`)
  return parts.join(' · ')
}

/** How a line is named in the dialog: its order and Order ID, and its machine line. */
export function lineName(r: Pick<OrderChangeRow, 'orderNumber' | 'lineKey' | 'workCenterCode'>): string {
  const wc = r.workCenterCode ? ` · line ${r.workCenterCode}` : ''
  return `${r.orderNumber || '—'} / ${r.lineKey}${wc}`
}

const KIND_OF = new Map(ORDER_HISTORY_FIELDS.map((f) => [f.key, f.kind]))

/** A stored value as people read it: a moment in the factory's time, empty as "empty", the rest as kept. */
export function changeValueText(field: string | null, v: string | null, timeZone: string): string {
  if (v === null || v === '') return 'empty'
  if (field && KIND_OF.get(field) === 'date') {
    const d = new Date(v)
    if (!Number.isNaN(d.getTime()))
      return new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d)
  }
  return v
}

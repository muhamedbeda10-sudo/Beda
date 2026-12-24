import { QUALITY_IMAGES_PER_SECTION, type QualityRecordData } from '@qc/shared/qualityRecords'

/** Something the record cannot be saved without: its name on the form, and the tab it is on (none: above the tabs). */
export interface Missing {
  label: string
  tab?: string
}

/** What still stops an NCR or a complaint from being saved, in the order of the form; empty when it can be. */
export function missingToSave(date: string, data: QualityRecordData, tooManyImages: boolean): Missing[] {
  const out: Missing[] = []
  const need = (ok: unknown, label: string, tab?: string) => {
    if (!ok) out.push({ label, tab })
  }
  if (data.kind === 'ncr') {
    need(date, 'Date')
    need(data.raisedBy.trim(), 'Raised by', 'Issue')
    need(data.sources.length, 'Source of non-conformity', 'Issue')
    if (data.sources.includes('Product non-conformity')) {
      need(data.totalQuantity.trim(), 'Total QTY', 'Issue')
      need(data.rejectedQuantity.trim(), 'Rejected QTY', 'Issue')
    }
    need(data.description.trim(), 'Description of non-conformity', 'Issue')
    need(data.effectiveness === 'Pending' || data.effectivenessDate, 'Effectiveness check date', 'Follow-up')
  } else {
    need(date, 'Date of complaint')
    need(data.orderNumber, 'Order no.', 'Details')
    need(data.productName, 'Product name', 'Details')
    need(data.issues.length, 'Product issue', 'Complaint')
    need(data.description.trim(), 'Observations / Description', 'Complaint')
  }
  need(!tooManyImages, `no more than ${QUALITY_IMAGES_PER_SECTION} images in a section`)
  return out
}

/** "Date · Issue: Raised by, Total QTY · Follow-up: Effectiveness check date" */
export function missingText(missing: Missing[]): string {
  const tabs = Array.from(new Set(missing.map((m) => m.tab)))
  return tabs
    .map((tab) => {
      const labels = missing.filter((m) => m.tab === tab).map((m) => m.label).join(', ')
      return tab ? `${tab}: ${labels}` : labels
    })
    .join(' · ')
}

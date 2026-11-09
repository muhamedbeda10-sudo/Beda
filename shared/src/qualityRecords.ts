import type { Permission } from './permissions'
import type { ConcessionMachine, ConcessionOrder, ConcessionItem } from './concessions'

export const QUALITY_KINDS = ['ncr', 'customer-complaint'] as const
export type QualityKind = typeof QUALITY_KINDS[number]
export const NCR_SOURCES = ['Product non-conformity', 'Incident', 'Customer complaint', 'Environmental incident', 'Suggestion for improvement', 'Other', 'Internal audit', 'External audit'] as const
export type NcrSource = typeof NCR_SOURCES[number]
export const NCR_DISPOSITIONS = ['Scrap', 'Replacement', 'Repair', 'Concession'] as const
export const COMPLAINT_ISSUES = ['Deflection defects', 'Inclusions / punctual', 'Surface defects', 'Installation', 'Dimensions', 'Packaging', 'Loading damage', 'Other'] as const
export type ComplaintIssue = typeof COMPLAINT_ISSUES[number]
export const EFFECTIVENESS = ['Pending', 'Effective', 'Not Effective'] as const
/** Raised inside the factory, or by an outside party (a customer's complaint raises an external one). */
export const NCR_TYPES = ['internal', 'external'] as const
export type NcrType = typeof NCR_TYPES[number]
export const NCR_TYPE_LABELS: Record<NcrType, string> = { internal: 'Internal NCR', external: 'External NCR' }
/** Every NCR and complaint is open until it is closed: the register filters on it. */
export const QUALITY_STATUSES = ['open', 'closed'] as const
export type QualityStatus = typeof QUALITY_STATUSES[number]
export const QUALITY_STATUS_LABELS: Record<QualityStatus, string> = { open: 'Open', closed: 'Closed' }
/** The sections of each form, the tabs it is filled in: each keeps its own photos. */
export const QUALITY_SECTIONS = { ncr: ['report', 'correction', 'follow-up'], 'customer-complaint': ['details', 'complaint'] } as const satisfies Record<QualityKind, readonly string[]>
export type QualitySection = typeof QUALITY_SECTIONS[QualityKind][number]
export const QUALITY_SECTION_LABELS: Record<QualitySection, string> = { report: 'Issue', correction: 'Corrective action', 'follow-up': 'Follow-up', details: 'Details', complaint: 'Complaint' }
/** Photos per section, and per record (with those attached before sections). */
export const QUALITY_IMAGES_PER_SECTION = 50

export interface FormReference { code: string; issue: string; issueDate: string }
export const QUALITY_FORMS: Record<QualityKind, { title: string; singular: string; path: string; prefix: string; view: Permission; record: Permission; form: FormReference }> = {
  ncr: { title: 'NCR', singular: 'NCR', path: '/ncr', prefix: 'NCR', view: 'view-ncr', record: 'record-ncr', form: { code: 'F-QHSE-03-01', issue: '2', issueDate: '2022-11-17' } },
  'customer-complaint': { title: 'Customer Complaints', singular: 'Customer complaint', path: '/customer-complaints', prefix: 'CC', view: 'view-customer-complaints', record: 'record-customer-complaint', form: { code: 'F-Q-03-01', issue: '01', issueDate: '2016-04-01' } },
}

export interface CorrectiveAction { description: string; responsibility: string; completionDate: string }
export interface NcrData {
  kind: 'ncr'
  ncrType: NcrType
  orderNumber: string
  customer: string
  factories: string[]
  machineIds: string[]
  machines: ConcessionMachine[]
  /** No longer asked (the machine says it); kept on NCRs that had one. */
  process: string
  raisedBy: string
  assignedTo: string
  sources: NcrSource[]
  sourceOther: string
  totalQuantity: string
  rejectedQuantity: string
  description: string
  immediateAction: string
  responsiblePerson: string
  dispositions: typeof NCR_DISPOSITIONS[number][]
  correctiveActionRequired: boolean | null
  /** When the correction was carried out (closed). */
  correctionDate: string
  rootCause: string
  completedBy: string
  correctiveActions: CorrectiveAction[]
  effectivenessDetails: string
  effectiveness: typeof EFFECTIVENESS[number]
  effectivenessDate: string
}
export interface CustomerComplaintData {
  kind: 'customer-complaint'
  orderNumber: string
  customer: string
  productName: string
  itemCode: string
  contactPerson: string
  email: string
  telephone: string
  /** Picked from the item's dimensions (or added). */
  dimensions: string[]
  /** Picked from the colours the orders carry (or added). */
  colour: string[]
  invoiceNumber: string
  invoiceDate: string
  quantity: string
  nonComplianceDetails: string
  issues: ComplaintIssue[]
  issueOther: string
  description: string
  processedQuantity: string
  lostQuantity: string
  reportDate: string
  reportName: string
  signature: string
}
export type QualityRecordData = NcrData | CustomerComplaintData
export interface QualityRecord {
  id: string
  kind: QualityKind
  reference: string
  date: string
  data: QualityRecordData
  status: QualityStatus
  closedAt: string | null
  /** The record this one is tied to: a complaint's external NCR, or the complaint an NCR came from. */
  linkedRecord: { id: string; kind: QualityKind; reference: string } | null
  /** Photos attached before the form had sections: shown with the last one. */
  imageIds: string[]
  /** Each section's photos. */
  sectionImageIds: Partial<Record<QualitySection, string[]>>
  form: FormReference
  /** An NCR's response link, when one was sent. */
  responseLink?: NcrResponseLink | null
  version: number
  createdAt: string
  createdById: string
  createdByName: string
  updatedAt: string
  updatedByName: string
}
export interface SaveQualityRecordRequest {
  submissionId?: string
  version?: number
  reference: string
  date: string
  data: QualityRecordData
  status?: QualityStatus
  imageIds: string[]
  sectionImageIds?: Partial<Record<QualitySection, string[]>>
}
export interface QualityRecordListQuery {
  q?: string; from?: string; to?: string; category?: string; factory?: string; status?: QualityStatus; type?: NcrType; offset?: number; limit?: number
  /** Excel's column filters, as JSON (ColumnFilters). */
  cf?: string
  /** The column sorted by, "key:asc" or "key:desc"; the date, newest first, when absent. */
  sort?: string
}
export interface QualityRecordList { records: QualityRecord[]; total: number; hasMore: boolean }
export interface QualityRecordOptions { factories: string[]; machines: ConcessionMachine[] }
/** GET …/item-options — what a complaint's dimensions and colours are picked from. */
export interface QualityItemOptions { dimensions: string[]; colours: string[] }

/** The lists the factory keeps for its quality forms (Configuration → Complaint colours). */
export const QUALITY_LISTS = ['colour'] as const
export type QualityList = typeof QUALITY_LISTS[number]
export interface QualityListValue { id: string; list: QualityList; value: string; position: number }

/**
 * The dimensions a product's name carries: an item is named "<product> : <dim> : <dim> : …"
 * (e.g. "SM Gondola Head Upright Tube : 2250 : 30X30 : …"), so the parts after the first are its
 * dimensions — each once, in order.
 */
export function productNameDimensions(name: string): string[] {
  const parts = name.split(':').map((p) => p.trim())
  return Array.from(new Set(parts.slice(1).filter(Boolean)))
}
export type QualityOrder = ConcessionOrder
export type QualityItem = ConcessionItem

/** A blank form. Names (Raised by, Name…) start empty: they are typed by hand. */
export function emptyQualityData(kind: QualityKind, today: string): QualityRecordData {
  if (kind === 'ncr') return {
    kind, ncrType: 'internal', orderNumber: '', customer: '', factories: [], machineIds: [], machines: [], process: '', raisedBy: '', assignedTo: '', sources: [], sourceOther: '', totalQuantity: '', rejectedQuantity: '', description: '', immediateAction: '', responsiblePerson: '', dispositions: [], correctiveActionRequired: null, correctionDate: '', rootCause: '', completedBy: '', correctiveActions: [], effectivenessDetails: '', effectiveness: 'Pending', effectivenessDate: '',
  }
  return { kind, orderNumber: '', customer: '', productName: '', itemCode: '', contactPerson: '', email: '', telephone: '', dimensions: [], colour: [], invoiceNumber: '', invoiceDate: '', quantity: '', nonComplianceDetails: '', issues: [], issueOther: '', description: '', processedQuantity: '', lostQuantity: '', reportDate: today, reportName: '', signature: '' }
}

// ---- §29 — an NCR answered through a link --------------------------------------------------

/** Where the response link opens, without an account: /ncr-response/<token>. */
export const NCR_RESPONSE_PATH = '/ncr-response'
export const NCR_RESPONSE_DEFAULT_DAYS = 14
export const NCR_RESPONSE_MAX_DAYS = 60

/** The link of an NCR as the register shows it (the token itself is shown once, when it is made). */
export interface NcrResponseLink {
  recipient: string
  expiresAt: string
  expired: boolean
  openedAt: string | null
  submittedAt: string | null
  submittedBy: string
}

/** What the person answering sees: the non-conformity, and what they write. */
export interface NcrResponseView {
  reference: string
  date: string
  ncrType: NcrType
  orderNumber: string
  customer: string
  machines: string[]
  sources: string[]
  totalQuantity: string
  rejectedQuantity: string
  description: string
  recipient: string
  expiresAt: string
  submittedAt: string | null
  response: NcrResponse
}

/** What the link writes into the NCR: the correction and the corrective action, and who wrote them. */
export interface NcrResponse {
  respondentName: string
  immediateAction: string
  responsiblePerson: string
  correctionDate: string
  rootCause: string
  correctiveActions: CorrectiveAction[]
  /** What is done with the non-conforming product (scrap, repair…). */
  dispositions: NcrData['dispositions']
  /** Whether a corrective action is required; null while unanswered. */
  correctiveActionRequired: boolean | null
}

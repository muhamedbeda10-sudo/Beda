/** The concessions register: snapshots keep the record readable after ERP imports change. */
export interface ConcessionMachine {
  id: string
  code: string
  displayName: string
  factory: string
}

export interface ConcessionCategory {
  id: string
  name: string
}

export interface ConcessionItem {
  itemCode: string
  item: string
}

export interface ConcessionOrder {
  orderNumber: string
  customer: string
}

export interface CreateConcessionRequest extends ConcessionItem {
  /** Kept on retries, so a lost response never makes a second record. */
  submissionId: string
  date: string
  factories: string[]
  machineIds: string[]
  orderNumber: string
  description: string
  quantity: string
  categoryId: string
  /** Typed by hand: who granted the concession. */
  concessionBy: string
  imageIds: string[]
}

/** A correction of a saved concession: the same fields, against the version that was read. */
export interface UpdateConcessionRequest extends Omit<CreateConcessionRequest, 'submissionId'> {
  version: number
}

export interface Concession extends ConcessionItem {
  id: string
  date: string
  factories: string[]
  machines: ConcessionMachine[]
  customer: string
  orderNumber: string
  description: string
  quantity: string
  categoryId: string
  categoryName: string
  concessionBy: string
  /** The account picked on records made before Concession BY was typed; null since. */
  concessionById: string | null
  imageIds: string[]
  createdAt: string
  createdById: string
  createdByName: string
  /** Bumped by every correction; a save against an older one is refused (409). */
  version: number
  /** The last correction; null while it was never corrected. */
  updatedAt: string | null
  updatedByName: string | null
}

export interface ConcessionOptions {
  factories: string[]
  machines: ConcessionMachine[]
  categories: ConcessionCategory[]
}

export interface ConcessionListQuery {
  q?: string
  factory?: string
  machineId?: string
  categoryId?: string
  from?: string
  to?: string
  /** Excel's column filters, as JSON (ColumnFilters), and the sort as "column:asc|desc". */
  cf?: string
  sort?: string
  offset?: number
  limit?: number
}

export interface ConcessionListResponse {
  concessions: Concession[]
  total: number
  hasMore: boolean
}

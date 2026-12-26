// ============================================================================
// Forms: the inspection record on the factory's own controlled forms (the
// check sheets F-Q-02-05…19, the welding station's F-PD-03-07…10 and the daily
// Inspection Sheet F-Q-02-04). What the API hands over to fill one: a session
// with its samples, each sample's readings, defects and coils. One session
// fills a check sheet; the sessions sampled on one factory day fill the daily
// sheet (their samples of that day only).
// ============================================================================

export interface InspectionSheetDimension {
  name: string
  nominal: number | null
  tolPlus: number | null
  tolMinus: number | null
  unit: string
  actual: number | null
  status: string
}

export interface InspectionSheetDefect {
  defectName: string
  qty: number
  disposition: string
  notes: string
}

export interface InspectionSheetSample {
  index: number
  recordedAt: string
  inspectorName: string
  sampleQty: number
  drawing: string
  coils: { coilNumber: string; thickness: number | null }[]
  dimensions: InspectionSheetDimension[]
  defects: InspectionSheetDefect[]
  /** The liquid penetrant test recorded with a welding sample; absent when it has none. */
  pt?: InspectionSheetPt
}

export interface InspectionSheetPt {
  cleanerLot: string
  penetrantLot: string
  developerLot: string
  /** The products of those lots, from the consumables' list; empty when a lot is not in it. */
  cleanerName: string
  penetrantName: string
  developerName: string
  /** The coil the connector was made from. */
  connectorCoil: string
  /** On older records only, as they were typed. */
  sampleSize: string
  indicationType: string
  indicationSize: string
  finalResult: string
  notes: string
  /** Each tested weld length with its verdict. */
  lengths: { lengthMm: number; accepted: boolean }[]
}

export interface InspectionSheetSession {
  id: string
  seq: number
  orderNumber: string
  customer: string
  item: string
  itemCode: string
  workCenterCode: string
  machine: string
  factory: string
  process: string
  drawing: string
  /** The order sheet's Pivot column: the line's planning week. */
  planningWeek: string
  thicknessMm: number | null
  colour: string
  inspectorName: string
  startedAt: string
  closedAt: string | null
  status: string
  finalQty: number | null
  producedQty: number | null
  samples: InspectionSheetSample[]
}

export interface InspectionSheetsResponse {
  sessions: InspectionSheetSession[]
  /** The factory's time zone: the times on a sheet are the factory's. */
  timeZone: string
  /** A day's sheet holds at most SHEET_DAY_MAX_SESSIONS; more matched. */
  truncated: boolean
}

/** The most sessions one day's sheet reads. */
export const SHEET_DAY_MAX_SESSIONS = 400

/**
 * One line of the Forms page: an item made or inspected on a machine on one
 * factory day (08:00 to 08:00), under one CUS number. An item is its code
 * together with its name. Several sessions of the
 * item on that machine and day are one record; a session worked over several
 * days is a record for each of them.
 */
export interface FormRecord extends Omit<InspectionSheetSession, 'finalQty' | 'producedQty' | 'startedAt' | 'closedAt' | 'status' | 'seq' | 'id' | 'planningWeek'> {
  /** Names the record: the day, the machine, the CUS number and the item. */
  key: string
  /** The factory day, YYYY-MM-DD. */
  day: string
  sessionIds: string[]
  /** Pieces made: the production record of that day, or the quantity the sessions were closed with. Null when neither says. */
  quantity: number | null
  quantityFrom: 'production' | 'closing' | null
  /** Pieces rejected on the line before the first-part release, over the record's sessions. */
  rejectedBefore: number
  /** What the record's sessions hold against the item on their other days: a disposition other than accepted, or "Fail" for a reading out of tolerance. */
  otherDays: { day: string; what: string }[]
  /** The planning week: the production record's, or the order sheet's. */
  pivot: string
}

export interface FormRecordsResponse {
  records: FormRecord[]
  timeZone: string
  /** More matched than FORM_RECORDS_MAX: the newest days are given. */
  truncated: boolean
}

/** The most records, and the most days, one search of the Forms page reads. */
export const FORM_RECORDS_MAX = 400
export const FORM_RECORDS_MAX_DAYS = 31

export const CUSTOM_COLUMNS = ['day', 'time', 'order', 'item', 'machine', 'inspector', 'coil', 'quantity', 'decision', 'defects', 'drawing'] as const
export const NON_STANDARD = 'Non-standard, not an issued form'
export interface CustomSheet {
  name: string
  label: string
  definition: { columns: { field: typeof CUSTOM_COLUMNS[number]; label: string }[] }
}
export interface SavedCustomSheet extends CustomSheet { id: string; version: number }

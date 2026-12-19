// ============================================================================
// Reports — the inspection record on the factory's own controlled forms (the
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

export const CUSTOM_COLUMNS = ['day', 'time', 'order', 'item', 'machine', 'inspector', 'coil', 'quantity', 'decision', 'defects', 'drawing'] as const
export const NON_STANDARD = 'Non-standard, not an issued form'
export interface CustomSheet {
  name: string
  label: string
  definition: { columns: { field: typeof CUSTOM_COLUMNS[number]; label: string }[] }
}
export interface SavedCustomSheet extends CustomSheet { id: string; version: number }

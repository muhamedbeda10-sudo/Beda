// ============================================================================
// QA → Analysis: the quality registers' figures on one small page. Each part
// is there only for whoever may open its register, so the page needs no
// permission of its own; null is a register the person may not open.
// ============================================================================

import type { Permission } from './permissions'

export const QA_ANALYSIS_PATH = '/qa/analysis'

/** Whoever holds any of these has something to read on the page. */
export const QA_ANALYSIS_NEEDS: readonly Permission[] = [
  'view-customer-complaints', 'view-ncr', 'view-receiving', 'view-suppliers', 'view-outsource', 'view-calibration',
]

/** The longest period the page adds up, in months: a column a month still reads. */
export const QA_ANALYSIS_MAX_MONTHS = 36

/** A name and how many: a source of NCRs, a reason for Hold. */
export interface QaCount { label: string; count: number }

/** Records dated in the period, month by month (every month of it, zeros included), and the ones still open whatever their date. */
export interface QaRecordsAnalysis {
  total: number
  open: number
  months: { month: string; count: number }[]
  /** What they are about: an NCR's sources, a complaint's issues; a record with two counts under both. */
  about: QaCount[]
}

export interface QaReceivingAnalysis {
  /** The items delivered in the period, by the decision they stand at now. */
  accepted: number
  partial: number
  rejected: number
  hold: number
  pending: number
  /** On Hold now, whatever the date. */
  holdNow: number
  /** Decisions in the period that replaced a different one. */
  changed: number
  months: { month: string; accepted: number; partial: number; rejected: number; hold: number; pending: number }[]
  /** Why items were put on Hold in the period, the ones decided since too. */
  holdReasons: QaCount[]
  /** The suppliers with the most items rejected (whole or part) in the period. */
  suppliers: { supplier: string; items: number; rejected: number }[]
}

export interface QaOutsourceAnalysis {
  inspected: number
  accepted: number
  rejected: number
  hold: number
  concession: number
  suppliers: { supplier: string; inspected: number; rejected: number }[]
}

/** As it stands today. */
export interface QaCalibrationAnalysis { inUse: number; overdue: number; dueSoon: number; notCalibrated: number }

/** As it stands today: by status, and by the grade of each one's latest periodic rating. */
export interface QaSuppliersAnalysis { total: number; approved: number; rejected: number; inProgress: number; notAssessed: number; gradeA: number; gradeB: number; gradeC: number; notRated: number }

/** The coils delivered in the period, and the ones whose certificate has not come. */
export interface QaMtcAnalysis { coils: number; missing: number }

export interface QaAnalysis {
  from: string
  to: string
  complaints: QaRecordsAnalysis | null
  ncr: QaRecordsAnalysis | null
  receiving: QaReceivingAnalysis | null
  mtc: QaMtcAnalysis | null
  outsource: QaOutsourceAnalysis | null
  calibration: QaCalibrationAnalysis | null
  suppliers: QaSuppliersAnalysis | null
}

/** The months a period touches, "2026-10" each, in order. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  let [y, m] = from.split('-').map(Number)
  const last = to.slice(0, 7)
  for (;;) {
    const month = `${y}-${String(m).padStart(2, '0')}`
    if (month > last) return out
    out.push(month)
    if (++m > 12) { m = 1; y += 1 }
  }
}

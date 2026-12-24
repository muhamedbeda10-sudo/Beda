import { rejectRate } from '@qc/shared/kpi'

/** A machine the breakdown counts, over the period: made is produced + rejected. */
export interface CountedMachine {
  key: string
  label: string
  made: number
  productionDefectPieces: number
}

export interface RateScope {
  /** The machines left off the dashboard that made something in the figure, by name. */
  leftOff: string[]
  made: number
  rejected: number
  /** The rate of the machines on the dashboard alone, as the page's other figures show it. */
  ratePct: number | null
}

/**
 * Why the breakdown's reject rate differs from the plant trend's: it counts
 * the machines left off the dashboard too. Null when none of them made
 * anything in the figure: then the two are the same rate.
 * `onDashboard` is the general page's own machines of the same pick, so the
 * rate given here is the one the reader sees there.
 */
export function rateScopeOf(
  counted: readonly CountedMachine[],
  onDashboard: readonly { piecesProduced: number; productionDefectPieces: number }[],
  leftOutCodes: readonly string[],
): RateScope | null {
  const out = new Set(leftOutCodes.map((c) => c.trim().toLowerCase()))
  const left = counted.filter((m) => out.has(m.key.trim().toLowerCase()) && m.made > 0)
  if (left.length === 0) return null
  const sum = <T,>(rows: readonly T[], of: (row: T) => number) => rows.reduce((n, r) => n + of(r), 0)
  return {
    leftOff: left.map((m) => m.label).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    made: sum(left, (m) => m.made),
    rejected: sum(left, (m) => m.productionDefectPieces),
    ratePct: rejectRate(sum(onDashboard, (m) => m.productionDefectPieces), sum(onDashboard, (m) => m.piecesProduced)),
  }
}

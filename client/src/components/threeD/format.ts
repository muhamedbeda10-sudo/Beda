// §30 — how a dimension's specification and a reading are written, in one place for the list, the model and the record.

import type { DimensionStatus } from '@qc/shared/types'
import type { ThreeDReading, ThreeDResult } from '@qc/shared/threeD'
import type { BadgeTone } from '@/components/ui'

/** A number without the noise of its storage: 51.5, not 51.5000. */
export const fmt = (n: number): string => String(Number(n.toFixed(4)))

/** "+1.5 / −0.5", or "±1" when both sides are the same. */
export function toleranceText(tolPlus: number, tolMinus: number): string {
  const plus = Math.abs(tolPlus)
  const minus = Math.abs(tolMinus)
  return plus === minus ? `±${fmt(plus)}` : `+${fmt(plus)} / −${fmt(minus)}`
}

/** "51 +1.5 / −0.5 mm"; "no nominal" where there is none to judge against. */
export function specText(r: Pick<ThreeDReading, 'nominal' | 'tolPlus' | 'tolMinus' | 'unit'>): string {
  if (r.nominal === null) return 'no nominal'
  return `${fmt(r.nominal)} ${toleranceText(r.tolPlus, r.tolMinus)}${r.unit ? ` ${r.unit}` : ''}`
}

export const STATUS_WORD: Record<DimensionStatus, string> = { Pass: 'Pass', Warning: 'Near limit', Fail: 'Out', Pending: '—' }

export const resultBadge = (r: ThreeDResult): BadgeTone => (r === 'Pass' ? 'green' : r === 'Fail' ? 'red' : 'neutral')

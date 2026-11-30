// The headline of the Overview and Cost tabs: the month so far in one big figure, its pace against last month, a
// bullet of the month so far, its estimated end and last month's whole, and beside it what stands out.

import { Card } from '@/components/ui'
import { DeltaChip, Insights } from './common'
import { Bullet } from './charts'
import { monthProgress, ymOf } from './derive'
import type { Insight } from './insights'
import { fmtNum, monthName, monthYear } from './format'

export function MonthHero({
  at,
  title,
  value,
  unit,
  failure,
  pace,
  lastMonth,
  note,
  estimate,
  lastTotal,
  insights,
}: {
  /** TedEn's "now" (when the proxy read it): its month, and how far into it, on TedEn's UTC days. */
  at: Date
  title: string
  /** The month so far; null when its part did not come (`failure` says why). */
  value: number | null
  unit?: string
  failure: string
  /** This month's daily pace against last month's, in percent. */
  pace: number | null
  /** Last month, 1–12. */
  lastMonth: number
  /** A word after the pace (no currency stated). */
  note?: string
  estimate: number | null
  lastTotal: number | null
  insights: (Insight | null)[]
}) {
  const suffix = unit ? ` ${unit}` : ''
  const month = ymOf(at)
  const { elapsedDays, daysInMonth } = monthProgress(at)
  return (
    <Card className="overflow-hidden p-0">
      <div className="grid lg:grid-cols-[1.4fr_1fr]">
        <div className="p-5 sm:p-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-700 dark:text-brand-300">
            {monthYear(month.year, month.month)} · day {Math.min(daysInMonth, Math.ceil(elapsedDays))} of {daysInMonth}
          </p>
          <h2 className="mt-3 text-sm font-medium text-slate-600 dark:text-slate-300">{title}</h2>
          {value === null ? (
            <p className="mt-2 text-sm text-rose-700 dark:text-rose-300">{failure}</p>
          ) : (
            <>
              <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <span className="text-4xl font-semibold tracking-tight text-slate-900 tabular-nums sm:text-5xl dark:text-white">{fmtNum(value)}</span>
                {unit && <span className="text-lg font-medium text-slate-500 dark:text-slate-400">{unit}</span>}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
                {pace !== null ? (
                  <>
                    <DeltaChip pct={pace} />
                    <span>a day, against {monthName(lastMonth)}</span>
                  </>
                ) : (
                  <span>No figure for {monthName(lastMonth)} to compare with</span>
                )}
                {note && (
                  <>
                    <span aria-hidden className="text-slate-400">
                      ·
                    </span>
                    <span>{note}</span>
                  </>
                )}
              </div>
              <div className="mt-6 max-w-xl">
                <Bullet
                  done={value}
                  estimate={estimate}
                  mark={lastTotal !== null ? { value: lastTotal, label: `${monthName(lastMonth)} total` } : null}
                  label={`${fmtNum(value)}${suffix} so far${estimate ? `, about ${fmtNum(estimate)}${suffix} by month end` : ''}${lastTotal !== null ? `; ${monthName(lastMonth)}: ${fmtNum(lastTotal)}${suffix}` : ''}`}
                />
              </div>
            </>
          )}
        </div>
        <div className="border-t border-slate-100 bg-slate-50/70 p-5 sm:p-6 lg:border-l lg:border-t-0 dark:border-slate-800 dark:bg-slate-800/30">
          <Insights items={insights} />
        </div>
      </div>
    </Card>
  )
}

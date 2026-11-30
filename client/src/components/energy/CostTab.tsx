// What the electricity costs: this month so far against last month and where it is heading (an estimate, drawn
// dashed), what a kWh costs, the cost month by month, the same month a year before, and the cost of a kWh over time.

import { useMemo } from 'react'
import { deltaPct } from '@qc/shared/kpi'
import { useTedEnergy } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { TedResponse } from '@/lib/tedEnergy'
import { costPerKwh, costPerKwhByMonth, dailyPaceChange, findMonth, lastWholeMonths, monthsSpanned, previousMonth, projectMonthEnd, sameMonth, ymOf } from './derive'
import { DeltaChip, EnergyCard, Kpi, KindView, TabFrame, dataOf } from './common'
import { MUTED, MonthColumns, Sparkline, TimeChart, TONES } from './charts'
import { MonthHero } from './MonthHero'
import { costEndInsight, paceInsight, rateInsight } from './insights'
import { fmtCompact, fmtNum, fmtRate, monthLabel, monthName, monthYear } from './format'

export const COST_KINDS = ['compareCost', 'comparePower', 'costCard', 'cards', 'totalCost'] as const
export type CostData = TedResponse<(typeof COST_KINDS)[number]>

export function CostTab() {
  const { factoryTimeZone } = useAuth()
  const query = useTedEnergy(COST_KINDS)
  return (
    <TabFrame query={query} timeZone={factoryTimeZone} skeleton="cost">
      {(data) => <CostView data={data} />}
    </TabFrame>
  )
}

export function CostView({ data }: { data: CostData }) {
  const r = data.results
  const c = useMemo(() => {
    const at = new Date(data.fetchedAt)
    const month = ymOf(at)
    const last = previousMonth(month)
    const cost = findMonth(dataOf(r.costCard), month)?.cost ?? null
    const kWh = findMonth(dataOf(r.cards), month)?.kWh ?? null
    const lastCost = findMonth(dataOf(r.totalCost), last)?.value ?? null
    const monthly = dataOf(r.compareCost) ?? []
    const beforeLast = findMonth(monthly, previousMonth(last))?.value ?? null
    const rates = costPerKwhByMonth(dataOf(r.compareCost), dataOf(r.comparePower))
    // The months from the first rate to the last, a month without one left as a gap.
    const rateMonths = monthsSpanned(rates)
    const lastRate = findMonth(rates, last)?.value ?? null
    const rate = costPerKwh(cost, kWh)
    const yearRows = monthly.filter((x) => x.year === month.year)
    const missingThisYear = Array.from({ length: month.month }, (_, i) => i + 1).filter((mo) => !yearRows.some((x) => x.month === mo))
    const sameLastYear = monthly.filter((x) => x.year === month.year - 1 && findMonth(monthly, { year: month.year, month: x.month })).map((x) => ({ month: x.month, before: x.value, now: findMonth(monthly, { year: month.year, month: x.month })!.value }))
    return {
      at, month, last, cost, lastCost, beforeLast, rates, rateMonths, rate, lastRate, monthly, missingThisYear, sameLastYear,
      estimate: projectMonthEnd(cost, at),
      pace: dailyPaceChange(cost, lastCost, at),
      yearToDate: yearRows.length ? yearRows.reduce((n, x) => n + x.value, 0) : null,
      spark: lastWholeMonths(monthly, month),
    }
  }, [data, r])
  const vsLast = c.estimate !== null && c.lastCost ? deltaPct(c.estimate, c.lastCost) : null

  return (
    <div className="space-y-4">
      <MonthHero
        at={c.at}
        title="Cost so far"
        value={r.costCard?.ok ? c.cost : null}
        failure={`This month’s cost didn’t load from TedEn${r.costCard && !r.costCard.ok ? ` (${r.costCard.error})` : ''}.`}
        pace={c.pace}
        lastMonth={c.last.month}
        note="No currency is stated by TedEn"
        estimate={c.estimate}
        lastTotal={c.lastCost}
        insights={[paceInsight(c.pace, c.month.month, c.last.month, 'cost'), costEndInsight(c.estimate, c.lastCost, c.last.month), rateInsight(c.rates)]}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Month-end estimate" estimate value={c.estimate === null ? '—' : fmtNum(c.estimate)} failed={!r.costCard?.ok} delta={<DeltaChip pct={vsLast} />} against={vsLast !== null ? `vs ${monthName(c.last.month).slice(0, 3)}` : c.estimate === null ? 'Too early in the month' : undefined} foot="At this month’s pace so far." />
        <Kpi label="Cost per kWh" value={fmtRate(c.rate)} failed={!r.costCard?.ok || !r.cards?.ok} delta={<DeltaChip pct={deltaPct(c.rate, c.lastRate)} />} against={c.lastRate !== null ? `vs ${monthName(c.last.month).slice(0, 3)}` : undefined} spark={<Sparkline values={c.rates.filter((x) => !sameMonth(x, c.month)).slice(-12).map((x) => x.value)} label="Cost per kWh by month" />} foot="Worked out: cost ÷ kWh." />
        <Kpi label={`${monthName(c.last.month)} cost`} value={fmtNum(c.lastCost)} failed={!r.totalCost?.ok} delta={<DeltaChip pct={deltaPct(c.lastCost, c.beforeLast)} />} against={c.beforeLast !== null ? `vs ${monthName(previousMonth(c.last).month).slice(0, 3)}` : undefined} spark={<Sparkline values={c.spark} label="Cost by month, the last whole months" />} />
        <Kpi
          label={`${c.month.year} so far`}
          value={fmtNum(c.yearToDate)}
          failed={!r.compareCost?.ok}
          against={c.missingThisYear.length ? `No figures for ${c.missingThisYear.map(monthName).join(', ')}` : `January to ${monthName(c.month.month)}`}
          spark={<Sparkline values={Array.from({ length: c.month.month }, (_, i) => findMonth(c.monthly, { year: c.month.year, month: i + 1 })?.value ?? null)} label={`Cost by month in ${c.month.year}`} />}
        />
      </div>

      <EnergyCard title="Cost by month" subtitle="Each month’s cost. This month: what’s spent so far, and the rest at the same pace (dashed, an estimate).">
        <KindView
          result={r.compareCost}
          height={220}
          render={(rows) => <MonthColumns rows={rows} month={c.month} estimate={c.estimate} unit="" what="Cost" />}
        />
      </EnergyCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <EnergyCard title="The same month, a year before" subtitle="Months TedEn has for both years">
          <KindView
            result={r.compareCost}
            height={160}
            has={() => c.sameLastYear.length > 0}
            empty="TedEn has no month for both this year and the last yet."
            render={() => {
              const max = Math.max(...c.sameLastYear.flatMap((x) => [x.before, x.now]))
              return (
                <ul className="space-y-4">
                  {c.sameLastYear.map((x) => {
                    const current = x.month === c.month.month
                    return (
                      <li key={x.month}>
                        <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
                          <span className="font-medium text-slate-900 dark:text-white">
                            {monthName(x.month)}
                            {current && <span className="ms-1 text-xs font-normal text-slate-500 dark:text-slate-400">(so far)</span>}
                          </span>
                          <DeltaChip pct={deltaPct(x.now, x.before)} />
                        </div>
                        {[
                          { year: c.month.year - 1, value: x.before, tone: MUTED },
                          { year: c.month.year, value: x.now, tone: TONES[0] },
                        ].map((b) => (
                          <div key={b.year} className="mt-1 flex items-center gap-2 text-xs">
                            <span className="w-9 shrink-0 tabular-nums text-slate-500 dark:text-slate-400">{b.year}</span>
                            <span className="block h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <span className={`block h-full rounded-full ${b.tone.bg}`} style={{ width: `${(b.value / max) * 100}%` }} />
                            </span>
                            <span className="w-20 shrink-0 text-end font-semibold tabular-nums text-slate-800 dark:text-slate-100">{fmtNum(b.value)}</span>
                          </div>
                        ))}
                      </li>
                    )
                  })}
                </ul>
              )
            }}
          />
        </EnergyCard>

        <EnergyCard title="Cost per kWh, month by month" subtitle="Worked out for each month: its cost ÷ its kWh. TedEn doesn’t state the tariff itself.">
          <KindView
            result={r.compareCost}
            height={160}
            render={() =>
              !r.comparePower?.ok ? (
                <KindView result={r.comparePower} render={() => null} />
              ) : c.rates.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">No month has both a cost and a consumption.</p>
              ) : (
                <TimeChart
                  unit="per kWh"
                  height={220}
                  format={fmtRate}
                  axisFormat={(n) => (n >= 10 ? fmtCompact(n) : fmtRate(n))}
                  labels={c.rateMonths.map((x) => monthLabel(x.year, x.month, c.month.year))}
                  titles={c.rateMonths.map((x) => monthYear(x.year, x.month))}
                  series={[{ key: 'rate', label: 'Cost per kWh', values: c.rateMonths.map((x) => findMonth(c.rates, x)?.value ?? null), tone: TONES[0], kind: 'line', linear: true, dots: true }]}
                  markers={[{ index: c.rateMonths.length - 1, series: 'rate', label: fmtRate(c.rates[c.rates.length - 1].value), tone: 'peak' }]}
                  summary={`Cost per kWh from ${monthYear(c.rates[0].year, c.rates[0].month)}: between ${fmtRate(Math.min(...c.rates.map((x) => x.value)))} and ${fmtRate(Math.max(...c.rates.map((x) => x.value)))}.`}
                />
              )
            }
          />
        </EnergyCard>
      </div>
    </div>
  )
}

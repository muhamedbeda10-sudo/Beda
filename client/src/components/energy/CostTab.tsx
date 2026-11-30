// What the electricity costs: this month so far and a clearly marked month-end estimate, what a kWh costs, every
// month this year against the same month last year, and the cost month by month.

import { CalendarClock, Coins, Gauge, History } from 'lucide-react'
import { LineChart, StackedColumnChart } from '@/components/dashboard/charts'
import { useTedEnergy } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { TedResponse } from '@/lib/tedEnergy'
import { costPerKwh, costPerKwhByMonth, findMonth, monthsOfYear, monthsSpanned, previousMonth, projectMonthEnd, sameMonth, ymOf } from './derive'
import { EnergyCard, KindProblem, Kpi, KindView, MONTH_RUNNING, Note, SERIES, TabFrame, dataOf, periodColumns } from './common'
import { fmtCompact, fmtNum, fmtRate, monthLabel, monthName } from './format'

export const COST_KINDS = ['compareCost', 'comparePower', 'costCard', 'cards', 'totalCost'] as const
export type CostData = TedResponse<(typeof COST_KINDS)[number]>

const ESTIMATE_FILL = 'fill-slate-300 dark:fill-slate-600'

export function CostTab() {
  const { factoryTimeZone } = useAuth()
  const query = useTedEnergy(COST_KINDS)
  return <TabFrame query={query} timeZone={factoryTimeZone}>{(data) => <CostView data={data} />}</TabFrame>
}

export function CostView({ data }: { data: CostData }) {
  const r = data.results
  const at = new Date(data.fetchedAt)
  const month = ymOf(at)
  const cost = findMonth(dataOf(r.costCard), month)?.cost ?? null
  const kWh = findMonth(dataOf(r.cards), month)?.kWh ?? null
  const lastCost = findMonth(dataOf(r.totalCost), previousMonth(month))?.value ?? null
  const estimate = projectMonthEnd(cost, at)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="تكلفة الشهر لحد دلوقتي" icon={<Coins className="h-5 w-5" />} tone="violet" value={fmtNum(cost)} sub={monthName(month.month)} failed={!r.costCard?.ok} />
        <Kpi label="تقدير آخر الشهر" icon={<CalendarClock className="h-5 w-5" />} tone="amber" value={estimate === null ? '—' : `≈ ${fmtNum(estimate)}`} sub={estimate === null ? 'بدري على التقدير (أول يوم في الشهر)' : 'تقدير: لو فضل نفس معدل الأيام اللي فاتت'} failed={!r.costCard?.ok} />
        <Kpi label="تكلفة الكيلووات ساعة" icon={<Gauge className="h-5 w-5" />} tone="neutral" value={fmtRate(costPerKwh(cost, kWh))} unit="/ kWh" sub="الشهر ده · التكلفة ÷ الاستهلاك" failed={!r.costCard?.ok || !r.cards?.ok} />
        <Kpi label="تكلفة الشهر اللي فات" icon={<History className="h-5 w-5" />} tone="neutral" value={fmtNum(lastCost)} sub={monthName(previousMonth(month).month)} failed={!r.totalCost?.ok} />
      </div>
      <Note>TedEn مش بيذكر العملة، فالأرقام مكتوبة من غير عملة. التقدير خط مستقيم من معدل الأيام اللي فاتت، مش فاتورة.</Note>

      <div className="grid gap-4 lg:grid-cols-2">
        <EnergyCard title="كل شهر: السنة دي مقابل اللي فاتت" hint="تكلفة كل شهر من compareCost، السنة الحالية مقابل نفس الشهر السنة اللي فاتت.">
          <KindView
            result={r.compareCost}
            render={(rows) => (
              <>
                  <LineChart
                    unit=""
                    height={230}
                    format={fmtCompact}
                    labels={Array.from({ length: 12 }, (_, i) => monthName(i + 1))}
                    series={[
                      { label: String(month.year), values: monthsOfYear(rows, month.year), className: SERIES[0].stroke },
                      { label: String(month.year - 1), values: monthsOfYear(rows, month.year - 1), className: SERIES[1].stroke },
                    ]}
                  />
                <Note>الشهور اللي مالهاش نقطة مالهاش أرقام في TedEn (زي أغسطس)؛ الشهر الحالي لسه ماخلصش.</Note>
              </>
            )}
          />
        </EnergyCard>

        <EnergyCard title="اتجاه التكلفة" hint="تكلفة كل شهر بالترتيب. الشهر الحالي: اللي اتصرف لحد دلوقتي، وفوقه الباقي حسب التقدير.">
          <KindView
            result={r.compareCost}
            render={(rows) => {
              const months = monthsSpanned(rows)
              const spent = periodColumns(months, { label: (m) => monthLabel(m.year, m.month, month.year), value: (m) => findMonth(rows, m)?.value ?? 0, running: (m) => sameMonth(m, month) }, { whole: 'التكلفة', running: MONTH_RUNNING })
              // Over this month's column, the rest of the estimate: what the month would add at its pace so far.
              const rest = estimate !== null && cost !== null && estimate > cost ? estimate - cost : 0
              return (
                <StackedColumnChart
                  height={230}
                  fitted
                  format={fmtCompact}
                  columns={spent.columns.map((c, i) => (rest && sameMonth(months[i], month) ? { ...c, segments: [...c.segments, { label: 'الباقي (تقدير)', value: rest, className: ESTIMATE_FILL }] } : c))}
                  legend={[...spent.legend, ...(rest ? [{ label: 'الباقي حسب التقدير', className: ESTIMATE_FILL }] : [])]}
                />
              )
            }}
          />
        </EnergyCard>
      </div>

      <EnergyCard title="تكلفة الكيلووات ساعة شهر بشهر" hint="محسوبة لكل شهر: تكلفته (compareCost) ÷ استهلاكه (comparePower). TedEn مش بيدّي التعريفة نفسها.">
        <KindView
          result={r.compareCost}
          render={(rows) => {
            if (!r.comparePower?.ok) return <KindProblem error={r.comparePower?.ok === false ? r.comparePower.error : 'missing from the answer'} />
            const rates = costPerKwhByMonth(rows, r.comparePower.data)
            return rates.length === 0 ? (
              <p className="text-sm text-muted">مفيش شهور فيها تكلفة واستهلاك مع بعض.</p>
            ) : (
              <>
                  <LineChart unit="" height={210} format={fmtRate} labels={rates.map((m) => monthLabel(m.year, m.month, month.year))} series={[{ label: 'تكلفة الكيلووات ساعة', values: rates.map((m) => m.value), className: SERIES[2].stroke }]} />
                <Note>رقم محسوب، مش من TedEn مباشرة؛ الشهور اللي ناقصها رقم من الاتنين مش ظاهرة.</Note>
              </>
            )
          }}
        />
      </EnergyCard>
    </div>
  )
}

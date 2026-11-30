// The Energy section's overview: this month's consumption and cost, against last month a day for a day, what a kWh
// costs, the last 30 days, this month against the last, and each line's share of the last seven days.

import { Coins, Gauge, TrendingUp, Zap } from 'lucide-react'
import { StackedColumnChart } from '@/components/dashboard/charts'
import { useTedEnergy } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { TedResponse } from '@/lib/tedEnergy'
import { costPerKwh, dailyPaceChange, daysInMonth, findMonth, monthProgress, previousMonth, shares, ymOf } from './derive'
import { EnergyCard, Kpi, KindView, Note, ShareBars, TODAY_NAMES, TabFrame, changeTone, dataOf, lineColors, periodColumns } from './common'
import { dayShort, fmtChange, fmtCompact, fmtNum, fmtRate, monthName } from './format'

export const OVERVIEW_KINDS = ['cards', 'costCard', 'monthlyConsumption', 'totalCost', 'last30', 'linesWeek'] as const
export type OverviewData = TedResponse<(typeof OVERVIEW_KINDS)[number]>

export function OverviewTab() {
  const query = useTedEnergy(OVERVIEW_KINDS)
  const { factoryTimeZone } = useAuth()
  return <TabFrame query={query} timeZone={factoryTimeZone}>{(data) => <OverviewView data={data} />}</TabFrame>
}

export function OverviewView({ data }: { data: OverviewData }) {
  const r = data.results
  // TedEn's "now": its month and its days are UTC ones, as of the moment it was read.
  const at = new Date(data.fetchedAt)
  const month = ymOf(at)
  const last = previousMonth(month)
  const kWh = findMonth(dataOf(r.cards), month)?.kWh ?? null
  const cost = findMonth(dataOf(r.costCard), month)?.cost ?? null
  const lastKwh = findMonth(dataOf(r.monthlyConsumption), last)?.value ?? null
  const lastCost = findMonth(dataOf(r.totalCost), last)?.value ?? null
  const pace = dailyPaceChange(kWh, lastKwh, at)
  const rate = costPerKwh(cost, kWh)
  const { elapsedDays, daysInMonth: monthDays } = monthProgress(at)
  const day = Math.min(monthDays, Math.ceil(elapsedDays))
  const pairNames = { whole: monthName(last.month), running: `${monthName(month.month)} (لحد دلوقتي)` }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="استهلاك الشهر" icon={<Zap className="h-5 w-5" />} value={fmtNum(kWh)} unit="kWh" sub={`${monthName(month.month)} حتى الآن · يوم ${day} من ${monthDays}`} failed={!r.cards?.ok} />
        <Kpi label="تكلفة الشهر" icon={<Coins className="h-5 w-5" />} tone="violet" value={fmtNum(cost)} sub="حتى الآن · العملة كما في TedEn" failed={!r.costCard?.ok} />
        <Kpi
          label="مقابل الشهر الماضي"
          icon={<TrendingUp className="h-5 w-5" />}
          tone={changeTone(pace)}
          value={fmtChange(pace)}
          sub={lastKwh !== null && kWh !== null ? `متوسط اليوم ${fmtNum(kWh / elapsedDays)} مقابل ${fmtNum(lastKwh / daysInMonth(last))} kWh` : 'مفيش رقم للشهر الماضي'}
          failed={!r.cards?.ok || !r.monthlyConsumption?.ok}
        />
        <Kpi label="تكلفة الكيلووات ساعة" icon={<Gauge className="h-5 w-5" />} tone="neutral" value={fmtRate(rate)} unit="/ kWh" sub="محسوبة: التكلفة ÷ الاستهلاك" failed={!r.cards?.ok || !r.costCard?.ok} />
      </div>
      <Note>
        «مقابل الشهر الماضي» بيقارن متوسط اليوم في الشهر ده لحد دلوقتي بمتوسط اليوم في الشهر اللي فات كله، عشان الشهر الجاري لسه ماخلصش. TedEn مش بيذكر العملة.
      </Note>

      <div className="grid gap-4 lg:grid-cols-3">
        <EnergyCard title="الاستهلاك اليومي — آخر 30 يوم" hint="استهلاك المصنع كله كل يوم بالكيلووات ساعة، من TedEn. أيام TedEn بتبدأ 00:00 بتوقيت UTC." className="lg:col-span-2">
          <KindView
            result={r.last30}
            height={220}
            render={(days) => (
              <>
                <StackedColumnChart fitted height={220} format={fmtCompact} {...periodColumns(days, { label: (d) => dayShort(d.day), value: (d) => d.value, running: (d) => d === days[days.length - 1] }, TODAY_NAMES)} />
                <Note>آخر عمود هو النهارده ولسه بيتملي، فطبيعي يبان أقل.</Note>
              </>
            )}
          />
        </EnergyCard>

        <EnergyCard title="نصيب كل خط — آخر 7 أيام" hint="استهلاك كل خط إنتاج في آخر سبع أيام (من linesWeek) ونسبته من مجموعهم.">
          <KindView
            result={r.linesWeek}
            render={(rows) => {
              const colors = lineColors(rows.map((x) => x.lineId))
              const byLine = new Map<number, { id: number; name: string; value: number }>()
              for (const x of rows) {
                const line = byLine.get(x.lineId) ?? { id: x.lineId, name: x.line, value: 0 }
                line.value += x.value
                byLine.set(x.lineId, line)
              }
              return (
                <>
                  <ShareBars rows={shares([...byLine.values()]).map((x) => ({ key: String(x.id), name: x.name, value: x.value, share: x.share, color: colors(x.id).bg, text: `${fmtNum(x.value)} kWh` }))} />
                  <Note>مجموع الخطوط ممكن مايساويش إجمالي المشروع بالظبط في TedEn.</Note>
                </>
              )
            }}
          />
        </EnergyCard>
      </div>

      <EnergyCard title="الشهر ده مقابل الشهر اللي فات" hint="الاستهلاك والتكلفة: الشهر اللي فات كامل، والشهر ده لحد دلوقتي.">
        <div className="grid gap-4 sm:grid-cols-2">
          <MonthPair title="الاستهلاك (kWh)" last={lastKwh} current={kWh} names={pairNames} failed={!r.monthlyConsumption?.ok || !r.cards?.ok} />
          <MonthPair title="التكلفة" last={lastCost} current={cost} names={pairNames} failed={!r.totalCost?.ok || !r.costCard?.ok} />
        </div>
      </EnergyCard>
    </div>
  )
}

function MonthPair({ title, last, current, names, failed }: { title: string; last: number | null; current: number | null; names: { whole: string; running: string }; failed: boolean }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1 text-sm font-semibold text-slate-700 dark:text-slate-200">{title}</h3>
      {failed || last === null || current === null ? (
        <p className="py-6 text-center text-sm text-muted">{failed ? 'تعذّرت القراءة من TedEn' : 'مفيش رقم للشهرين'}</p>
      ) : (
        <StackedColumnChart height={170} format={fmtCompact} {...periodColumns([{ value: last, running: false }, { value: current, running: true }], { label: (p) => (p.running ? names.running : names.whole), value: (p) => p.value, running: (p) => p.running }, names)} legend={[]} />
      )}
    </div>
  )
}

// How consumption moves: the last twelve months, the last 30 days with their weekly average, the average day of each
// weekday, and today's hours, the busiest marked.

import { StackedColumnChart, LineChart } from '@/components/dashboard/charts'
import { useTedEnergy } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { TedResponse } from '@/lib/tedEnergy'
import { byHour, findMonth, monthsSpanned, rollingAverage, sameMonth, sumBySlot, weekdayPattern, ymOf } from './derive'
import { EnergyCard, KindView, MONTH_RUNNING, Note, SERIES, TabFrame, periodColumns } from './common'
import { dayShort, fmtCompact, fmtNum, hourLabel, monthLabel, monthYear, weekdayName } from './format'

export const TRENDS_KINDS = ['yearlyConsumption', 'last30', 'sensorStatus'] as const
export type TrendsData = TedResponse<(typeof TRENDS_KINDS)[number]>

/** The factory's week as people there count it: Saturday first. */
const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5]
/** How many of today's hours are marked as its peak. */
const PEAK_HOURS = 3
const PEAK_FILL = 'fill-amber-500 dark:fill-amber-600'

export function TrendsTab() {
  const { factoryTimeZone } = useAuth()
  const query = useTedEnergy(TRENDS_KINDS)
  return <TabFrame query={query} timeZone={factoryTimeZone}>{(data) => <TrendsView data={data} timeZone={factoryTimeZone} />}</TabFrame>
}

export function TrendsView({ data, timeZone }: { data: TrendsData; timeZone: string }) {
  const r = data.results
  const month = ymOf(new Date(data.fetchedAt))
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <EnergyCard title="آخر 12 شهر" hint="استهلاك كل شهر بالكيلووات ساعة (yearlyConsumption).">
          <KindView
            result={r.yearlyConsumption}
            render={(rows) => {
              const span = monthsSpanned(rows)
              const missing = span.filter((m) => !findMonth(rows, m))
              return (
                <>
                  <StackedColumnChart height={230} fitted format={fmtCompact} {...periodColumns(span, { label: (m) => monthLabel(m.year, m.month, month.year), value: (m) => findMonth(rows, m)?.value ?? 0, running: (m) => sameMonth(m, month) }, { whole: 'kWh في الشهر', running: MONTH_RUNNING })} />
                  {missing.length > 0 && <Note>مفيش أرقام في TedEn لـ: {missing.map((m) => monthYear(m.year, m.month)).join('، ')} — العمود فاضي مش صفر.</Note>}
                </>
              )
            }}
          />
        </EnergyCard>

        <EnergyCard title="آخر 30 يوم" hint="استهلاك كل يوم، ومتوسط آخر 7 أيام كاملة عشان الاتجاه يبان من غير تذبذب الأيام.">
          <KindView
            result={r.last30}
            render={(days) => {
              const whole = days.slice(0, -1)
              const avg = [...rollingAverage(whole.map((d) => d.value), 7), null]
              return (
                <>
                    <LineChart
                      fitted
                      unit=""
                      height={230}
                      format={fmtCompact}
                      labels={days.map((d) => dayShort(d.day))}
                      series={[
                        { label: 'kWh في اليوم', values: days.map((d) => d.value), className: SERIES[0].stroke },
                        { label: 'متوسط 7 أيام', values: avg, className: SERIES[2].stroke },
                      ]}
                    />
                  <Note>آخر نقطة هي النهارده ولسه بيتملي، ومش داخلة في المتوسط.</Note>
                </>
              )
            }}
          />
        </EnergyCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <EnergyCard title="نمط أيام الأسبوع" hint="متوسط استهلاك كل يوم من أيام الأسبوع، من آخر 30 يوم (الأيام الكاملة بس).">
          <KindView
            result={r.last30}
            render={(days) => {
              const pattern = weekdayPattern(days, days[days.length - 1].day)
              const counted = pattern.reduce((n, p) => n + p.days, 0)
              return (
                <>
                    <StackedColumnChart
                      height={220}
                      format={fmtCompact}
                      columns={WEEK_ORDER.map((w) => ({ label: weekdayName(w), segments: [{ label: 'متوسط kWh', value: pattern[w].average, className: SERIES[1].fill }] }))}
                      legend={[{ label: 'متوسط kWh في اليوم', className: SERIES[1].fill }]}
                    />
                  <Note>المتوسط من {counted} يوم بس (حوالي 4 من كل يوم)، فاعتبره مؤشر مش قاعدة.</Note>
                </>
              )
            }}
          />
        </EnergyCard>

        <EnergyCard title="ساعات الذروة النهارده" hint="استهلاك كل العدادات في كل ساعة النهارده بتوقيت المصنع؛ أعلى 3 ساعات متعلّم عليهم.">
          <KindView
            result={r.sensorStatus}
            empty="مفيش قراءات النهارده لسه."
            render={(readings) => {
              const hours = byHour(sumBySlot(readings), timeZone)
              const ranked = [...hours].sort((a, b) => b.value - a.value)
              const peak = new Set(ranked.slice(0, PEAK_HOURS).map((h) => h.hour))
              const top = ranked[0]
              return (
                <>
                    <StackedColumnChart
                      height={220}
                      fitted
                      format={fmtCompact}
                      columns={hours.map((h) => ({ label: hourLabel(h.hour), segments: [{ label: peak.has(h.hour) ? 'ذروة' : 'kWh', value: h.value, className: peak.has(h.hour) ? PEAK_FILL : SERIES[0].fill }] }))}
                      legend={[
                        { label: 'kWh في الساعة', className: SERIES[0].fill },
                        { label: `أعلى ${PEAK_HOURS} ساعات`, className: PEAK_FILL },
                      ]}
                    />
                  <Note>
                    أعلى ساعة لحد دلوقتي: <span dir="ltr">{hourLabel(top.hour)}</span> (<span dir="ltr">{fmtNum(top.value)} kWh</span>). اليوم لسه ماخلصش وآخر ساعة ممكن تكون ناقصة، ويوم TedEn بيبدأ 00:00 بتوقيت UTC.
                  </Note>
                </>
              )
            }}
          />
        </EnergyCard>
      </div>
    </div>
  )
}

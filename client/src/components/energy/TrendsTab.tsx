// How consumption moves: the last twelve months (this one with its estimate), the last 30 days with their weekly
// average, the same days as a calendar, the average day of each weekday, and today's hours with the peak marked.

import { useMemo } from 'react'
import { Card } from '@/components/ui'
import { useTedEnergy } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { DayValue, TedResponse } from '@/lib/tedEnergy'
import { byHour, findMonth, projectMonthEnd, rollingAverage, sumBySlot, weekdayPattern, ymOf } from './derive'
import { EnergyCard, Insights, KindView, Note, TabFrame } from './common'
import { ColumnChart, Heatmap, Legend, MUTED, MonthColumns, TimeChart, TONES } from './charts'
import { fridayInsight, peakDayInsight } from './insights'
import { dayLabel, dayWithWeekday, fmtNum, hourLabels, timeIn, weekdayName, weekdayShort, zoneName } from './format'

export const TRENDS_KINDS = ['yearlyConsumption', 'last30', 'sensorStatus'] as const
export type TrendsData = TedResponse<(typeof TRENDS_KINDS)[number]>

/** The factory's week as people there count it: Saturday first, Friday (the day off) last. */
const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5]
/** How many of today's hours are marked as its peak. */
const PEAK_HOURS = 3

export function TrendsTab() {
  const { factoryTimeZone } = useAuth()
  const query = useTedEnergy(TRENDS_KINDS)
  return (
    <TabFrame query={query} timeZone={factoryTimeZone} skeleton="trends">
      {(data) => <TrendsView data={data} timeZone={factoryTimeZone} />}
    </TabFrame>
  )
}

/** The days as weeks (Saturday to Friday) of a calendar: a row a week, a cell a day; no cell outside the days, null for a day TedEn has nothing for. */
function calendarOf(days: readonly DayValue[]) {
  if (days.length === 0) return { weeks: [] as string[][], values: [] as (number | null | undefined)[][] }
  const by = new Map(days.map((d) => [d.day, d.value]))
  const first = Date.parse(`${days[0].day}T00:00:00Z`)
  const last = Date.parse(`${days[days.length - 1].day}T00:00:00Z`)
  const back = (new Date(first).getUTCDay() + 1) % 7 // days since Saturday
  const weeks: string[][] = []
  for (let t = first - back * 86_400_000; t <= last; t += 7 * 86_400_000) weeks.push(Array.from({ length: 7 }, (_, i) => new Date(t + i * 86_400_000).toISOString().slice(0, 10)))
  const [from, to] = [days[0].day, days[days.length - 1].day]
  return { weeks, values: weeks.map((w) => w.map((d) => (d < from || d > to ? undefined : (by.get(d) ?? null)))) }
}

export function TrendsView({ data, timeZone }: { data: TrendsData; timeZone: string }) {
  const r = data.results
  const month = ymOf(new Date(data.fetchedAt))
  const today = data.fetchedAt.slice(0, 10)
  const startLocal = timeIn(`${today}T00:00:00Z`, timeZone)
  const days = useMemo(() => (r.last30?.ok ? r.last30.data : []), [r.last30])
  const partial = days[days.length - 1]?.day === today ? today : undefined

  return (
    <div className="space-y-4">
      {days.length > 0 && (
        <Card className="p-4 sm:p-5">
          <Insights title="Patterns in the last 30 days" items={[fridayInsight(days, partial), peakDayInsight(days, partial)]} />
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <EnergyCard title="Energy by month" subtitle="kWh a month. This month: so far, and the rest at the same pace (dashed, an estimate).">
          <KindView
            result={r.yearlyConsumption}
            height={220}
            render={(rows) => <MonthColumns rows={rows} month={month} estimate={projectMonthEnd(findMonth(rows, month)?.value, new Date(data.fetchedAt))} unit="kWh" what="Energy" />}
          />
        </EnergyCard>

        <EnergyCard title="The last 30 days" subtitle="kWh a day, and the average of the 7 days up to each day. Whole days only: today is left out until it ends.">
          <KindView
            result={r.last30}
            height={220}
            render={(all) => {
              const whole = all.filter((d) => d.day !== partial)
              const avg = rollingAverage(whole.map((d) => d.value), 7)
              return (
                <>
                  <Legend
                    className="mb-2"
                    items={[
                      { key: 'day', label: 'Each day', tone: TONES[0], kind: 'line' },
                      { key: 'avg', label: '7-day average', tone: MUTED, kind: 'line' },
                    ]}
                  />
                  <TimeChart
                    unit="kWh"
                    height={230}
                    labels={whole.map((d) => dayLabel(d.day))}
                    titles={whole.map((d) => dayWithWeekday(d.day))}
                    series={[
                      { key: 'day', label: 'Each day', values: whole.map((d) => d.value), tone: TONES[0] },
                      { key: 'avg', label: '7-day average', values: avg, tone: { ...MUTED, stroke: 'stroke-slate-500 dark:stroke-slate-300' }, kind: 'line' },
                    ]}
                    summary={`Energy a day over ${whole.length} whole days, with its 7-day average.`}
                  />
                </>
              )
            }}
          />
        </EnergyCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <EnergyCard title="Calendar" subtitle="Each day’s kWh, a row a week from Saturday; today, still filling in, has a dashed ring.">
          <KindView
            result={r.last30}
            height={200}
            render={(all) => {
              const cal = calendarOf(all)
              return (
                <Heatmap
                  rows={cal.weeks.map((w) => ({ key: w[0], label: `Week of ${dayLabel(w[0])}` }))}
                  columns={WEEK_ORDER.map((w) => weekdayShort(w))}
                  values={cal.values}
                  unit="kWh"
                  cellHeight={34}
                  rowLabelWidth={104}
                  marks={(row, col) => (cal.values[row][col] == null ? null : String(Number(cal.weeks[row][col].slice(8, 10))))}
                  ringed={(row, col) => cal.weeks[row][col] === partial}
                  cellTitle={(row, col) => `${dayWithWeekday(cal.weeks[row][col])}${cal.weeks[row][col] === partial ? ' (so far)' : ''}`}
                  summary={`The last ${all.length} days as a calendar of ${cal.weeks.length} weeks, the stronger the colour the more energy.`}
                />
              )
            }}
          />
        </EnergyCard>

        <EnergyCard title="The average day of each weekday" subtitle="From the whole days of the last 30">
          <KindView
            result={r.last30}
            height={200}
            render={(all) => {
              const pattern = weekdayPattern(all, partial)
              const counted = pattern.reduce((n, p) => n + p.days, 0)
              const withDays = WEEK_ORDER.filter((w) => pattern[w].days > 0)
              const top = withDays.reduce((best, w) => (pattern[w].average > pattern[best].average ? w : best), withDays[0])
              const least = withDays.reduce((best, w) => (pattern[w].average < pattern[best].average ? w : best), withDays[0])
              return (
                <>
                  <ColumnChart
                    unit="kWh"
                    height={230}
                    columns={WEEK_ORDER.map((w) => ({ key: String(w), label: weekdayShort(w), title: weekdayName(w), parts: pattern[w].days ? [{ key: 'avg', label: 'Average', value: pattern[w].average, tone: TONES[0] }] : null, note: pattern[w].days ? `The average of ${pattern[w].days} ${pattern[w].days === 1 ? 'day' : 'days'}` : undefined }))}
                    labelled={WEEK_ORDER.map((_, i) => i)}
                    summary={`The average day of each weekday; the most on ${weekdayName(top)}, the least on ${weekdayName(least)}.`}
                  />
                  <Note>Averaged over {counted} whole days, about four of each weekday: read it as a pattern, not a rule.</Note>
                </>
              )
            }}
          />
        </EnergyCard>
      </div>

      <EnergyCard title="Today’s hours" subtitle={`kWh in each hour so far, factory time; the ${PEAK_HOURS} busiest marked. TedEn’s day starts at 00:00 UTC, ${startLocal} ${zoneName(timeZone)}.`}>
        <KindView
          result={r.sensorStatus}
          empty="No readings today yet."
          height={180}
          render={(readings) => {
            const hours = byHour(sumBySlot(readings), timeZone)
            const labels = hourLabels(hours, timeZone)
            const ranked = [...hours].sort((a, b) => b.value - a.value)
            const peak = new Set(ranked.slice(0, PEAK_HOURS).map((h) => h.start))
            const top = ranked[0]
            const topLabel = labels[hours.indexOf(top)]
            return (
              <>
                <Legend
                  className="mb-2"
                  items={[
                    { key: 'peak', label: `Peak hours (busiest ${PEAK_HOURS})`, tone: TONES[0] },
                    { key: 'off', label: 'Other hours', tone: TONES[0], kind: 'faded' },
                  ]}
                />
                <ColumnChart
                  unit="kWh"
                  height={220}
                  fadeUnemphasised
                  columns={hours.map((h, i) => ({ key: String(h.start), label: labels[i], title: labels[i], parts: [{ key: 'kwh', label: 'Energy', value: h.value, tone: TONES[0] }], emphasis: peak.has(h.start), note: peak.has(h.start) ? 'A peak hour today' : undefined }))}
                  labelled={[hours.indexOf(top)]}
                  summary={`Energy in each hour today; the busiest so far ${topLabel} with ${fmtNum(top.value)} kWh.`}
                />
                <Note>
                  Busiest hour so far: <b className="font-semibold text-slate-700 dark:text-slate-200">{topLabel}</b>, {fmtNum(top.value)} kWh. The day isn’t over, and the last hour may still be filling in. TedEn serves today’s 15-minute readings only, so there’s no hour-by-day grid over past days.
                </Note>
              </>
            )
          }}
        />
      </EnergyCard>
    </div>
  )
}


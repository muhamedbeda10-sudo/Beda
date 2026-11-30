// The Energy section's first answer: how this month is going against the last — the energy so far, the pace, where
// the month is heading — and what stands out, then what it costs, yesterday and today, the last 30 days, and where
// the energy goes: each line's share and the machines using the most.

import { useMemo } from 'react'
import { deltaPct } from '@qc/shared/kpi'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { useTedEnergy } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { TedResponse } from '@/lib/tedEnergy'
import {
  costPerKwh, costPerKwhByMonth, dailyPaceChange, dayKind, findMonth, isFriday, lastDayAgainstUsual, lastWholeMonths, median, metersOf, previousMonth, projectMonthEnd, shares, sumBySlot, totalOf, ymOf,
} from './derive'
import { DeltaChip, EnergyCard, Kpi, KindView, Note, TabFrame, dataOf, lineOrder, useMeters, type MetersRead } from './common'
import { ColumnChart, RankBars, SegmentBar, Sparkline, TONES, toneAt } from './charts'
import { MonthHero } from './MonthHero'
import { biggestInsight, fridayInsight, lastDayInsight, monthEndInsight, paceInsight } from './insights'
import { dayLabel, dayShort, dayWithWeekday, fmtNum, fmtRate, monthName, timeIn, zoneName } from './format'

export const OVERVIEW_KINDS = ['cards', 'costCard', 'monthlyConsumption', 'totalCost', 'last30', 'linesWeek', 'compareCost', 'comparePower'] as const
export type OverviewData = TedResponse<(typeof OVERVIEW_KINDS)[number]>

export function OverviewTab() {
  const query = useTedEnergy(OVERVIEW_KINDS)
  const { read: meters } = useMeters()
  const { factoryTimeZone } = useAuth()
  return (
    <TabFrame query={query} timeZone={factoryTimeZone} skeleton="overview">
      {(data) => <OverviewView data={data} meters={meters} timeZone={factoryTimeZone} />}
    </TabFrame>
  )
}

export function OverviewView({ data, meters, timeZone }: { data: OverviewData; meters?: MetersRead; timeZone: string }) {
  const r = data.results
  const m = useMemo(() => {
    // TedEn's "now": its month and its days are UTC ones, as of the moment it was read.
    const at = new Date(data.fetchedAt)
    const month = ymOf(at)
    const last = previousMonth(month)
    const today = data.fetchedAt.slice(0, 10)
    const kWh = findMonth(dataOf(r.cards), month)?.kWh ?? null
    const cost = findMonth(dataOf(r.costCard), month)?.cost ?? null
    const lastKwh = findMonth(dataOf(r.monthlyConsumption), last)?.value ?? null
    const lastCost = findMonth(dataOf(r.totalCost), last)?.value ?? null
    const rate = costPerKwh(cost, kWh)
    const lastRate = costPerKwh(lastCost, lastKwh)
    const days = dataOf(r.last30) ?? []
    const todayRow = days.find((d) => d.day === today) ?? null
    const yesterday = lastDayAgainstUsual(days, today)
    const lines = dataOf(r.linesWeek) ?? []
    const order = lineOrder(lines.map((l) => l.lineId))
    const byLine = new Map<number, { key: string; id: number; name: string; value: number }>()
    for (const l of lines) {
      const row = byLine.get(l.lineId) ?? { key: String(l.lineId), id: l.lineId, name: l.line, value: 0 }
      row.value += l.value
      byLine.set(l.lineId, row)
    }
    const lineShares = shares([...byLine.values()])
    return {
      at, month, last, today, kWh, cost, lastKwh, rate, lastRate, days, todayRow, yesterday, lineShares, order,
      pace: dailyPaceChange(kWh, lastKwh, at),
      costPace: dailyPaceChange(cost, lastCost, at),
      estimateKwh: projectMonthEnd(kWh, at),
      estimateCost: projectMonthEnd(cost, at),
      costSpark: lastWholeMonths(dataOf(r.compareCost) ?? [], month),
      rateSpark: lastWholeMonths(costPerKwhByMonth(dataOf(r.compareCost), dataOf(r.comparePower)), month),
      typical: median(days.filter((d) => d.day !== today && !isFriday(d.day)).map((d) => d.value)),
      fridays: fridayInsight(days, todayRow?.day),
    }
  }, [data, r])

  const top = useMemo(() => topMachines(meters), [meters])
  const todayCurve = useMemo(() => sumBySlot(dataOf(meters?.data?.results.sensorStatus)), [meters])
  const usualKind = m.yesterday.day ? dayKind(m.yesterday.day.day) : 'working day'

  return (
    <div className="space-y-4">
      <MonthHero
        at={m.at}
        title="Energy used this month"
        value={r.cards?.ok ? m.kWh : null}
        unit="kWh"
        failure={`This month’s consumption didn’t load from TedEn${r.cards && !r.cards.ok ? ` (${r.cards.error})` : ''}.`}
        pace={m.pace}
        lastMonth={m.last.month}
        estimate={m.estimateKwh}
        lastTotal={m.lastKwh}
        insights={[
          paceInsight(m.pace, m.month.month, m.last.month),
          monthEndInsight(m.estimateKwh, m.estimateCost, m.lastKwh, m.month.month, m.last.month),
          biggestInsight(top.rows, top.rows.length === top.listed ? 'the metered energy in the last 7 days' : 'energy from reporting meters in the last 7 days'),
          lastDayInsight(m.yesterday.day, m.yesterday.usual, usualKind),
          m.fridays,
        ]}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Cost this month"
          value={fmtNum(m.cost)}
          failed={!r.costCard?.ok}
          delta={<DeltaChip pct={m.costPace} />}
          against={m.costPace !== null ? `a day vs ${monthName(m.last.month).slice(0, 3)}` : undefined}
          spark={<Sparkline values={m.costSpark} tone={TONES[0]} label={`Cost by month, the last ${m.costSpark.length} whole months`} />}
          foot="As TedEn reports it; no currency is stated."
        />
        <Kpi
          label="Cost per kWh"
          value={fmtRate(m.rate)}
          failed={!r.costCard?.ok || !r.cards?.ok}
          delta={<DeltaChip pct={deltaPct(m.rate, m.lastRate)} />}
          against={m.lastRate !== null ? `vs ${monthName(m.last.month).slice(0, 3)} (${fmtRate(m.lastRate)})` : undefined}
          spark={<Sparkline values={m.rateSpark} tone={TONES[0]} label="Cost per kWh by month" />}
          foot="Worked out: cost ÷ kWh."
        />
        <Kpi
          label={m.yesterday.day ? `Yesterday · ${dayWithWeekday(m.yesterday.day.day)}` : 'Yesterday'}
          value={fmtNum(m.yesterday.day?.value)}
          unit="kWh"
          failed={!r.last30?.ok}
          delta={<DeltaChip pct={m.yesterday.change} />}
          against={m.yesterday.change !== null ? `vs a usual ${usualKind}` : undefined}
          spark={<Sparkline values={m.days.filter((d) => d.day < m.today).slice(-14).map((d) => d.value)} tone={TONES[0]} label="Energy a day, the last 14 whole days" />}
        />
        <Kpi
          label="Today so far"
          value={fmtNum(m.todayRow?.value)}
          unit="kWh"
          failed={!r.last30?.ok}
          against={todayCurve.length > 0 ? `since ${timeIn(`${m.today}T00:00:00Z`, timeZone)}, ${zoneName(timeZone)}` : 'Still filling in'}
          spark={todayCurve.length > 1 ? <Sparkline values={todayCurve.map((s) => s.value)} tone={TONES[0]} label="Energy every 15 minutes today" /> : undefined}
          foot={
            <Link to="/energy/live" className="inline-flex min-h-[28px] items-center gap-1 font-semibold text-brand-700 hover:underline dark:text-brand-300 touch:min-h-[44px]">
              Live load <ArrowRight aria-hidden className="h-3 w-3" />
            </Link>
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <EnergyCard className="lg:col-span-2" title="Energy a day, last 30 days" subtitle={`The whole factory, kWh. Days run from ${timeIn(`${m.today}T00:00:00Z`, timeZone)} ${zoneName(timeZone)} (00:00 UTC, TedEn’s day).`}>
          <KindView
            result={r.last30}
            height={220}
            render={(days) => {
              const peak = days.reduce((best, d, i) => (d.day !== m.today && d.value > days[best].value ? i : best), 0)
              return (
                <ColumnChart
                  unit="kWh"
                  height={240}
                  columns={days.map((d, i) => ({
                    key: d.day,
                    label: i === 0 ? dayLabel(d.day) : dayShort(d.day),
                    title: dayWithWeekday(d.day),
                    parts: [{ key: 'kwh', label: 'Energy', value: d.value, tone: TONES[0] }],
                    partial: d.day === m.today,
                    note: d.day === m.today ? 'Today, still filling in' : isFriday(d.day) ? 'Friday: the weekly day off' : m.typical ? `${fmtNum(Math.abs(d.value - m.typical))} kWh ${d.value >= m.typical ? 'above' : 'below'} a typical working day` : undefined,
                  }))}
                  labelled={[peak]}
                  reference={m.typical ? { value: m.typical, label: 'Typical working day' } : undefined}
                  summary={`Energy a day over the last ${days.length} days. Busiest: ${dayWithWeekday(days[peak].day)} at ${fmtNum(days[peak].value)} kWh. The last column is today, still filling in.`}
                />
              )
            }}
          />
          {m.days.length > 1 && <DayStats days={m.days.filter((d) => d.day !== m.today)} typical={m.typical} />}
          <Note>The faded column is today, still filling in.{m.fridays && ' The low columns are Fridays, the weekly day off.'}</Note>
        </EnergyCard>

        <EnergyCard title="Where the energy goes" subtitle="Last 7 days, including today so far">
          <KindView
            result={r.linesWeek}
            height={60}
            render={() => (
              <SegmentBar
                label="Each line's share of the last 7 days"
                parts={m.lineShares.map((l) => ({ key: l.key, label: l.name, value: l.value, share: l.share, tone: toneAt(m.order(l.id)), text: `${fmtNum(l.value)} kWh` }))}
              />
            )}
          />
          {top.state !== 'none' && <BiggestUsers top={top} />}
        </EnergyCard>
      </div>
    </div>
  )
}

interface TopMachine {
  id: number
  name: string
  line: string
  slot: number
  value: number
  share: number
}

/** The machines by their last seven days (today so far in), largest first, with their line and share: or why not yet. */
function topMachines(meters: MetersRead | undefined): { state: 'none' | 'loading' | 'failed' | 'ready'; rows: TopMachine[]; listed?: number } {
  if (!meters) return { state: 'none', rows: [] }
  if (meters.failed || meters.week?.ok === false) return { state: 'failed', rows: [] }
  if (!meters.data || !meters.week) return { state: 'loading', rows: [] }
  const list = metersOf(dataOf(meters.data.results.projectDetails))
  const order = lineOrder(list.map((x) => x.lineId))
  const week = meters.week.data
  const rows = shares(list.flatMap((x) => (week[x.sensorId]?.length ? [{ id: x.sensorId, name: x.name, line: x.line, slot: order(x.lineId), value: totalOf(week[x.sensorId]) }] : [])))
  return { state: 'ready', rows, listed: list.length }
}

/** The five machines that used the most in the last seven days: or their outlines while they come, or why not. */
function BiggestUsers({ top }: { top: ReturnType<typeof topMachines> }) {
  return (
    <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Biggest users</h3>
        <Link to="/energy/machines" className="inline-flex min-h-[32px] items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300 touch:min-h-[44px]">
          All machines <ArrowRight aria-hidden className="h-3 w-3" />
        </Link>
      </div>
      {top.state === 'loading' ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton h-8" />
          ))}
        </div>
      ) : top.state === 'failed' ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">The machines’ figures didn’t load from TedEn.</p>
      ) : top.rows.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">TedEn sent no machine figures for the last 7 days.</p>
      ) : (
        <>
          {top.rows.length !== top.listed && <Note>{top.rows.length} of {top.listed} meters reported. Shares are of reporting meters.</Note>}
          <RankBars
            label="The five machines that used the most energy in the last 7 days"
            rows={top.rows.slice(0, 5).map((t) => ({ key: String(t.id), name: t.name, sub: t.line, value: t.value, share: t.share, tone: toneAt(t.slot), text: `${fmtNum(t.value)} kWh` }))}
          />
        </>
      )}
    </div>
  )
}

/** Under the 30 days: the typical working day, the busiest and the quietest whole day. */
function DayStats({ days, typical }: { days: readonly { day: string; value: number }[]; typical: number | null }) {
  const busiest = days.reduce((a, b) => (b.value > a.value ? b : a))
  const quietest = days.reduce((a, b) => (b.value < a.value ? b : a))
  const item = (label: string, value: string, sub?: string) => (
    <div className="min-w-0">
      <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-white">{value}</dd>
      {sub && <dd className="text-xs text-slate-500 dark:text-slate-400">{sub}</dd>}
    </div>
  )
  return (
    <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
      {item('Typical day', typical === null ? '—' : `${fmtNum(typical)} kWh`, 'working days’ median')}
      {item('Busiest', `${fmtNum(busiest.value)} kWh`, dayWithWeekday(busiest.day))}
      {item('Quietest', `${fmtNum(quietest.value)} kWh`, dayWithWeekday(quietest.day))}
    </dl>
  )
}

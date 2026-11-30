// The production lines side by side — LinkMisr2 and FreeCool: each one's week, today and month's cost head to
// head, then today every 15 minutes, the last seven days, the cost by month, TedEn's own monthly sums, and one
// line's categories (Utility, Production…).

import { useState, type ReactNode } from 'react'
import { Card } from '@/components/ui'
import { Segmented } from '@/components/ui/PageShell'
import { useTedEnergy, useTedEnergyEach } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { DayValue, KindResult, LineMonthValue, MonthValue, SlotValue, TedProjectDetails, TedResponse, YearMonth } from '@/lib/tedEnergy'
import { findMonth, monthsSpanned, sameMonth, totalOf, ymOf } from './derive'
import { EnergyCard, Empty, KindProblem, KindView, Note, TabFrame, dataOf, errorText, lineOrder } from './common'
import { ColumnChart, Legend, Sparkline, TimeChart, toneAt, type ColumnDatum, type Tone } from './charts'
import { dayAxisLabel, dayWithWeekday, fmtNum, fmtShare, monthLabel, monthName, monthYear, timeIn } from './format'

export const LINES_KINDS = ['projectDetails', 'linesMonth', 'monthlyConsumption'] as const
export const LINE_KINDS = ['lineDaily', 'lineWeekly', 'lineCost'] as const
export const CATEGORY_KINDS = ['catDaily', 'catWeekly'] as const
export type LinesData = TedResponse<(typeof LINES_KINDS)[number]>
export type LineData = TedResponse<(typeof LINE_KINDS)[number]>
export type CategoryData = TedResponse<(typeof CATEGORY_KINDS)[number]>

/** A line's (or a category's) own read: its figures, why it failed, or neither while it is on its way. */
export interface Part<D> {
  id: number
  name: string
  data?: D
  error?: string
}

type Lines = TedProjectDetails['lines']
const linesOf = (details: readonly TedProjectDetails[] | undefined): Lines => [...(details?.[0]?.lines ?? [])].sort((a, b) => a.lineId - b.lineId)

export function LinesTab() {
  const { factoryTimeZone } = useAuth()
  const query = useTedEnergy(LINES_KINDS)
  const lines = linesOf(dataOf(query.data?.results.projectDetails))
  const [catLine, setCatLine] = useState<number | null>(null)
  const chosen = lines.find((l) => l.lineId === catLine) ?? lines[0]
  const perLine = useTedEnergyEach(LINE_KINDS, lines.map((l) => ({ lineId: l.lineId, type: 'Power' as const })))
  const perCategory = useTedEnergyEach(CATEGORY_KINDS, (chosen?.categories ?? []).map((c) => ({ categoryId: c.categoryId, lineId: chosen!.lineId, type: 'Power' as const })))
  return (
    <TabFrame query={query} timeZone={factoryTimeZone} skeleton="lines">
      {(data) => (
        <LinesView
          data={data}
          timeZone={factoryTimeZone}
          lines={lines.map((l, i) => ({ id: l.lineId, name: l.name, data: perLine[i]?.data, error: perLine[i]?.isError ? errorText(perLine[i].error) : undefined }))}
          catLine={chosen?.lineId ?? null}
          onCatLine={setCatLine}
          categories={(chosen?.categories ?? []).map((c, i) => ({ id: c.categoryId, name: c.name, data: perCategory[i]?.data, error: perCategory[i]?.isError ? errorText(perCategory[i].error) : undefined }))}
        />
      )}
    </TabFrame>
  )
}

/** Several series on one axis: their keys (moments, days) together, each once, in order, and each series' value at a key. */
function onOneAxis<T>(series: readonly { points: readonly T[] }[], keyOf: (p: T) => string, valueOf: (p: T) => number) {
  const maps = series.map((s) => new Map(s.points.map((p) => [keyOf(p), valueOf(p)])))
  const keys = [...new Set(maps.flatMap((m) => [...m.keys()]))].sort()
  return { keys, at: (i: number, key: string) => maps[i].get(key) }
}

/** Series of a figure a month stacked as columns from the first month to the last; a month none of them has is a gap. */
function stackedMonths(series: readonly { key: string; label: string; tone: Tone; rows: readonly MonthValue[] }[], now: YearMonth): ColumnDatum[] {
  const axis = onOneAxis(series.map((s) => ({ points: s.rows })), (m) => `${m.year}-${m.month}`, (m) => m.value)
  return monthsSpanned(series.flatMap((s) => s.rows)).map((m) => {
    const key = `${m.year}-${m.month}`
    const parts = series.flatMap((s, i) => {
      const value = axis.at(i, key)
      return value === undefined ? [] : [{ key: s.key, label: s.label, value, tone: s.tone }]
    })
    return { key, label: monthLabel(m.year, m.month, now.year), title: monthYear(m.year, m.month), parts: parts.length ? parts : null, partial: sameMonth(m, now) }
  })
}

type Pick<D, T> = (d: D) => KindResult<T> | undefined
type Ok<D, T> = { part: Part<D>; data: T; i: number }[]

/** The figures of one kind from each part: a skeleton while any is on its way, each failure said, the rest drawn. */
function PartsBody<D, T>({ parts, pick, render, empty, height = 220 }: { parts: Part<D>[]; pick: Pick<D, T>; render: (ok: Ok<D, T>) => ReactNode; empty?: string; height?: number }) {
  const results = parts.map((p, i) => ({ part: p, i, r: p.error ? ({ ok: false, error: p.error } as const) : p.data ? pick(p.data) : undefined }))
  if (results.some((x) => !x.r)) return <div className="skeleton" style={{ height }} aria-busy="true" />
  const failed = results.flatMap((x) => (x.r && !x.r.ok ? [{ name: x.part.name, error: x.r.error }] : []))
  const ok = results.flatMap((x) => (x.r?.ok ? [{ part: x.part, data: x.r.data, i: x.i }] : []))
  return (
    <div className="space-y-2">
      {failed.map((f) => (
        <KindProblem key={f.name} compact error={`${f.name}: ${f.error}`} />
      ))}
      {ok.some((x) => !Array.isArray(x.data) || x.data.length > 0) ? render(ok) : failed.length === 0 && <Empty height={height}>{empty}</Empty>}
    </div>
  )
}

export function LinesView({ data, lines, categories, catLine, onCatLine, timeZone }: { data: LinesData; lines: Part<LineData>[]; categories: Part<CategoryData>[]; catLine: number | null; onCatLine: (id: number) => void; timeZone: string }) {
  const r = data.results
  const now = ymOf(new Date(data.fetchedAt))
  const today = data.fetchedAt.slice(0, 10)
  const order = lineOrder(lines.map((l) => l.id))
  const toneOf = (id: number) => toneAt(order(id))
  const linesFailed = r.projectDetails && !r.projectDetails.ok

  const slotChart = (series: { key: string; name: string; points: readonly SlotValue[]; tone: Tone }[], what: string) => {
    const axis = onOneAxis(series, (p) => p.at, (p) => p.value)
    return (
      <>
        <Legend className="mb-2" items={series.map((s) => ({ key: s.key, label: s.name, tone: s.tone }))} />
        <TimeChart
          stacked
          unit="kWh"
          height={240}
          labels={axis.keys.map((k) => timeIn(k, timeZone))}
          series={series.map((s, i) => ({ key: s.key, label: s.name, tone: s.tone, values: axis.keys.map((k) => axis.at(i, k) ?? null) }))}
          summary={`${what} every 15 minutes today, stacked: ${series.map((s) => `${s.name} ${fmtNum(totalOf(s.points))} kWh`).join(', ')}.`}
        />
      </>
    )
  }
  const dayChart = (series: { key: string; name: string; points: readonly DayValue[]; tone: Tone }[], what: string) => {
    const axis = onOneAxis(series, (p) => p.day, (p) => p.value)
    return (
      <>
        <Legend className="mb-2" items={series.map((s) => ({ key: s.key, label: s.name, tone: s.tone }))} />
        <ColumnChart
          unit="kWh"
          height={240}
          labelled={axis.keys.map((_, i) => i)}
          columns={axis.keys.map((k) => ({ key: k, label: dayAxisLabel(k), title: dayWithWeekday(k), partial: k === today, parts: series.map((s, i) => ({ key: s.key, label: s.name, value: axis.at(i, k) ?? 0, tone: s.tone })) }))}
          summary={`${what} a day over the last ${axis.keys.length} days, stacked; the last is today, still filling in.`}
        />
      </>
    )
  }

  return (
    <div className="space-y-4">
      {linesFailed && <KindProblem error={r.projectDetails!.ok ? '' : r.projectDetails!.error} />}
      {!linesFailed && lines.length === 0 && <Empty>TedEn sent no production line.</Empty>}

      {lines.length > 0 && <HeadToHead lines={lines} toneOf={toneOf} today={today} now={now} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <EnergyCard title="Today, every 15 minutes" subtitle="kWh in each 15 minutes, the lines stacked: the top edge is both together. Factory time.">
          <PartsBody parts={lines} pick={(d) => d.results.lineDaily} empty="No readings today yet." render={(ok) => slotChart(ok.map((x) => ({ key: String(x.part.id), name: x.part.name, points: x.data, tone: toneOf(x.part.id) })), 'Each line')} />
        </EnergyCard>
        <EnergyCard title="The last 7 days" subtitle="kWh a day, the lines stacked. The faded column is today, still filling in.">
          <PartsBody parts={lines} pick={(d) => d.results.lineWeekly} render={(ok) => dayChart(ok.map((x) => ({ key: String(x.part.id), name: x.part.name, points: x.data, tone: toneOf(x.part.id) })), 'Each line')} />
        </EnergyCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <EnergyCard title="Cost by month, by line" subtitle="Each line’s cost a month, stacked. No currency is stated by TedEn.">
          <PartsBody
            parts={lines}
            pick={(d) => d.results.lineCost}
            render={(ok) => {
              const series = ok.map((x) => ({ key: String(x.part.id), label: x.part.name, tone: toneOf(x.part.id), rows: x.data }))
              const months = monthsSpanned(ok.flatMap((x) => x.data))
              const late = ok.flatMap((x) => {
                const first = monthsSpanned(x.data)[0]
                return first && months[0] && !sameMonth(first, months[0]) ? [{ name: x.part.name, first }] : []
              })
              return (
                <>
                  <Legend className="mb-2" items={series} />
                  <ColumnChart unit="" height={240} columns={stackedMonths(series, now)} summary={`Each line's cost by month from ${months.length ? monthYear(months[0].year, months[0].month) : ''}, stacked.`} />
                  <Note>
                    {late.map((x) => `${x.name} has figures from ${monthYear(x.first.year, x.first.month)} on; before that, the whole cost is on the other line. `).join('')}
                    A month with no column has no figures in TedEn.
                  </Note>
                </>
              )
            }}
          />
        </EnergyCard>

        <EnergyCard title="TedEn’s monthly totals by line" subtitle="Each line’s monthly sum as TedEn reports it. Use it to compare the lines with each other.">
          <KindView result={r.linesMonth} render={(rows) => <LinesMonth rows={rows} names={lines} toneOf={toneOf} now={now} project={findMonth(dataOf(r.monthlyConsumption), now)?.value ?? null} />} />
        </EnergyCard>
      </div>

      {lines.length > 0 && (
        <EnergyCard
          title="By category"
          subtitle="The line’s meters grouped as TedEn groups them (Utility, Production, Admin…)"
          action={lines.length > 1 ? <Segmented label="Line" value={String(catLine ?? lines[0].id)} onChange={(v) => onCatLine(Number(v))} options={lines.map((l) => ({ value: String(l.id), label: l.name }))} /> : undefined}
        >
          {categories.length === 0 ? (
            <Empty>This line has no categories in TedEn.</Empty>
          ) : (
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="min-w-0">
                <h3 className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">The last 7 days</h3>
                <PartsBody parts={categories} pick={(d) => d.results.catWeekly} render={(ok) => dayChart(ok.map((x) => ({ key: String(x.part.id), name: x.part.name, points: x.data, tone: toneAt(x.i) })), 'Each category')} />
              </div>
              <div className="min-w-0">
                <h3 className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">Today, every 15 minutes</h3>
                <PartsBody parts={categories} pick={(d) => d.results.catDaily} empty="No readings today yet." render={(ok) => slotChart(ok.map((x) => ({ key: String(x.part.id), name: x.part.name, points: x.data, tone: toneAt(x.i) })), 'Each category')} />
              </div>
            </div>
          )}
        </EnergyCard>
      )}
    </div>
  )
}

/** TedEn's own monthly sums by line, stacked, with the warning that they don't add up to the factory's kWh. */
function LinesMonth({ rows, names, toneOf, now, project }: { rows: readonly LineMonthValue[]; names: readonly { id: number; name: string }[]; toneOf: (id: number) => Tone; now: YearMonth; project: number | null }) {
  // The lines in their usual order, then any TedEn names only here.
  const known = names.filter((l) => rows.some((x) => x.line === l.name)).map((l) => l.name)
  const series = [...known, ...new Set(rows.map((x) => x.line).filter((n) => !known.includes(n)))].map((line) => ({
    key: line,
    label: line,
    tone: toneOf(names.find((l) => l.name === line)?.id ?? -1),
    rows: rows.filter((x) => x.line === line),
  }))
  const linesSum = rows.filter((x) => sameMonth(x, now)).reduce((n, x) => n + x.value, 0)
  return (
    <>
      <Legend className="mb-2" items={series} />
      <ColumnChart unit="" height={240} columns={stackedMonths(series, now)} summary="Each line's monthly sum as TedEn reports it, stacked. These sums don't match the project's consumption." />
      <Note tone="warn">
        These sums don’t add up to the factory’s consumption
        {project !== null && linesSum > 0 && (
          <>
            {' '}— for {monthYear(now.year, now.month)} the lines here add up to {fmtNum(linesSum)}, while the factory used {fmtNum(project)} kWh
          </>
        )}
        . Compare the lines with each other here; don’t read them as kWh.
      </Note>
    </>
  )
}

/** Each line on its card: its last seven days with its share of all lines, today so far and this month's cost. */
function HeadToHead({ lines, toneOf, today, now }: { lines: Part<LineData>[]; toneOf: (id: number) => Tone; today: string; now: { year: number; month: number } }) {
  const weekly = lines.map((line) => dataOf(line.data?.results.lineWeekly))
  const all = weekly.every((readings) => readings?.length) ? weekly.reduce((sum, readings) => sum + totalOf(readings), 0) : null
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {lines.map((p, i) => {
        const tone = toneOf(p.id)
        const week = weekly[i]
        const cost = p.data?.results.lineCost?.ok ? findMonth(p.data.results.lineCost.data, now)?.value ?? null : null
        const total = week?.length ? totalOf(week) : null
        return (
          <Card key={p.id} className="min-w-0 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900 dark:text-white">
                <i aria-hidden className={`inline-block h-3 w-3 rounded-sm ${tone.bg}`} />
                {p.name}
              </h2>
              {all && total !== null && <span className="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">{fmtShare((total / all) * 100)} of the lines</span>}
            </div>
            {p.error ? (
              <div className="mt-3">
                <KindProblem compact error={p.error} />
              </div>
            ) : !p.data ? (
              <div className="mt-3 space-y-2" aria-busy="true">
                <div className="skeleton h-8 w-40" />
                <div className="skeleton h-10" />
              </div>
            ) : (
              <>
                <p className="mt-2 text-xs font-semibold text-slate-500 dark:text-slate-400">Last 7 days</p>
                <KindView result={p.data.results.lineWeekly} height={76} render={(readings) => (
                  <>
                    <p className="flex items-baseline gap-1">
                      <span className="text-3xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white">{fmtNum(totalOf(readings))}</span>
                      <span className="text-sm text-slate-500 dark:text-slate-400">kWh</span>
                    </p>
                    <Sparkline values={readings.filter((d) => d.day !== today).map((d) => d.value)} tone={tone} height={36} className="mt-2" label={`${p.name}, kWh a day, the last whole days`} />
                  </>
                )} />
                <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-sm dark:border-slate-800">
                  <div>
                    <dt className="text-xs text-slate-500 dark:text-slate-400">Today so far</dt>
                    <dd className="font-semibold tabular-nums text-slate-900 dark:text-white"><KindView result={p.data.results.lineDaily} height={56} empty="No readings today yet." render={(readings) => `${fmtNum(totalOf(readings))} kWh`} /></dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500 dark:text-slate-400">{monthName(now.month)} cost</dt>
                    <dd className="font-semibold tabular-nums text-slate-900 dark:text-white">{fmtNum(cost)}</dd>
                  </div>
                </dl>
              </>
            )}
          </Card>
        )
      })}
    </div>
  )
}

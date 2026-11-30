// The two production lines side by side — LinkMisr2 and FreeCool: today every 15 minutes, the last seven days, their
// months as TedEn sums them, their cost by month, and one line's categories (Utility, Production…).

import { useState } from 'react'
import { Segmented } from '@/components/ui/PageShell'
import { LineChart, StackedColumnChart } from '@/components/dashboard/charts'
import { useTedEnergy, useTedEnergyEach } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { DayValue, KindResult, MonthValue, SlotValue, TedProjectDetails, TedResponse } from '@/lib/tedEnergy'
import { findMonth, monthsSpanned, sameMonth, ymOf } from './derive'
import { EnergyCard, Empty, KindProblem, KindView, Note, TabFrame, dataOf, errorOf, lineColors, seriesAt } from './common'
import { dayShort, fmtCompact, fmtNum, monthLabel, monthYear, timeIn } from './format'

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
    <TabFrame query={query} timeZone={factoryTimeZone}>
      {(data) => (
        <LinesView
          data={data}
          timeZone={factoryTimeZone}
          lines={lines.map((l, i) => ({ id: l.lineId, name: l.name, data: perLine[i]?.data, error: perLine[i]?.isError ? errorOf(perLine[i].error) : undefined }))}
          catLine={chosen?.lineId ?? null}
          onCatLine={setCatLine}
          categories={(chosen?.categories ?? []).map((c, i) => ({ id: c.categoryId, name: c.name, data: perCategory[i]?.data, error: perCategory[i]?.isError ? errorOf(perCategory[i].error) : undefined }))}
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

type Pick<D, T> = (d: D) => KindResult<T> | undefined
type Render<D, T> = (ok: { part: Part<D>; data: T; i: number }[]) => JSX.Element

/** The figures of one kind from each part: a skeleton while any is on its way, each failure said, the rest drawn. */
function PartsBody<D, T>({ parts, pick, render, empty }: { parts: Part<D>[]; pick: Pick<D, T>; render: Render<D, T>; empty?: string }) {
  const results = parts.map((p, i) => ({ part: p, i, r: p.error ? ({ ok: false, error: p.error } as const) : p.data ? pick(p.data) : undefined }))
  if (results.some((x) => !x.r)) return <div className="skeleton h-52" aria-busy="true" />
  const failed = results.flatMap((x) => (x.r && !x.r.ok ? [{ name: x.part.name, error: x.r.error }] : []))
  const ok = results.flatMap((x) => (x.r?.ok ? [{ part: x.part, data: x.r.data, i: x.i }] : []))
  return (
    <div className="space-y-2">
      {failed.map((f) => (
        <KindProblem key={f.name} compact error={`${f.name}: ${f.error}`} />
      ))}
      {ok.some((x) => !Array.isArray(x.data) || x.data.length > 0) ? render(ok) : failed.length === 0 && <Empty>{empty}</Empty>}
    </div>
  )
}

function PartsCard<D, T>({ title, hint, ...body }: { title: string; hint?: string; parts: Part<D>[]; pick: Pick<D, T>; render: Render<D, T> }) {
  return (
    <EnergyCard title={title} hint={hint}>
      <PartsBody {...body} />
    </EnergyCard>
  )
}

export function LinesView({ data, lines, categories, catLine, onCatLine, timeZone }: { data: LinesData; lines: Part<LineData>[]; categories: Part<CategoryData>[]; catLine: number | null; onCatLine: (id: number) => void; timeZone: string }) {
  const r = data.results
  const thisYear = new Date(data.fetchedAt).getUTCFullYear()
  const colors = lineColors(lines.map((l) => l.id))
  const linesFailed = r.projectDetails && !r.projectDetails.ok

  const slotChart = (series: { name: string; points: readonly SlotValue[]; stroke: string }[]) => {
    const axis = onOneAxis(series, (p) => p.at, (p) => p.value)
    return <LineChart fitted unit="" height={230} format={fmtCompact} labels={axis.keys.map((k) => timeIn(k, timeZone))} series={series.map((s, i) => ({ label: s.name, className: s.stroke, values: axis.keys.map((k) => axis.at(i, k) ?? null) }))} />
  }
  const dayChart = (series: { name: string; points: readonly DayValue[]; fill: string }[]) => {
    const axis = onOneAxis(series, (p) => p.day, (p) => p.value)
    return <StackedColumnChart height={220} format={fmtCompact} columns={axis.keys.map((k) => ({ label: dayShort(k), segments: series.map((s, i) => ({ label: s.name, value: axis.at(i, k) ?? 0, className: s.fill })) }))} legend={series.map((s) => ({ label: s.name, className: s.fill }))} />
  }
  /** Months from the first to the last, a month TedEn has no figure for left empty, as on the other tabs. */
  const monthChart = (series: { name: string; points: readonly MonthValue[]; fill: string }[]) => (
    <StackedColumnChart
      height={220}
      format={fmtCompact}
      columns={monthsSpanned(series.flatMap((s) => s.points)).map((m) => ({ label: monthLabel(m.year, m.month, thisYear), segments: series.map((s) => ({ label: s.name, value: findMonth(s.points, m)?.value ?? 0, className: s.fill })) }))}
      legend={series.map((s) => ({ label: s.name, className: s.fill }))}
    />
  )

  return (
    <div className="space-y-4">
      {linesFailed && <KindProblem error={r.projectDetails!.ok ? '' : r.projectDetails!.error} />}
      {!linesFailed && lines.length === 0 && <Empty>TedEn مابعتش أي خط إنتاج.</Empty>}
      <div className="grid gap-4 lg:grid-cols-2">
        <PartsCard
          title="النهارده كل 15 دقيقة"
          hint="استهلاك كل خط في كل ربع ساعة النهارده (lineDaily)، بتوقيت المصنع."
          parts={lines}
          pick={(d) => d.results.lineDaily}
          render={(ok) => slotChart(ok.map((x) => ({ name: x.part.name, points: x.data, stroke: colors(x.part.id).stroke })))}
        />
        <PartsCard
          title="آخر 7 أيام"
          hint="استهلاك كل خط في اليوم (lineWeekly)، الخطين فوق بعض. آخر يوم هو النهارده ولسه بيتملي."
          parts={lines}
          pick={(d) => d.results.lineWeekly}
          render={(ok) => dayChart(ok.map((x) => ({ name: x.part.name, points: x.data, fill: colors(x.part.id).fill })))}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <EnergyCard title="كل شهر حسب الخط (رقم TedEn)" hint="مجموع كل خط في الشهر كما يحسبه TedEn (linesMonth).">
          <KindView
            result={r.linesMonth}
            render={(rows) => {
              const now = ymOf(new Date(data.fetchedAt))
              const linesSum = rows.filter((x) => sameMonth(x, now)).reduce((n, x) => n + x.value, 0)
              const project = findMonth(dataOf(r.monthlyConsumption), now)?.value
              const names = [...new Set(rows.map((x) => x.line))]
              return (
                <>
                  {monthChart(names.map((n) => ({ name: n, points: rows.filter((x) => x.line === n), fill: colors(lines.find((l) => l.name === n)?.id ?? -1).fill })))}
                  <Note tone="warn">
                    الأرقام دي زي ما TedEn بيبعتها ومش بتطابق إجمالي المشروع
                    {project != null && linesSum > 0 && (
                      <>
                        {' '}— في {monthYear(now.year, now.month)} مجموع الخطوط هنا <span dir="ltr">{fmtNum(linesSum)}</span> بينما استهلاك المشروع <span dir="ltr">{fmtNum(project)} kWh</span>
                      </>
                    )}
                    . استخدمها للمقارنة بين الخطين بس، مش كاستهلاك بالكيلووات ساعة.
                  </Note>
                </>
              )
            }}
          />
        </EnergyCard>
        <PartsCard
          title="التكلفة كل شهر حسب الخط"
          hint="تكلفة كل خط في الشهر (lineCost). مجموع الخطين في الشهر الحالي بيساوي تكلفة المشروع في TedEn."
          parts={lines}
          pick={(d) => d.results.lineCost}
          render={(ok) => (
              <>
                {monthChart(ok.map((x) => ({ name: x.part.name, points: x.data, fill: colors(x.part.id).fill })))}
                <Note>الخط اللي اتضاف متأخر في TedEn مالوش أرقام في الشهور اللي قبله؛ الشهور دي تكلفتها كلها على الخط التاني. TedEn مش بيذكر العملة، وأغسطس مالوش أرقام.</Note>
              </>
          )}
        />
      </div>

      {lines.length > 0 && (
        <EnergyCard
          title="حسب الفئة"
          hint="فئات عدادات الخط (Utility وProduction وAdmin…): كل فئة في اليوم آخر 7 أيام (catWeekly)، وكل ربع ساعة النهارده (catDaily)."
          action={lines.length > 1 ? <Segmented label="الخط" value={String(catLine ?? lines[0].id)} onChange={(v) => onCatLine(Number(v))} options={lines.map((l) => ({ value: String(l.id), label: l.name }))} /> : undefined}
        >
          {categories.length === 0 ? (
            <Empty>الخط ده مالوش فئات في TedEn.</Empty>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <Labelled title="آخر 7 أيام">
                <PartsBody parts={categories} pick={(d) => d.results.catWeekly} render={(ok) => dayChart(ok.map((x) => ({ name: x.part.name, points: x.data, fill: seriesAt(x.i).fill })))} />
              </Labelled>
              <Labelled title="النهارده كل 15 دقيقة">
                <PartsBody parts={categories} pick={(d) => d.results.catDaily} render={(ok) => slotChart(ok.map((x) => ({ name: x.part.name, points: x.data, stroke: seriesAt(x.i).stroke })))} />
              </Labelled>
            </div>
          )}
        </EnergyCard>
      )}
    </div>
  )
}

function Labelled({ title, children }: { title: string; children: JSX.Element }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1 text-sm font-semibold text-slate-700 dark:text-slate-200">{title}</h3>
      {children}
    </div>
  )
}

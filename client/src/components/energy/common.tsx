// The pieces every Energy tab is made of: a card with its title and its Chart/Table switch, a kind's own error and
// empty state, the whole source unreachable, a small note on what TedEn's figures are, a KPI tile, the line that
// says when the figures were read, and the series' colours.

import { useEffect, useState, type ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { AlertTriangle, Info, Loader2, PlugZap, RefreshCw } from 'lucide-react'
import { Button, Card, type BadgeTone } from '@/components/ui'
import { InfoTip } from '@/components/ui/PageShell'
import { ChartTableSwitch, FigureScope, useFigureScope } from '@/components/dashboard/figureView'
import { ChartEmpty } from '@/components/dashboard/charts'
import type { KindResult } from '@/lib/tedEnergy'
import { cn } from '@/lib/utils'
import { agoIn, fmtShare, timeIn } from './format'

/**
 * The series' colours, in a fixed order: a line, a category or a measure keeps its colour wherever it is drawn.
 * Checked for colour-blind separation and contrast in both themes; light and dark have their own steps.
 */
export const SERIES = [
  { fill: 'fill-brand-500 dark:fill-brand-400', stroke: 'stroke-brand-500 dark:stroke-brand-400', bg: 'bg-brand-500 dark:bg-brand-400' },
  { fill: 'fill-teal-500 dark:fill-teal-600', stroke: 'stroke-teal-500 dark:stroke-teal-600', bg: 'bg-teal-500 dark:bg-teal-600' },
  { fill: 'fill-amber-500 dark:fill-amber-600', stroke: 'stroke-amber-500 dark:stroke-amber-600', bg: 'bg-amber-500 dark:bg-amber-600' },
  { fill: 'fill-violet-500', stroke: 'stroke-violet-500', bg: 'bg-violet-500' },
] as const
export const seriesAt = (i: number) => SERIES[i % SERIES.length]
/** Readings of a meter on no line TedEn names. */
export const NO_LINE_COLOR = { fill: 'fill-slate-400', stroke: 'stroke-slate-400', bg: 'bg-slate-400' } as const
/** A day still running (today) drawn lighter than the whole ones. */
export const PARTIAL_FILL = 'fill-brand-200 dark:fill-brand-800'

/** A card of a tab: its title, an (i) for what it shows, its controls, and one Chart/Table switch for its charts. */
export function EnergyCard({ title, hint, action, children, className }: { title: string; hint?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  const figures = useFigureScope()
  return (
    <Card className={cn('flex min-w-0 flex-col p-4 sm:p-5', className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="min-w-0 break-words text-base font-bold leading-tight">{title}</h2>
          {hint && <InfoTip text={hint} label={`عن ${title}`} />}
        </div>
        {(action || figures.hasCharts) && (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {action}
            {figures.hasCharts && <ChartTableSwitch value={figures.view} onChange={figures.setView} />}
          </div>
        )}
      </div>
      <FigureScope scope={figures.scope}>{children}</FigureScope>
    </Card>
  )
}

/**
 * On the Energy pages' roots: a chart's drawing reads left to right — time runs that way on its axis, as on any
 * chart, and its figures are anchored for it — while its legend, read-out and table keep the page's right to left.
 */
export const CHARTS_LTR = '[&_svg]:[direction:ltr]'

/** Why a query failed, in a line. */
export const errorOf = (e: unknown): string => (e instanceof Error ? e.message : 'unreachable')

/** The legend of a chart of days whose last is today. */
export const TODAY_NAMES = { whole: 'kWh في اليوم', running: 'النهارده (لسه شغال)' }
/** The legend of a chart of months whose last is this one. */
export const MONTH_RUNNING = 'الشهر الحالي لحد دلوقتي'

/**
 * Columns of a figure a period (a day, a month), the newest — still running — drawn lighter and named so in the
 * legend, for a StackedColumnChart.
 */
export function periodColumns<T>(items: readonly T[], at: { label: (t: T) => string; value: (t: T) => number; running: (t: T) => boolean }, names: { whole: string; running: string }) {
  return {
    columns: items.map((t) => {
      const running = at.running(t)
      return { label: at.label(t), segments: [{ label: running ? names.running : names.whole, value: at.value(t), className: running ? PARTIAL_FILL : SERIES[0].fill }] }
    }),
    legend: [
      { label: names.whole, className: SERIES[0].fill },
      ...(items.some(at.running) ? [{ label: names.running, className: PARTIAL_FILL }] : []),
    ],
  }
}

/** One part TedEn did not answer (or answered in a shape not known): said where its figures would be, the rest of the tab standing. */
export function KindProblem({ error, compact }: { error: string; compact?: boolean }) {
  return (
    <div role="alert" className={cn('flex items-start gap-2 rounded-xl border border-dashed border-rose-300 bg-rose-50/60 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200', compact ? 'p-2' : 'p-4')}>
      <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        تعذّرت قراءة هذا الجزء من TedEn. <span className="text-xs opacity-80" dir="ltr">({error})</span>
      </span>
    </div>
  )
}

/** Nothing to show: said, never drawn as zeros. */
export function Empty({ children, height = 140 }: { children?: ReactNode; height?: number }) {
  return <ChartEmpty height={height}>{children ?? 'مفيش بيانات من TedEn للفترة دي.'}</ChartEmpty>
}

/**
 * A kind's figures, or its error, or that it has none: `render` gets the data only when there is some to show.
 * `has` says what "some" is (by default, a list that is not empty).
 */
export function KindView<T>({ result, render, has = (d) => !Array.isArray(d) || d.length > 0, empty, height }: { result: KindResult<T> | undefined; render: (data: T) => ReactNode; has?: (data: T) => boolean; empty?: ReactNode; height?: number }) {
  if (!result) return <Empty height={height}>{empty}</Empty>
  if (!result.ok) return <KindProblem error={result.error} />
  return has(result.data) ? <>{render(result.data)}</> : <Empty height={height}>{empty}</Empty>
}

/** The data of a kind that answered; undefined otherwise. */
export const dataOf = <T,>(r: KindResult<T> | undefined): T | undefined => (r?.ok ? r.data : undefined)

/** A small note under a chart on what TedEn's figures are: never a silent fix. */
export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return (
    <p className={cn('mt-2 flex items-start gap-1.5 text-xs leading-relaxed', tone === 'warn' ? 'text-amber-800 dark:text-amber-300' : 'text-muted')}>
      {tone === 'warn' ? <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <Info aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
      <span>{children}</span>
    </p>
  )
}

const KPI_ICON: Record<BadgeTone, string> = {
  neutral: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  green: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
  blue: 'bg-brand-100 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300',
  amber: 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
  red: 'bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400',
  violet: 'bg-violet-100 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
}

/**
 * A KPI: its figure with its unit, or a dash and why when its part did not come. Two across on a phone: the icon
 * gives its room to the figure there, and the line under it stays — it says what the figure is.
 */
export function Kpi({ label, value, unit, sub, icon, tone = 'blue', failed }: { label: string; value: string; unit?: string; sub?: ReactNode; icon?: ReactNode; tone?: BadgeTone; failed?: boolean }) {
  return (
    <Card className="p-3 sm:p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-muted">{label}</p>
          <p dir="ltr" className="mt-1 flex flex-wrap items-baseline justify-end gap-x-1 text-xl font-bold tabular-nums sm:text-2xl">
            {value}
            {unit && value !== '—' && <span className="text-xs font-semibold text-muted sm:text-sm">{unit}</span>}
          </p>
          <p className="mt-0.5 text-xs leading-snug text-muted">{failed ? <span className="text-rose-700 dark:text-rose-300">تعذّرت القراءة من TedEn</span> : sub}</p>
        </div>
        {icon && <div className={cn('hidden h-10 w-10 shrink-0 place-items-center rounded-xl sm:grid', KPI_ICON[tone])}>{icon}</div>}
      </div>
    </Card>
  )
}

/** The tab's state while it has no figures yet: cards' outlines where they will be. */
export function TabLoading() {
  return (
    <div aria-busy="true" aria-label="جاري التحميل" className="space-y-4">
      <p className="flex items-center gap-2 text-sm text-muted">
        <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> جاري قراءة البيانات من TedEn…
      </p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton h-24" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="skeleton h-64" />
        <div className="skeleton h-64" />
      </div>
    </div>
  )
}

/** The data source not answering at all: said plainly, with a retry. */
export function Unreachable({ error, onRetry, retrying }: { error?: unknown; onRetry: () => void; retrying?: boolean }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-slate-300 px-4 py-14 text-center dark:border-slate-700">
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-300">
        <PlugZap aria-hidden className="h-6 w-6" />
      </span>
      <div>
        <p className="font-semibold text-slate-800 dark:text-slate-100">مصدر بيانات الطاقة مش متاح دلوقتي</p>
        <p className="mt-1 max-w-md text-sm text-muted">مش قادرين نوصل لـ TedEn من خلال الوسيط. جرّب تاني بعد شوية؛ لو المشكلة فضلت، بلّغ المسؤول عن النظام.</p>
        {error instanceof Error && (
          <p className="mt-1 text-xs text-muted" dir="ltr">
            {error.message}
          </p>
        )}
      </div>
      <Button onClick={onRetry} disabled={retrying}>
        <RefreshCw aria-hidden className={cn('h-4 w-4', retrying && 'animate-spin')} /> إعادة المحاولة
      </Button>
    </div>
  )
}

/** When TedEn was read, and a button to read it again. */
export function SourceLine({ fetchedAt, timeZone, fetching, onRefresh, children }: { fetchedAt: string; timeZone: string; fetching: boolean; onRefresh: () => void; children?: ReactNode }) {
  const now = useNow()
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
      <span>
        المصدر: TedEn · آخر قراءة الساعة <span dir="ltr" className="font-semibold tabular-nums text-slate-700 dark:text-slate-200">{timeIn(fetchedAt, timeZone)}</span> ({agoIn(fetchedAt, now)})
      </span>
      {children}
      <button type="button" onClick={onRefresh} disabled={fetching} className="ms-auto inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2 font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-60 dark:text-brand-300 dark:hover:bg-brand-500/10 touch:min-h-[40px]">
        <RefreshCw aria-hidden className={cn('h-3.5 w-3.5', fetching && 'animate-spin')} /> تحديث
      </button>
    </div>
  )
}

/** A KPI's tone for a change in consumption or cost: more is a warning, less is good, none neutral. */
export const changeTone = (pct: number | null): BadgeTone => (pct === null || Math.abs(pct) < 0.5 ? 'neutral' : pct > 0 ? 'amber' : 'green')

/** The moment now, again every `everyMs`: the "read 5 minutes ago" line keeps up. */
export function useNow(everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), everyMs)
    return () => window.clearInterval(t)
  }, [everyMs])
  return now
}

/**
 * A tab's frame around its query: its figures once read (with when, and a refresh), the source unreachable with a
 * retry, or the cards' outlines while the first read is on its way. A later read failing keeps the figures shown, and
 * says so.
 */
export function TabFrame<D extends { fetchedAt: string }>({ query, timeZone, children, header }: { query: UseQueryResult<D>; timeZone: string; children: (data: D) => ReactNode; header?: ReactNode }) {
  const refresh = () => void query.refetch()
  if (query.data) {
    return (
      <div className="space-y-4">
        <SourceLine fetchedAt={query.data.fetchedAt} timeZone={timeZone} fetching={query.isFetching} onRefresh={refresh}>
          {header}
        </SourceLine>
        {query.isError && <Note tone="warn">آخر محاولة تحديث فشلت؛ الأرقام دي من آخر قراءة ناجحة.</Note>}
        {children(query.data)}
      </div>
    )
  }
  if (query.isError) return <Unreachable error={query.error} onRetry={refresh} retrying={query.isFetching} />
  return <TabLoading />
}

/** Each line's colour by its id, in id order: LinkMisr2 (1) the first, FreeCool (6) the second, on every tab; an id not among them, grey. */
export function lineColors(ids: readonly number[]) {
  const order = [...new Set(ids)].sort((a, b) => a - b)
  return (id: number) => (order.includes(id) ? seriesAt(order.indexOf(id)) : NO_LINE_COLOR)
}

export interface ShareRow {
  key: string
  name: string
  value: number
  share: number
  /** A bg-* class: the row's entity's colour. */
  color: string
  /** The figure written beside the name. */
  text: string
  sub?: string
}

/** Shares as bars: each row's name, its figure and its share of the whole, the bar as long as the share. */
export function ShareBars({ rows }: { rows: ShareRow[] }) {
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <i aria-hidden className={cn('inline-block h-2.5 w-2.5 shrink-0 rounded-full', r.color)} />
              <span dir="auto" className="truncate font-medium text-slate-700 dark:text-slate-200">{r.name}</span>
              {r.sub && <span className="truncate text-xs text-muted">{r.sub}</span>}
            </span>
            <span className="shrink-0 tabular-nums text-xs text-muted" dir="ltr">
              {r.text} · <span className="font-semibold text-slate-700 dark:text-slate-200">{fmtShare(r.share)}</span>
            </span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div className={cn('h-full rounded-full', r.color)} style={{ width: `${Math.min(100, r.share)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

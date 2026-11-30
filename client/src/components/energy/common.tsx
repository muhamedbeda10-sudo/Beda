// The pieces every Energy tab is made of: a card with its title and its Chart/Table switch, the month's headline
// card, a KPI with its change and its sparkline, the change chip, the sentences that stand out, a part TedEn did not
// send, nothing to show, the source not answering, the skeletons shaped like each tab, the frame that turns a tab's
// query into one of those, and the meters' read the Overview and Machines tabs share.

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Info, Minus, PlugZap, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react'
import { Card } from '@/components/ui'
import { ChartTableSwitch, FigureScope, useFigureScope } from '@/components/dashboard/figureView'
import { MAX_SENSOR_IDS, type DayValue, type KindResult, type TedResponse } from '@/lib/tedEnergy'
import { useTedEnergy, useTedEnergyEach } from '@/services/energy'
import { cn } from '@/lib/utils'
import { metersOf } from './derive'
import type { Insight } from './insights'
import { DASH, dateTimeIn, fmtShare } from './format'

/** A read's failure in words: its message, or that the source did not answer. */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : 'the data source could not be reached')

/** The moment now, again every `everyMs`: "read 5 minutes ago" keeps up. */
export function useNow(everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), everyMs)
    return () => window.clearInterval(t)
  }, [everyMs])
  return now
}

// ---- Cards ---------------------------------------------------------------------------------------------

/** A card of a tab: its title, a line on what it shows, its controls, and one Chart/Table switch for its charts. */
export function EnergyCard({ title, subtitle, action, children, className }: { title: string; subtitle?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  const figures = useFigureScope()
  return (
    <Card className={cn('flex min-w-0 flex-col p-4 sm:p-5', className)}>
      <section aria-label={title} className="flex min-w-0 flex-1 flex-col">
        <header className="mb-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <h2 className="min-w-0 flex-1 text-[15px] font-semibold leading-tight text-slate-900 dark:text-white">{title}</h2>
            {(action || figures.hasCharts) && (
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                {action}
                {figures.hasCharts && <ChartTableSwitch value={figures.view} onChange={figures.setView} />}
              </div>
            )}
          </div>
          {subtitle && <p className="mt-1 max-w-3xl text-xs leading-snug text-slate-500 dark:text-slate-400">{subtitle}</p>}
        </header>
        <FigureScope scope={figures.scope}>{children}</FigureScope>
      </section>
    </Card>
  )
}

/**
 * A change in percent as a chip: an arrow, the signed figure, and the colour of what it means — more energy or cost
 * is the one to watch (amber), less is good (green) — never colour alone.
 */
export function DeltaChip({ pct }: { pct: number | null }) {
  if (pct === null || !Number.isFinite(pct)) return null
  const flat = Math.abs(pct) < 1
  const up = pct > 0
  const worse = flat ? null : up
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight
  const tone =
    worse === null
      ? 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700'
      : worse
        ? 'bg-warning-50 text-warning-800 ring-warning-200 dark:bg-warning-500/10 dark:text-warning-300 dark:ring-warning-500/25'
        : 'bg-success-50 text-success-700 ring-success-200 dark:bg-success-500/10 dark:text-success-400 dark:ring-success-500/25'
  const words = flat ? 'about the same' : `${up ? 'up' : 'down'} ${fmtShare(Math.abs(pct))}${worse ? ', more than before' : ', less than before'}`
  return (
    <span className={cn('inline-flex h-6 shrink-0 items-center gap-0.5 rounded-md px-1.5 text-xs font-semibold tabular-nums ring-1 ring-inset', tone)}>
      <Icon aria-hidden className="h-3.5 w-3.5" />
      <span aria-hidden>{flat ? '≈ 0%' : `${fmtShare(Math.abs(pct))}`}</span>
      <span className="sr-only">{words}</span>
    </span>
  )
}

/**
 * A KPI: its label, its figure with its unit (a dash, and why, when its part did not come), its change as a chip
 * with what it is against, and its trend as a sparkline. Two across on a phone, four on a wide screen.
 */
export function Kpi({
  label,
  value,
  unit,
  delta,
  against,
  spark,
  foot,
  failed,
  estimate,
}: {
  label: string
  value: string
  unit?: string
  delta?: ReactNode
  /** What the change is against ("vs October, a day for a day"). */
  against?: ReactNode
  spark?: ReactNode
  foot?: ReactNode
  failed?: boolean
  /** The figure is an estimate: its card is outlined dashed, and it says so. */
  estimate?: boolean
}) {
  const missing = failed || value === DASH
  return (
    <Card className={cn('flex min-w-0 flex-col p-3.5 sm:p-4', estimate && 'border border-dashed border-slate-300 shadow-none ring-0 dark:border-slate-600')}>
      <p className="truncate text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1.5 flex min-w-0 flex-wrap items-baseline gap-x-1">
        <span className={cn('text-2xl font-semibold tracking-tight tabular-nums sm:text-[28px] sm:leading-9', missing ? 'text-slate-400 dark:text-slate-500' : 'text-slate-900 dark:text-white')}>
          {estimate && !missing && <span className="me-0.5 font-normal text-slate-400">≈</span>}
          {failed ? DASH : value}
        </span>
        {unit && !missing && <span className="text-sm font-medium text-slate-500 dark:text-slate-400">{unit}</span>}
      </p>
      <div className="mt-1 flex min-h-[24px] flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        {failed ? (
          <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
            <AlertTriangle aria-hidden className="h-3.5 w-3.5" /> Couldn’t read this from TedEn
          </span>
        ) : (
          <>
            {delta}
            {against && <span className="min-w-0">{against}</span>}
          </>
        )}
      </div>
      {spark && !failed && <div className="mt-auto pt-2">{spark}</div>}
      {foot && <p className="mt-1.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">{foot}</p>}
    </Card>
  )
}

// ---- States --------------------------------------------------------------------------------------------

export const FAILED_PART = 'This part didn’t load from TedEn.'

/** One part TedEn did not send (or sent in a shape not known): said where its figures would be; the rest stands. */
export function KindProblem({ error, compact, onRetry }: { error: string; compact?: boolean; onRetry?: () => void }) {
  return (
    <div role="alert" className={cn('flex items-start gap-2.5 rounded-xl border border-dashed border-rose-300 bg-rose-50/60 text-sm text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100', compact ? 'p-2.5' : 'p-4')}>
      <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{FAILED_PART}</p>
        <p className="mt-0.5 break-words text-xs text-rose-800/80 dark:text-rose-200/80">Reason: {error}</p>
      </div>
      {onRetry && (
        <button type="button" onClick={onRetry} className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:text-rose-100 dark:hover:bg-rose-500/20 touch:min-h-[44px]">
          <RefreshCw aria-hidden className="h-3.5 w-3.5" /> Try again
        </button>
      )}
    </div>
  )
}

/** Nothing to show: said, never drawn as zeros. */
export function Empty({ children = 'No readings from TedEn for this period yet.', height = 140 }: { children?: ReactNode; height?: number }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 px-4 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400" style={{ minHeight: height }}>
      <p className="max-w-sm">{children}</p>
    </div>
  )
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

/** A short line under a chart, when the figures need one: muted, or amber for something to know before reading them. */
export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return tone === 'warn' ? (
    <p className="mt-3 flex items-start gap-2 rounded-lg bg-warning-50 px-3 py-2 text-xs leading-relaxed text-warning-900 ring-1 ring-inset ring-warning-200 dark:bg-warning-500/10 dark:text-warning-200 dark:ring-warning-500/25">
      <AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  ) : (
    <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{children}</p>
  )
}

/** The data source not answering at all: said plainly, with what to do and a retry. */
export function Unreachable({ error, onRetry, retrying }: { error?: unknown; onRetry: () => void; retrying?: boolean }) {
  return (
    <Card role="alert" className="flex flex-col items-center gap-4 px-6 py-14 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-rose-50 text-rose-600 ring-1 ring-inset ring-rose-100 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-500/20">
        <PlugZap aria-hidden className="h-7 w-7" />
      </span>
      <div className="max-w-md">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">The energy data can’t be reached right now</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          The page reads the factory’s meters from TedEn through a data link, and the link didn’t answer. Nothing is lost: TedEn keeps recording. Try again in a minute; if it keeps failing, tell the system administrator.
        </p>
        {error instanceof Error && <p className="mt-2 font-mono text-xs text-slate-500 dark:text-slate-400">{error.message}</p>}
      </div>
      <button type="button" onClick={onRetry} disabled={retrying} className="btn-primary min-h-[44px]">
        <RefreshCw aria-hidden className={cn('h-4 w-4', retrying && 'animate-spin')} /> {retrying ? 'Trying…' : 'Try again'}
      </button>
    </Card>
  )
}

// ---- Skeletons -----------------------------------------------------------------------------------------

const Bone = ({ className }: { className?: string }) => <div className={cn('skeleton', className)} />

function CardBones({ chart = 'h-56', className }: { chart?: string; className?: string }) {
  return (
    <Card className={cn('space-y-3 p-4 sm:p-5', className)}>
      <Bone className="h-4 w-40" />
      <Bone className="h-3 w-64 max-w-full" />
      <Bone className={cn('w-full', chart)} />
    </Card>
  )
}

function KpiBones({ n = 4 }: { n?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Array.from({ length: n }, (_, i) => (
        <Card key={i} className="space-y-2.5 p-4">
          <Bone className="h-3 w-24" />
          <Bone className="h-7 w-32" />
          <Bone className="h-5 w-20" />
          <Bone className="h-8 w-full" />
        </Card>
      ))}
    </div>
  )
}

export type SkeletonShape = 'overview' | 'machines' | 'lines' | 'cost' | 'trends' | 'live'

/** A tab's state before its first figures: its own cards' outlines, where they will be. */
export function TabSkeleton({ shape }: { shape: SkeletonShape }) {
  const body = {
    overview: (
      <>
        <CardBones chart="h-24" />
        <KpiBones />
        <div className="grid gap-4 lg:grid-cols-3">
          <CardBones className="lg:col-span-2" />
          <CardBones />
        </div>
      </>
    ),
    machines: (
      <>
        <Card className="space-y-3 p-4 sm:p-5">
          <Bone className="h-5 w-72 max-w-full" />
          <div className="flex flex-wrap gap-2">
            <Bone className="h-10 w-full sm:w-64" />
            <Bone className="h-10 w-40" />
            <Bone className="h-10 w-40" />
          </div>
          {Array.from({ length: 7 }, (_, i) => (
            <Bone key={i} className="h-12 w-full" />
          ))}
        </Card>
      </>
    ),
    lines: (
      <>
        <div className="grid gap-4 sm:grid-cols-2">
          <CardBones chart="h-20" />
          <CardBones chart="h-20" />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <CardBones />
          <CardBones />
        </div>
      </>
    ),
    cost: (
      <>
        <CardBones chart="h-20" />
        <KpiBones />
        <CardBones />
      </>
    ),
    trends: (
      <>
        <div className="grid gap-4 lg:grid-cols-2">
          <CardBones />
          <CardBones />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <CardBones chart="h-44" />
          <CardBones chart="h-44" />
        </div>
      </>
    ),
    live: (
      <>
        <div className="grid gap-4 lg:grid-cols-3">
          <CardBones chart="h-44" />
          <CardBones className="lg:col-span-2" />
        </div>
        <CardBones chart="h-32" />
      </>
    ),
  }[shape]
  return (
    <div aria-busy="true" aria-label="Loading the energy figures" className="space-y-4">
      <p className="sr-only">Reading the figures from TedEn…</p>
      {body}
    </div>
  )
}

// ---- A tab's frame -------------------------------------------------------------------------------------

/**
 * A tab's frame around its query: its figures once read, the source unreachable with a retry, or the tab's
 * skeleton while the first read is on its way. A later read failing keeps the figures shown and says so.
 */
export function TabFrame<D extends { fetchedAt: string }>({ query, timeZone, children, skeleton = 'overview' }: { query: UseQueryResult<D>; timeZone: string; children: (data: D) => ReactNode; skeleton?: SkeletonShape }) {
  const refresh = () => void query.refetch()
  if (query.data) {
    return (
      <div className="space-y-4">
        {query.isError && (
          <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-warning-50 px-3.5 py-2.5 text-sm text-warning-900 ring-1 ring-inset ring-warning-200 dark:bg-warning-500/10 dark:text-warning-100 dark:ring-warning-500/25">
            <AlertTriangle aria-hidden className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">
              Couldn’t refresh just now. These are the figures read at <b className="font-semibold tabular-nums">{dateTimeIn(query.data.fetchedAt, timeZone)}</b>.
            </span>
            <button type="button" onClick={refresh} disabled={query.isFetching} className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2 font-semibold hover:bg-warning-100 dark:hover:bg-warning-500/20 touch:min-h-[44px]">
              <RefreshCw aria-hidden className={cn('h-4 w-4', query.isFetching && 'animate-spin')} /> Try again
            </button>
          </div>
        )}
        {children(query.data)}
      </div>
    )
  }
  if (query.isError) return <Unreachable error={query.error} onRetry={refresh} retrying={query.isFetching} />
  return <TabSkeleton shape={skeleton} />
}

/** Each line's place in the palette by its id, in id order: LinkMisr2 (1) the first, FreeCool (6) the second, on every tab. */
export function lineOrder(ids: readonly number[]) {
  const order = [...new Set(ids)].sort((a, b) => a - b)
  return (id: number) => Math.max(0, order.indexOf(id))
}

// ---- What stands out -----------------------------------------------------------------------------------

const INSIGHT_ICON: Record<Insight['tone'], { icon: typeof Info; className: string }> = {
  worse: { icon: TrendingUp, className: 'bg-warning-100 text-warning-700 dark:bg-warning-500/15 dark:text-warning-300' },
  better: { icon: TrendingDown, className: 'bg-success-100 text-success-700 dark:bg-success-500/15 dark:text-success-400' },
  neutral: { icon: Info, className: 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' },
}

/** What stands out: a few sentences, each with an icon that says whether it is news to act on. */
export function Insights({ items, title = 'What stands out' }: { items: (Insight | null)[]; title?: string }) {
  const shown = items.filter((i): i is Insight => i !== null)
  return (
    <div>
      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
      {shown.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Nothing unusual in the figures TedEn sent.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {shown.map((it) => {
            const { icon: Icon, className } = INSIGHT_ICON[it.tone]
            return (
              <li key={it.key} className="flex items-start gap-2.5 text-sm leading-snug text-slate-700 dark:text-slate-200">
                <span className={cn('mt-px grid h-6 w-6 shrink-0 place-items-center rounded-full', className)}>
                  <Icon aria-hidden className="h-3.5 w-3.5" />
                  <span className="sr-only">{it.tone === 'worse' ? 'Up:' : it.tone === 'better' ? 'Down:' : 'Note:'}</span>
                </span>
                <span>{it.text}</span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** A status dot: pulsing while the figures are fresh, still and amber when they are not, grey before any. */
export function PulseDot({ tone }: { tone: 'fresh' | 'stale' | 'none' }) {
  return (
    <span aria-hidden className="relative inline-flex h-2.5 w-2.5 shrink-0">
      {tone === 'fresh' && <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 motion-safe:animate-ping" />}
      <span className={cn('relative inline-flex h-2.5 w-2.5 rounded-full', tone === 'fresh' ? 'bg-emerald-500' : tone === 'stale' ? 'bg-amber-500' : 'bg-slate-400')} />
    </span>
  )
}

// ---- The meters' read ----------------------------------------------------------------------------------

export const MACHINES_KINDS = ['projectDetails', 'sensorStatus'] as const
export type MachinesData = TedResponse<(typeof MACHINES_KINDS)[number]>
export type Week = KindResult<Record<number, DayValue[] | null>>

/** The meters' read, shared by the Overview and Machines tabs (queries cached by their meter batches). */
export interface MetersRead {
  data?: MachinesData
  /** The meters' read failed before any figure came. */
  failed: boolean
  /** Each meter's last seven days, or why they did not come; undefined while on their way. */
  week?: Week
}

export function weeklyMeterBatches(ids: readonly number[]) {
  return Array.from({ length: Math.ceil(ids.length / MAX_SENSOR_IDS) }, (_, batch) => ({
    sensorIds: ids.slice(batch * MAX_SENSOR_IDS, (batch + 1) * MAX_SENSOR_IDS),
  }))
}

export function mergeMeterWeeks(results: readonly (Week | undefined)[]): Week | undefined {
  if (results.length === 0) return { ok: false, error: 'TedEn listed no meters to ask for' }
  if (results.some((result) => !result)) return undefined
  const successful = results.flatMap((result) => result?.ok ? [result.data] : [])
  return successful.length
    ? { ok: true, data: Object.assign({}, ...successful) }
    : results[0]
}

/** The meters TedEn lists with today’s readings, then each one’s last seven days. */
export function useMeters() {
  const query = useTedEnergy(MACHINES_KINDS)
  const batches = useMemo(() => weeklyMeterBatches(metersOf(dataOf(query.data?.results.projectDetails)).map((meter) => meter.sensorId)), [query.data])
  const weekly = useTedEnergyEach(['allSensorsWeekly'] as const, batches)
  const week = query.data ? mergeMeterWeeks(weekly.map((result) =>
    result.data?.results.allSensorsWeekly ?? (result.isError ? { ok: false, error: errorText(result.error) } : undefined),
  )) : undefined
  const read: MetersRead = { data: query.data, failed: query.isError && !query.data, week }
  return { query, read }
}

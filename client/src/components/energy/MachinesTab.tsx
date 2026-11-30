// Every metered machine of the factory: what it used today or over the last seven days, its share of the whole,
// its curve in small and whether it is running as usual — searchable, sortable, grouped by line — and when each one
// draws its power, as a heat-map. A machine opened shows its 15-minute load today, its peak and low, its share
// against its usual share, TedEn's outliers and its last seven days.

import { useMemo, useState } from 'react'
import { ChevronRight, Search, X } from 'lucide-react'
import { Badge, Card, Drawer } from '@/components/ui'
import { Segmented } from '@/components/ui/PageShell'
import { useTedEnergy } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { DayValue, SensorReading, TedResponse } from '@/lib/tedEnergy'
import { cn } from '@/lib/utils'
import {
  HIGH_OVER_USUAL, dayKind, extremes, hourlyByMeter, kwOf, lastDayAgainstUsual, lastDays, linesOfMeters, meterStatus, metersOf, todayByMeter, totalOf, wholeDayShares, type Meter, type MeterStatus,
  type MeterToday, type Usual,
} from './derive'
import { DeltaChip, EnergyCard, Empty, KindProblem, KindView, Note, TabFrame, dataOf, errorText, lineOrder, useMeters, type MachinesData, type Week } from './common'
import { ColumnChart, Heatmap, Sparkline, TimeChart, TONES, toneAt, type Tone } from './charts'
import { dayAxisLabel, dayLabel, dayWithWeekday, fmtNum, fmtShare, hourLabel, plural, timeIn } from './format'

export { MACHINES_KINDS } from './common'

export function MachinesTab() {
  const { factoryTimeZone } = useAuth()
  const { query, read } = useMeters()
  return (
    <TabFrame query={query} timeZone={factoryTimeZone} skeleton="machines">
      {(data) => <MachinesView data={data} week={read.week} timeZone={factoryTimeZone} />}
    </TabFrame>
  )
}

type Period = 'today' | 'week'
type SortKey = 'use' | 'name' | 'change'

export interface MachineRow {
  meter: Meter
  today: MeterToday | undefined
  days: DayValue[] | null
  usual: Usual
  status: MeterStatus
  /** Its share of all meters over the week's whole days: what it usually takes. */
  usualShare: number | null
  usualCoverageComplete: boolean
  /** What it used in the period shown; null when TedEn has nothing for it. */
  value: number | null
  share: number | null
  spark: (number | null)[]
  outliers: SensorReading[]
}

/** The meters TedEn names in its project, or — should that part not come — the ones that sent readings today. */
function metersFrom(data: MachinesData): Meter[] {
  const listed = metersOf(dataOf(data.results.projectDetails))
  if (listed.length) return listed
  const seen = new Map<number, string>()
  for (const r of dataOf(data.results.sensorStatus) ?? []) seen.set(r.sensorId, r.name)
  return [...seen].map(([sensorId, name]) => ({ sensorId, name, lineId: 0, line: 'No line', categoryId: 0, category: '' }))
}

/** Every meter's figures for the period, with its usual and its status. */
export function machineRows(data: MachinesData, week: Week | undefined, period: Period): MachineRow[] {
  const status = data.results.sensorStatus
  const today = data.fetchedAt.slice(0, 10)
  const byMeter = todayByMeter(dataOf(status))
  const slots = [...new Set((dataOf(status) ?? []).map((r) => r.at))].sort()
  const weekMap = week?.ok ? week.data : undefined
  const meters = metersFrom(data)
  const usualShares = wholeDayShares(weekMap, today)
  const usualCoverageComplete = !!dataOf(data.results.projectDetails) && meters.every((meter) => usualShares.has(meter.sensorId))
  const axis = [...lastDays(today, 6), today]
  const rows = meters.map((meter) => {
    const t = byMeter.get(meter.sensorId)
    const days = weekMap?.[meter.sensorId] ?? null
    const usual = lastDayAgainstUsual(days, today)
    const value = period === 'today' ? (status?.ok ? (t?.total ?? null) : null) : days?.length ? totalOf(days) : null
    const at = new Map((t?.slots ?? []).map((s) => [s.at, s.value]))
    const byDay = new Map((days ?? []).map((d) => [d.day, d.value]))
    return {
      meter,
      today: t,
      days,
      usual,
      status: meterStatus(status?.ok ? !!t : true, weekMap ? usual : null),
      usualShare: weekMap ? (usualShares.get(meter.sensorId) ?? null) : null,
      usualCoverageComplete,
      value,
      share: null as number | null,
      spark: period === 'today' ? slots.map((s) => at.get(s) ?? null) : axis.map((d) => byDay.get(d) ?? null),
      outliers: t?.outliers ?? [],
    }
  })
  const total = rows.reduce((n, r) => n + (r.value ?? 0), 0)
  for (const r of rows) r.share = total > 0 && r.value !== null ? (r.value / total) * 100 : null
  return rows
}

const STATUS_TEXT: Record<MeterStatus, string> = {
  normal: 'Normal',
  high: 'Above usual',
  'no-data': 'No readings today',
}
const STATUS_TIP: Record<MeterStatus, string> = {
  normal: 'Reading today, and yesterday was within its usual range',
  high: `Yesterday used ${HIGH_OVER_USUAL}% or more above its usual day (the median of the days before it of the same kind: Fridays with Fridays)`,
  'no-data': 'TedEn has no reading for it today',
}

/** A machine's status as a shape and a colour, its words in a tooltip and for a screen reader: never colour alone. */
export function StatusMark({ status, className }: { status: MeterStatus; className?: string }) {
  return (
    <span data-tip={STATUS_TIP[status]} className={cn('inline-grid h-4 w-4 shrink-0 place-items-center', className)}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
        {status === 'normal' && <circle cx="6" cy="6" r="4.5" className="fill-emerald-500 dark:fill-emerald-400" />}
        {status === 'high' && <path d="M6 1.2 11 10.5H1Z" strokeLinejoin="round" className="fill-amber-500 stroke-amber-500 dark:fill-amber-400 dark:stroke-amber-400" strokeWidth={1} />}
        {status === 'no-data' && <circle cx="6" cy="6" r="4" fill="none" strokeWidth={1.75} className="stroke-slate-400 dark:stroke-slate-500" />}
      </svg>
      <span className="sr-only">{STATUS_TEXT[status]}</span>
    </span>
  )
}

function StatusLegend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
      {(['normal', 'high', 'no-data'] as const).map((s) => (
        <li key={s} className="inline-flex items-center gap-1.5" data-tip={STATUS_TIP[s]}>
          <StatusMark status={s} />
          {STATUS_TEXT[s]}
        </li>
      ))}
      <li className="inline-flex items-center gap-1.5" data-tip="A reading TedEn itself flagged as unusual today">
        <Badge tone="red" className="h-[18px] px-1.5 text-[10px]">
          Outlier
        </Badge>
        Flagged by TedEn
      </li>
    </ul>
  )
}

export function MachinesView({ data, week, timeZone, initialPeriod = 'today' }: { data: MachinesData; week: Week | undefined; timeZone: string; initialPeriod?: Period }) {
  const [period, setPeriod] = useState<Period>(initialPeriod)
  const [line, setLine] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortKey>('use')
  const [open, setOpen] = useState<number | null>(null)
  const status = data.results.sensorStatus
  const rows = useMemo(() => machineRows(data, week, period), [data, week, period])
  const order = lineOrder(rows.map((r) => r.meter.lineId))
  const lines = linesOfMeters(rows.map((r) => r.meter))
  const needle = search.trim().toLowerCase()
  const shown = rows
    .filter((r) => line === 'all' || String(r.meter.lineId) === line)
    .filter((r) => !needle || `${r.meter.name} ${r.meter.category} ${r.meter.line}`.toLowerCase().includes(needle))
    .sort((a, b) => (sort === 'name' ? a.meter.name.localeCompare(b.meter.name) : sort === 'change' ? (b.usual.change ?? -Infinity) - (a.usual.change ?? -Infinity) : (b.value ?? -1) - (a.value ?? -1)))
  const groups = lines.map((l) => ({ ...l, rows: shown.filter((r) => r.meter.lineId === l.id) })).filter((g) => g.rows.length > 0)
  const maxShare = Math.max(0, ...shown.map((x) => x.share ?? 0))
  const total = rows.reduce((n, r) => n + (r.value ?? 0), 0)
  const problem = period === 'today' ? (status && !status.ok ? status.error : null) : week && !week.ok ? week.error : null
  const waiting = period === 'week' && !week
  const reporting = rows.filter((r) => r.today).length
  const reportingInPeriod = rows.filter((r) => r.value !== null).length
  const listed = metersOf(dataOf(data.results.projectDetails)).length
  const complete = listed > 0 && reportingInPeriod === listed
  const high = rows.filter((r) => r.status === 'high').length
  const flagged = rows.filter((r) => r.outliers.length > 0).length
  const top = [...rows].filter((r) => r.share !== null).sort((a, b) => (b.share ?? 0) - (a.share ?? 0))[0]
  const opened = open === null ? undefined : (period === 'today' ? rows : machineRows(data, week, 'today')).find((r) => r.meter.sensorId === open)
  const periodWords = period === 'today' ? 'today so far' : 'the last 7 days'

  return (
    <div className="space-y-4">
      <Card className="min-w-0 overflow-hidden p-0">
        <div className="space-y-3 border-b border-slate-100 p-4 sm:p-5 dark:border-slate-800">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-slate-900 dark:text-white">Every machine</h2>
              <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">
                {top && top.share !== null ? (
                  <>
                    <b className="font-semibold text-slate-900 dark:text-white">{top.meter.name}</b> used the most {periodWords}: {fmtShare(top.share)} of {complete ? 'the factory’s metered energy' : 'energy from reporting meters'}
                    {period === 'today' && complete && top.usualCoverageComplete && top.usualShare !== null && Math.abs(top.share - top.usualShare) >= 1 ? ` (usually ${fmtShare(top.usualShare)})` : ''}.
                  </>
                ) : (
                  `${plural(rows.length, 'meter')} listed by TedEn.`
                )}
              </p>
              {!complete && reportingInPeriod > 0 && listed > 0 && <Note>{reportingInPeriod} of {listed} meters reported for this period.</Note>}
            </div>
            <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <Figure label="meters" value={rows.length} />
              {status?.ok && <Figure label="reporting today" value={reporting} />}
              {week?.ok && <Figure label="above usual" value={high} tone={high > 0 ? 'warn' : undefined} />}
              {status?.ok && <Figure label="flagged by TedEn" value={flagged} tone={flagged > 0 ? 'alert' : undefined} />}
            </dl>
          </div>
          <StatusLegend />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/60 px-4 py-3 sm:px-5 dark:border-slate-800 dark:bg-slate-800/30">
          <label className="relative w-full sm:w-64">
            <span className="sr-only">Search machines</span>
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search machines" className="input h-10 py-0 pl-9 pr-9 text-sm touch:h-11" />
            {search && (
              <button type="button" onClick={() => setSearch('')} aria-label="Clear the search" className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 touch:h-10 touch:w-10">
                <X aria-hidden className="h-4 w-4" />
              </button>
            )}
          </label>
          {lines.length > 1 && <Segmented label="Line" value={line} onChange={setLine} options={[{ value: 'all', label: 'All lines' }, ...lines.map((l) => ({ value: String(l.id), label: l.name }))]} />}
          <Segmented<Period> label="Period" value={period} onChange={setPeriod} options={[{ value: 'today', label: 'Today' }, { value: 'week', label: 'Last 7 days' }]} />
          <label className="ms-auto md:hidden">
            <span className="sr-only">Sort the machines</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="input h-10 w-auto py-0 pl-3 pr-8 text-sm touch:h-11">
              <option value="use">Most used</option>
              <option value="change">Change vs usual</option>
              <option value="name">Name</option>
            </select>
          </label>
        </div>

        {problem ? (
          <div className="p-4 sm:p-5">
            <KindProblem error={problem} />
          </div>
        ) : waiting ? (
          <div className="space-y-2 p-4 sm:p-5" aria-busy="true">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="skeleton h-12" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="p-4 sm:p-5">
            <Empty>TedEn sent no meters.</Empty>
          </div>
        ) : shown.length === 0 ? (
          <div className="p-4 sm:p-5">
            <Empty>No machine matches “{search}”.</Empty>
          </div>
        ) : (
          <div role="list" aria-label={`Machines by ${period === 'today' ? 'today’s' : 'the last 7 days’'} energy`}>
            <ListHeader sort={sort} onSort={setSort} period={period} />
            {groups.map((g) => {
              const sum = g.rows.reduce((n, r) => n + (r.value ?? 0), 0)
              return (
                <div key={g.id} role="group" aria-label={g.name}>
                  <div className="sticky top-0 z-[1] flex items-center justify-between gap-2 border-y border-slate-100 bg-white/95 px-4 py-2 text-xs backdrop-blur sm:px-5 dark:border-slate-800 dark:bg-slate-900/95">
                    <span className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
                      <i aria-hidden className={cn('inline-block h-2.5 w-2.5 rounded-sm', toneAt(order(g.id)).bg)} />
                      {g.name}
                      <span className="font-normal text-slate-500 dark:text-slate-400">{plural(g.rows.length, 'machine')}</span>
                    </span>
                    <span className="tabular-nums text-slate-500 dark:text-slate-400">
                      {fmtNum(sum)} kWh{total > 0 && <> · <b className="font-semibold text-slate-700 dark:text-slate-200">{fmtShare((sum / total) * 100)}</b></>}
                    </span>
                  </div>
                  {g.rows.map((r) => (
                    <MachineRowView key={r.meter.sensorId} row={r} tone={toneAt(order(r.meter.lineId))} max={maxShare} period={period} onOpen={() => setOpen(r.meter.sensorId)} />
                  ))}
                </div>
              )
            })}
          </div>
        )}
        <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500 sm:px-5 dark:border-slate-800 dark:text-slate-400">
          Names are TedEn’s own (for example “Wielding”). “vs usual” compares yesterday with the machine’s usual day: the median of the days before it of the same kind, Fridays with Fridays.
        </p>
      </Card>

      <LoadMap data={data} rows={rows} period={period} line={line} week={week} timeZone={timeZone} />

      {opened && <MeterDrawer row={opened} todayComplete={listed > 0 && reporting === listed} timeZone={timeZone} onClose={() => setOpen(null)} />}
    </div>
  )
}

function Figure({ label, value, tone }: { label: string; value: number; tone?: 'warn' | 'alert' }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dd className={cn('font-semibold tabular-nums', tone === 'warn' ? 'text-amber-700 dark:text-amber-300' : tone === 'alert' ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-white')}>{value}</dd>
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
    </div>
  )
}

const COLUMNS = 'md:grid md:grid-cols-[minmax(0,1.5fr)_6.5rem_minmax(7rem,1fr)_5.5rem_7.5rem_1rem] md:items-center md:gap-4'

function ListHeader({ sort, onSort, period }: { sort: SortKey; onSort: (s: SortKey) => void; period: Period }) {
  const head = (key: SortKey | null, label: string, align: 'start' | 'end' = 'start') =>
    key ? (
      <button type="button" onClick={() => onSort(key)} aria-pressed={sort === key} className={cn('inline-flex min-h-[32px] items-center gap-1 rounded font-semibold hover:text-slate-900 dark:hover:text-white', align === 'end' && 'justify-self-end', sort === key && 'text-slate-900 dark:text-white')}>
        {label}
        <span aria-hidden className={cn('text-[10px]', sort !== key && 'opacity-0')}>
          {key === 'name' ? '▲' : '▼'}
        </span>
        <span className="sr-only">{sort === key ? ', sorted' : ', sort by this'}</span>
      </button>
    ) : (
      <span className={cn('font-semibold', align === 'end' && 'justify-self-end')}>{label}</span>
    )
  return (
    <div className={cn('hidden px-5 py-2 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400', COLUMNS)}>
      {head('name', 'Machine')}
      {head('use', period === 'today' ? 'Today' : '7 days', 'end')}
      {head('use', 'Share')}
      {head('change', 'vs usual')}
      {head(null, period === 'today' ? 'Every 15 min' : 'Day by day')}
      <span />
    </div>
  )
}

function MachineRowView({ row, tone, max, period, onOpen }: { row: MachineRow; tone: Tone; max: number; period: Period; onOpen: () => void }) {
  const r = row
  const bar = r.share !== null && max > 0 ? (r.share / max) * 100 : 0
  return (
    <div role="listitem" className="border-b border-slate-100 last:border-b-0 dark:border-slate-800/80">
      <button type="button" onClick={onOpen} aria-label={`${r.meter.name}: ${r.value === null ? 'no figure' : `${fmtNum(r.value)} kWh`}, ${STATUS_TEXT[r.status]}. Open details`} className={cn('group w-full px-4 py-3 text-start transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none sm:px-5 dark:hover:bg-slate-800/50 dark:focus-visible:bg-slate-800/50', COLUMNS)}>
        <span className="flex min-w-0 items-start gap-2.5">
          <StatusMark status={r.status} className="mt-0.5" />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-baseline justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-medium text-slate-900 dark:text-white">{r.meter.name}</span>
                {r.outliers.length > 0 && (
                  <Badge tone="red" className="h-[18px] px-1.5 text-[10px]" tip={`TedEn flagged ${plural(r.outliers.length, 'reading')} today`}>
                    Outlier
                  </Badge>
                )}
              </span>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900 md:hidden dark:text-white">{r.value === null ? '—' : `${fmtNum(r.value)} kWh`}</span>
            </span>
            <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="truncate">{r.meter.category || r.meter.line}</span>
              <span className="flex shrink-0 items-center gap-2 md:hidden">
                {r.share !== null && <span className="tabular-nums">{fmtShare(r.share)}</span>}
                <DeltaChip pct={r.usual.change} />
              </span>
            </span>
            <span className="mt-2 flex items-center gap-3 md:hidden">
              <span className="block h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <span className={cn('block h-full rounded-full', tone.bg)} style={{ width: `${bar}%` }} />
              </span>
              <Sparkline values={r.spark} tone={tone} height={20} className="w-20 shrink-0" />
            </span>
          </span>
        </span>
        <span className="hidden text-end text-sm font-semibold tabular-nums text-slate-900 md:block dark:text-white">
          {r.value === null ? <span className="font-normal text-slate-400">No data</span> : <>{fmtNum(r.value)} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">kWh</span></>}
        </span>
        <span className="hidden items-center gap-2 md:flex">
          <span className="block h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <span className={cn('block h-full rounded-full', tone.bg)} style={{ width: `${bar}%` }} />
          </span>
          <span className="w-10 text-end text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">{r.share === null ? '—' : fmtShare(r.share)}</span>
        </span>
        <span className="hidden md:block">{r.usual.change !== null ? <DeltaChip pct={r.usual.change} /> : <span className="text-xs text-slate-400">—</span>}</span>
        <span className="hidden md:block">
          <Sparkline values={r.spark} tone={tone} height={28} label={`${r.meter.name}, ${period === 'today' ? 'every 15 minutes today' : 'day by day'}`} />
        </span>
        <ChevronRight aria-hidden className="hidden h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 md:block" />
      </button>
    </div>
  )
}

/** When each machine draws its power: by hour today, or by day over the week, on one shade scale. */
function LoadMap({ data, rows, period, line, week, timeZone }: { data: MachinesData; rows: MachineRow[]; period: Period; line: string; week: Week | undefined; timeZone: string }) {
  // The day's readings by hour, worked out once a read: a switch of line only picks the rows.
  const hourly = useMemo(() => hourlyByMeter(dataOf(data.results.sensorStatus), timeZone), [data, timeZone])
  const m = useMemo(() => {
    const listed = rows.filter((r) => line === 'all' || String(r.meter.lineId) === line).sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
    if (period === 'today') {
      const { hours, byMeter } = hourly
      return { listed, cols: hours.map((h) => hourLabel(h)), titles: hours.map((h) => `${hourLabel(h)}–${hourLabel((h + 1) % 24)}`), values: listed.map((r) => hours.map((h) => (r.today ? (byMeter.get(r.meter.sensorId)?.get(h) ?? null) : null))) }
    }
    const today = data.fetchedAt.slice(0, 10)
    const days = [...lastDays(today, 6), today]
    return { listed, cols: days.map((d) => dayAxisLabel(d)), titles: days.map((d) => (d === today ? `${dayWithWeekday(d)} (so far)` : dayWithWeekday(d))), values: listed.map((r) => days.map((d) => r.days?.find((x) => x.day === d)?.value ?? null)) }
  }, [data, rows, period, line, hourly])
  const every = Math.max(1, Math.ceil(m.cols.length / 8))
  const failed = period === 'today' ? data.results.sensorStatus && !data.results.sensorStatus.ok : week && !week.ok
  return (
    <EnergyCard
      title={period === 'today' ? 'When each machine draws power, today' : 'Each machine, day by day'}
      subtitle={period === 'today' ? 'kWh in each hour, factory time. Each machine on its own scale: its busiest hours strongest.' : 'kWh a day over the last 7 days, today so far. Each machine on its own scale: its busiest days strongest.'}
    >
      {failed ? (
        <Empty>These figures didn’t load from TedEn.</Empty>
      ) : period === 'week' && !week ? (
        <div className="skeleton h-72" aria-busy="true" />
      ) : (
        <Heatmap
          rows={m.listed.map((r) => ({ key: String(r.meter.sensorId), label: m.listed.filter((x) => x.meter.name === r.meter.name).length > 1 ? `${r.meter.name} · ${r.meter.line}` : r.meter.name }))}
          columns={period === 'today' ? m.cols.map((c, i) => (i % every === 0 ? c : '')) : m.cols.map((c) => c.split(' ')[0])}
          values={m.values}
          unit="kWh"
          scale="row"
          cellTitle={(r, c) => `${m.listed[r].meter.name} · ${m.titles[c]}`}
          summary={`Energy of ${m.listed.length} machines by ${period === 'today' ? 'hour today' : 'day over the last 7 days'}. Each machine on its own scale.`}
        />
      )}
    </EnergyCard>
  )
}

/** One machine opened: its readings today and its last seven days, read for it alone. */
function MeterDrawer({ row, todayComplete, timeZone, onClose }: { row: MachineRow; todayComplete: boolean; timeZone: string; onClose: () => void }) {
  const query = useTedEnergy(['sensorToday', 'sensorWeekly'] as const, { sensorId: row.meter.sensorId })
  return (
    <Drawer
      open
      onClose={onClose}
      title={row.meter.name}
      subtitle={
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
          {[row.meter.line, row.meter.category].filter(Boolean).join(' · ')}
          <span className="inline-flex items-center gap-1">
            <StatusMark status={row.status} />
            {STATUS_TEXT[row.status]}
          </span>
        </span>
      }
    >
      {query.data ? (
        <MeterDetail data={query.data} outliers={row.outliers} timeZone={timeZone} row={row} todayComplete={todayComplete} />
      ) : query.isError ? (
        <KindProblem error={errorText(query.error)} onRetry={() => void query.refetch()} />
      ) : (
        <div className="space-y-4" aria-busy="true" aria-label="Loading this machine’s readings">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="skeleton h-20" />
            ))}
          </div>
          <div className="skeleton h-64" />
          <div className="skeleton h-48" />
        </div>
      )}
    </Drawer>
  )
}

function Stat({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3.5 py-3 ring-1 ring-inset ring-slate-100 dark:bg-slate-800/50 dark:ring-slate-800">
      <dt className="text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="mt-1">
        <span className="text-xl font-semibold tabular-nums text-slate-900 dark:text-white">{value}</span>
        {unit && value !== '—' && <span className="ms-1 text-xs text-slate-500 dark:text-slate-400">{unit}</span>}
        {sub && <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{sub}</span>}
      </dd>
    </div>
  )
}

/** A machine's day: its figures, its 15-minute load with its peak and TedEn's outliers marked, its week, the outliers listed. */
export function MeterDetail({ data, outliers, timeZone, row, todayComplete }: { data: TedResponse<'sensorToday' | 'sensorWeekly'>; outliers: readonly SensorReading[]; timeZone: string; row?: MachineRow; todayComplete?: boolean }) {
  const slots = dataOf(data.results.sensorToday) ?? []
  const days = dataOf(data.results.sensorWeekly) ?? []
  const today = data.fetchedAt.slice(0, 10)
  const ends = extremes(slots)
  const flagged = new Set(outliers.map((o) => o.at))
  const usual = row?.usual ?? lastDayAgainstUsual(days, today)
  const average = slots.length ? totalOf(slots) / slots.length : null
  const peakIndex = ends ? slots.indexOf(ends.max) : -1
  const name = row?.meter.name ?? 'This machine'
  const kind = usual.day ? dayKind(usual.day.day) : 'working day'
  return (
    <div className="space-y-5">
      <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
        {usual.day && usual.usual !== null && usual.change !== null
          ? `Yesterday (${dayWithWeekday(usual.day.day)}) ${name} used ${fmtNum(usual.day.value)} kWh, ${Math.abs(usual.change) < 3 ? `about its usual ${kind}` : `${fmtShare(Math.abs(usual.change))} ${usual.change > 0 ? 'above' : 'below'} its usual ${kind} (${fmtNum(usual.usual)} kWh)`}.`
          : usual.day
            ? `Yesterday (${dayWithWeekday(usual.day.day)}) ${name} used ${fmtNum(usual.day.value)} kWh. There’s no earlier day like it this week to compare with.`
            : `TedEn has no whole day for ${name} this week to compare with.`}
        {todayComplete && row?.share != null && row.usualCoverageComplete && row.usualShare != null && ` Today it takes ${fmtShare(row.share)} of the factory’s energy; usually ${fmtShare(row.usualShare)}.`}
      </p>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Today so far" value={data.results.sensorToday?.ok ? fmtNum(totalOf(slots)) : '—'} unit="kWh" sub={slots.length ? `to ${timeIn(slots[slots.length - 1].at, timeZone)}` : undefined} />
        <Stat label="Average load" value={average === null ? '—' : fmtNum(kwOf(average))} unit="kW" sub={slots.length ? `over ${plural(slots.length, 'reading')}` : undefined} />
        <Stat label="Peak" value={ends ? fmtNum(kwOf(ends.max.value)) : '—'} unit="kW" sub={ends ? `at ${timeIn(ends.max.at, timeZone)}` : undefined} />
        <Stat label="Lowest" value={ends ? fmtNum(kwOf(ends.min.value)) : '—'} unit="kW" sub={ends ? `at ${timeIn(ends.min.at, timeZone)}` : undefined} />
        <Stat label="Share today" value={row?.share != null ? fmtShare(row.share) : '—'} sub={row?.share == null ? undefined : !todayComplete ? 'of reporting meters' : row.usualCoverageComplete && row.usualShare != null ? `usually ${fmtShare(row.usualShare)}` : undefined} />
        <Stat label="Outliers today" value={String(outliers.length)} sub="flagged by TedEn" />
      </dl>

      <EnergyCard title="Load today, every 15 minutes" subtitle="kW: each 15-minute reading × 4. Factory time.">
        <KindView
          result={data.results.sensorToday}
          height={200}
          empty="No readings for this machine today yet."
          render={(list) => (
            <TimeChart
              unit="kW"
              height={240}
              labels={list.map((s) => timeIn(s.at, timeZone))}
              series={[{ key: 'kw', label: 'Load', values: list.map((s) => kwOf(s.value)), tone: TONES[0] }]}
              markers={[
                ...(peakIndex >= 0 ? [{ index: peakIndex, series: 'kw', label: `Peak ${fmtNum(kwOf(list[peakIndex].value))} kW`, tone: 'peak' as const }] : []),
                ...list.flatMap((s, i) => (flagged.has(s.at) ? [{ index: i, series: 'kw', label: '', tone: 'alert' as const }] : [])),
              ]}
              summary={`${name}'s load every 15 minutes today${ends ? `: peak ${fmtNum(kwOf(ends.max.value))} kW at ${timeIn(ends.max.at, timeZone)}, lowest ${fmtNum(kwOf(ends.min.value))} kW at ${timeIn(ends.min.at, timeZone)}` : ''}.`}
            />
          )}
        />
        {flagged.size > 0 && <Note>Red dots are readings TedEn flagged as outliers.</Note>}
      </EnergyCard>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <EnergyCard title="Last 7 days" subtitle="kWh a day. The faded column is today, still filling in.">
          <KindView
            result={data.results.sensorWeekly}
            height={180}
            render={(list) => (
              <ColumnChart
                unit="kWh"
                height={210}
                columns={list.map((d) => ({ key: d.day, label: dayAxisLabel(d.day), title: dayWithWeekday(d.day), parts: [{ key: 'kwh', label: 'Energy', value: d.value, tone: TONES[0] }], partial: d.day === today }))}
                reference={usual.usual !== null ? { value: usual.usual, label: `Usual ${kind}` } : undefined}
                summary={`${name}'s energy a day over the last ${list.length} days.`}
              />
            )}
          />
        </EnergyCard>
        <EnergyCard title="Outliers today" subtitle="Readings TedEn itself flagged as unusual">
          {outliers.length === 0 ? (
            <Empty height={120}>TedEn flagged no reading of this machine as an outlier today.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
              {outliers.map((o) => (
                <li key={o.at} className="flex items-center justify-between gap-3 py-2">
                  <span className="inline-flex items-center gap-2">
                    <i aria-hidden className="inline-block h-2 w-2 rounded-full bg-rose-600 dark:bg-rose-400" />
                    <span className="tabular-nums">{timeIn(o.at, timeZone)}</span>
                  </span>
                  <span className="tabular-nums">
                    <b className="font-semibold">{fmtNum(o.value)} kWh</b> <span className="text-slate-500 dark:text-slate-400">in 15 min · {fmtNum(kwOf(o.value))} kW</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </EnergyCard>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {dayLabel(today)} · TedEn’s day starts at 00:00 UTC, {timeIn(`${today}T00:00:00Z`, timeZone)} factory time.
      </p>
    </div>
  )
}

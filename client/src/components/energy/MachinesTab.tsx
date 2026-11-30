// Every meter of the factory, ranked by what it used today or over the last seven days, with its share of the whole
// and its curve in small; a meter opened shows its 15-minute readings today, its least and most, TedEn's outliers,
// and its last seven days.

import { useMemo, useState } from 'react'
import { ChevronLeft } from 'lucide-react'
import { Drawer } from '@/components/ui'
import { Segmented } from '@/components/ui/PageShell'
import { LineChart, Sparkline, StackedColumnChart } from '@/components/dashboard/charts'
import { shareOf } from '@/components/dashboard/figureView'
import { useTedEnergy } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import { MAX_SENSOR_IDS, type DayValue, type KindResult, type SensorReading, type TedResponse } from '@/lib/tedEnergy'
import { cn } from '@/lib/utils'
import { extremes, linesOfMeters, metersOf, todayByMeter, totalOf, type Meter, type MeterToday } from './derive'
import { EnergyCard, Empty, KindProblem, KindView, Kpi, Note, SERIES, TODAY_NAMES, TabFrame, dataOf, errorOf, lineColors, periodColumns } from './common'
import { dayShort, fmtCompact, fmtNum, fmtShare, timeIn } from './format'

export const MACHINES_KINDS = ['projectDetails', 'sensorStatus'] as const
export type MachinesData = TedResponse<(typeof MACHINES_KINDS)[number]>
type Week = KindResult<Record<number, DayValue[] | null>>

export function MachinesTab() {
  const { factoryTimeZone } = useAuth()
  const query = useTedEnergy(MACHINES_KINDS)
  const ids = useMemo(() => metersOf(dataOf(query.data?.results.projectDetails)).map((m) => m.sensorId).slice(0, MAX_SENSOR_IDS), [query.data])
  const weekly = useTedEnergy(['allSensorsWeekly'] as const, { sensorIds: ids }, { enabled: ids.length > 0 })
  const week: Week | undefined = weekly.data?.results.allSensorsWeekly ?? (weekly.isError ? { ok: false, error: errorOf(weekly.error) } : undefined)
  return <TabFrame query={query} timeZone={factoryTimeZone}>{(data) => <MachinesView data={data} week={week} timeZone={factoryTimeZone} />}</TabFrame>
}

type Period = 'today' | 'week'

interface Row {
  meter: Meter
  today: MeterToday | undefined
  days: DayValue[] | null
  value: number | null
}

/** A meter's line and category: "LinkMisr2 · Utility". */
const placeOf = (m: Meter) => [m.line, m.category].filter(Boolean).join(' · ')

/** The meters TedEn names in its project, or — should that part not come — the ones that sent readings today. */
function metersFrom(data: MachinesData): Meter[] {
  const listed = metersOf(dataOf(data.results.projectDetails))
  if (listed.length) return listed
  const seen = new Map<number, string>()
  for (const r of dataOf(data.results.sensorStatus) ?? []) seen.set(r.sensorId, r.name)
  return [...seen].map(([sensorId, name]) => ({ sensorId, name, lineId: 0, line: '—', categoryId: 0, category: '' }))
}

export function MachinesView({ data, week, timeZone, initialPeriod = 'today' }: { data: MachinesData; week: Week | undefined; timeZone: string; initialPeriod?: Period }) {
  const [period, setPeriod] = useState<Period>(initialPeriod)
  const [line, setLine] = useState<string>('all')
  const [open, setOpen] = useState<Meter | null>(null)
  const status = data.results.sensorStatus
  const meters = metersFrom(data)
  const today = todayByMeter(dataOf(status))
  const weekMap = week?.ok ? week.data : undefined
  const colors = lineColors(meters.map((m) => m.lineId))
  const lines = linesOfMeters(meters)

  const rows: Row[] = meters
    .filter((m) => line === 'all' || String(m.lineId) === line)
    .map((meter) => {
      const t = today.get(meter.sensorId)
      const days = weekMap?.[meter.sensorId] ?? null
      return { meter, today: t, days, value: period === 'today' ? (status?.ok ? (t?.total ?? null) : null) : days ? totalOf(days) : null }
    })
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
  const total = rows.reduce((n, r) => n + (r.value ?? 0), 0)
  const problem = period === 'today' ? (status && !status.ok ? status.error : null) : week && !week.ok ? week.error : null
  const waiting = period === 'week' && !week

  return (
    <div className="space-y-4">
      <EnergyCard
        title="استهلاك كل عداد"
        hint="كل عدادات المصنع مرتبة حسب استهلاكها. اضغط على أي عداد تشوف منحناه النهارده وآخر 7 أيام."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {lines.length > 1 && <Segmented label="الخط" value={line} onChange={setLine} options={[{ value: 'all', label: 'الكل' }, ...lines.map((l) => ({ value: String(l.id), label: l.name }))]} />}
            <Segmented<Period> label="الفترة" value={period} onChange={setPeriod} options={[{ value: 'today', label: 'النهارده' }, { value: 'week', label: 'آخر 7 أيام' }]} />
          </div>
        }
      >
        {problem ? (
          <KindProblem error={problem} />
        ) : waiting ? (
          <div className="skeleton h-64" aria-busy="true" />
        ) : rows.length === 0 ? (
          <Empty>TedEn مابعتش أي عداد.</Empty>
        ) : (
          <>
            <p className="mb-2 text-xs text-muted">
              المجموع: <span dir="ltr" className="font-semibold tabular-nums text-slate-700 dark:text-slate-200">{fmtNum(total)} kWh</span> · {rows.length} عداد
            </p>
            <ol className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((r, i) => (
                <MeterRow key={r.meter.sensorId} rank={i + 1} row={r} share={r.value === null ? null : shareOf(r.value, total)} period={period} color={colors(r.meter.lineId)} onOpen={() => setOpen(r.meter)} />
              ))}
            </ol>
            <Note>الأسماء زي ما هي في TedEn (مثلاً «Wielding»). النهارده لسه بيتملي، وأيام TedEn بتبدأ 00:00 بتوقيت UTC.</Note>
          </>
        )}
      </EnergyCard>
      {open && <MeterDrawer meter={open} today={today.get(open.sensorId)} timeZone={timeZone} onClose={() => setOpen(null)} />}
    </div>
  )
}

function MeterRow({ rank, row, share, period, color, onOpen }: { rank: number; row: Row; share: number | null; period: Period; color: { bg: string; stroke: string }; onOpen: () => void }) {
  const spark = period === 'today' ? (row.today?.slots.map((s) => s.value) ?? []) : (row.days?.map((d) => d.value) ?? [])
  return (
    <li>
      <button type="button" onClick={onOpen} className="group flex w-full items-center gap-3 rounded-lg px-1 py-2.5 text-start transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60 touch:py-3">
        <span className="w-6 shrink-0 text-center text-xs font-bold tabular-nums text-muted">{rank}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              <i aria-hidden className={cn('inline-block h-2.5 w-2.5 shrink-0 rounded-full', color.bg)} />
              <span dir="ltr" className="truncate font-semibold text-slate-800 dark:text-slate-100">{row.meter.name}</span>
            </span>
            <span dir="ltr" className="shrink-0 text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100">
              {row.value === null ? '—' : `${fmtNum(row.value)} kWh`}
            </span>
          </span>
          <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted">
            <span className="truncate" dir="auto">{placeOf(row.meter)}</span>
            <span className="shrink-0 tabular-nums">{share === null ? 'مفيش قراءات' : fmtShare(share)}</span>
          </span>
          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <span className={cn('block h-full rounded-full', color.bg)} style={{ width: `${Math.min(100, share ?? 0)}%` }} />
          </span>
        </span>
        <span dir="ltr" className="hidden shrink-0 sm:block">
          <Sparkline values={spark} className={color.stroke} width={88} height={28} />
        </span>
        <ChevronLeft aria-hidden className="h-4 w-4 shrink-0 text-muted transition-transform group-hover:-translate-x-0.5" />
      </button>
    </li>
  )
}

/** One meter opened: its readings today and its last seven days, read for it alone. */
function MeterDrawer({ meter, today, timeZone, onClose }: { meter: Meter; today: MeterToday | undefined; timeZone: string; onClose: () => void }) {
  const query = useTedEnergy(['sensorToday', 'sensorWeekly'] as const, { sensorId: meter.sensorId })
  return (
    <Drawer open onClose={onClose} title={<span dir="ltr">{meter.name}</span>} subtitle={<span dir="rtl">{placeOf(meter)}</span>}>
      <div dir="rtl" lang="ar" className="ai-type">
        {query.data ? (
          <MeterDetail data={query.data} outliers={today?.outliers ?? []} timeZone={timeZone} />
        ) : query.isError ? (
          <KindProblem error={errorOf(query.error)} />
        ) : (
          <div className="space-y-3" aria-busy="true">
            <div className="skeleton h-24" />
            <div className="skeleton h-64" />
          </div>
        )}
      </div>
    </Drawer>
  )
}

export function MeterDetail({ data, outliers, timeZone }: { data: TedResponse<'sensorToday' | 'sensorWeekly'>; outliers: readonly SensorReading[]; timeZone: string }) {
  const slots = dataOf(data.results.sensorToday) ?? []
  const days = dataOf(data.results.sensorWeekly) ?? []
  const ends = extremes(slots)
  const flagged = new Set(outliers.map((o) => o.at))
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="النهارده" value={fmtNum(data.results.sensorToday?.ok ? totalOf(slots) : null)} unit="kWh" sub="لحد آخر قراءة" failed={!data.results.sensorToday?.ok} />
        <Kpi label="آخر 7 أيام" value={fmtNum(data.results.sensorWeekly?.ok ? totalOf(days) : null)} unit="kWh" sub="شامل النهارده" failed={!data.results.sensorWeekly?.ok} />
        <Kpi label="أعلى قراءة" tone="amber" value={fmtNum(ends?.max.value)} unit="kWh" sub={ends ? `الساعة ${timeIn(ends.max.at, timeZone)} · في 15 دقيقة` : undefined} />
        <Kpi label="أقل قراءة" tone="neutral" value={fmtNum(ends?.min.value)} unit="kWh" sub={ends ? `الساعة ${timeIn(ends.min.at, timeZone)}` : undefined} />
      </div>
      <EnergyCard title="النهارده كل 15 دقيقة" hint="استهلاك العداد في كل ربع ساعة النهارده، بتوقيت المصنع. النقط الحمرا قراءات TedEn علّم عليها إنها شاذة.">
        <KindView
          result={data.results.sensorToday}
          height={200}
          empty="مفيش قراءات للعداد ده النهارده."
          render={(list) => (
              <LineChart
                fitted
                area
                unit=""
                height={220}
                format={fmtCompact}
                labels={list.map((s) => timeIn(s.at, timeZone))}
                series={[
                  { label: 'kWh كل 15 دقيقة', values: list.map((s) => s.value), className: SERIES[0].stroke },
                  ...(flagged.size ? [{ label: 'قراءة شاذة', values: list.map((s) => (flagged.has(s.at) ? s.value : null)), className: 'stroke-rose-600' }] : []),
                ]}
              />
          )}
        />
      </EnergyCard>
      <EnergyCard title="آخر 7 أيام">
        <KindView
          result={data.results.sensorWeekly}
          height={180}
          render={(list) => (
              <StackedColumnChart height={190} format={fmtCompact} {...periodColumns(list, { label: (d) => dayShort(d.day), value: (d) => d.value, running: (d) => d === list[list.length - 1] }, TODAY_NAMES)} />
          )}
        />
      </EnergyCard>
      <EnergyCard title="قراءات شاذة النهارده">
        {outliers.length === 0 ? (
          <p className="text-sm text-muted">TedEn ماعلّمش على أي قراءة شاذة للعداد ده النهارده.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {outliers.map((o) => (
              <li key={o.at} className="flex justify-between gap-2">
                <span dir="ltr" className="tabular-nums">{timeIn(o.at, timeZone)}</span>
                <span dir="ltr" className="font-semibold tabular-nums">{fmtNum(o.value)} kWh</span>
              </li>
            ))}
          </ul>
        )}
      </EnergyCard>
    </div>
  )
}

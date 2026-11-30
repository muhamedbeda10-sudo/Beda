// Today as it happens: every 15 minutes so far by line, each meter's latest reading, TedEn's outliers, when the newest
// reading came — and a warning when none has come for an hour. Read again every minute.

import { Activity, AlertTriangle, Clock, Gauge, Zap } from 'lucide-react'
import { Badge } from '@/components/ui'
import { StackedColumnChart } from '@/components/dashboard/charts'
import { LIVE_REFRESH_MS, useTedEnergy } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { TedResponse } from '@/lib/tedEnergy'
import { isStale, linesOfMeters, metersOf, newestAt, todayByMeter, totalOf } from './derive'
import { EnergyCard, Empty, KindProblem, Kpi, Note, TabFrame, dataOf, lineColors, useNow } from './common'
import { agoIn, dateTimeIn, fmtCompact, fmtNum, timeIn } from './format'

export const LIVE_KINDS = ['sensorStatus', 'projectDetails'] as const
export type LiveData = TedResponse<(typeof LIVE_KINDS)[number]>

/** A reading covers a quarter of an hour: its kWh × 4 is the average load over it, in kW. */
const SLOTS_PER_HOUR = 4
const NO_LINE = 'بدون خط'
const NO_LINE_ID = -1

export function LiveTab() {
  const { factoryTimeZone } = useAuth()
  const query = useTedEnergy(LIVE_KINDS, {}, { refetchInterval: LIVE_REFRESH_MS })
  // The stale warning follows the clock, not only the reads.
  const now = useNow()
  return (
    <TabFrame query={query} timeZone={factoryTimeZone} header={<span>بيتحدث تلقائي كل دقيقة</span>}>
      {(data) => <LiveView data={data} now={now} timeZone={factoryTimeZone} />}
    </TabFrame>
  )
}

export function LiveView({ data, now, timeZone }: { data: LiveData; now: Date; timeZone: string }) {
  const status = data.results.sensorStatus
  if (!status) return null
  if (!status.ok) return <KindProblem error={status.error} />
  const readings = status.data
  const meters = metersOf(dataOf(data.results.projectDetails))
  const meterOf = new Map(meters.map((m) => [m.sensorId, m]))
  const colors = lineColors(meters.map((m) => m.lineId))
  const newest = newestAt(readings)
  const stale = isStale(newest, now)
  const today = todayByMeter(readings)
  const latestTotal = newest ? totalOf(readings.filter((r) => r.at === newest)) : 0
  const outliers = readings.filter((r) => r.outlier).sort((a, b) => (a.at < b.at ? 1 : -1))
  // A meter TedEn names on no line is drawn as one more line, grey.
  const lineIdOf = (sensorId: number) => meterOf.get(sensorId)?.lineId ?? NO_LINE_ID
  const lines = [...linesOfMeters(meters), ...(readings.some((r) => !meterOf.has(r.sensorId)) ? [{ id: NO_LINE_ID, name: NO_LINE }] : [])]
  // Each slot's kWh by line, in one pass over the readings.
  const bySlot = new Map<string, Map<number, number>>()
  for (const r of readings) {
    let line = bySlot.get(r.at)
    if (!line) bySlot.set(r.at, (line = new Map()))
    const id = lineIdOf(r.sensorId)
    line.set(id, (line.get(id) ?? 0) + r.value)
  }
  const slots = [...bySlot.keys()].sort()
  const load = [...today.entries()].map(([sensorId, t]) => ({ sensorId, name: meterOf.get(sensorId)?.name ?? t.name, line: meterOf.get(sensorId)?.line ?? NO_LINE, lineId: lineIdOf(sensorId), latest: t.latest! })).sort((a, b) => b.latest.value - a.latest.value)

  return (
    <div className="space-y-4">
      {stale && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {newest ? (
              <>
                البيانات قديمة: آخر قراءة من TedEn كانت <span dir="ltr">{dateTimeIn(newest, timeZone)}</span> ({agoIn(newest, now)}). TedEn المفروض يكتب قراءة كل 15 دقيقة — ممكن العدادات أو الاتصال بيها واقف.
              </>
            ) : (
              'مفيش ولا قراءة من TedEn النهارده لسه.'
            )}
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="النهارده لحد دلوقتي" icon={<Zap className="h-5 w-5" />} value={fmtNum(totalOf(readings))} unit="kWh" sub="كل العدادات من 00:00 UTC" />
        <Kpi label="آخر ربع ساعة" icon={<Gauge className="h-5 w-5" />} tone="violet" value={newest ? fmtNum(latestTotal) : '—'} unit="kWh" sub={newest ? `≈ ${fmtNum(latestTotal * SLOTS_PER_HOUR)} kW متوسط · ${timeIn(newest, timeZone)}` : undefined} />
        <Kpi label="آخر قراءة" icon={<Clock className="h-5 w-5" />} tone={stale ? 'amber' : 'green'} value={newest ? timeIn(newest, timeZone) : '—'} sub={newest ? agoIn(newest, now) : 'مفيش قراءات'} />
        <Kpi label="قراءات شاذة النهارده" icon={<Activity className="h-5 w-5" />} tone={outliers.length ? 'red' : 'neutral'} value={String(outliers.length)} sub="حسب علامة TedEn" />
      </div>

      <EnergyCard title="النهارده كل 15 دقيقة" hint="استهلاك كل ربع ساعة النهارده، الخطوط فوق بعض. التوقيت بتوقيت المصنع.">
        {slots.length === 0 ? (
          <Empty>مفيش قراءات النهارده لسه.</Empty>
        ) : (
          <>
              <StackedColumnChart
                height={230}
                fitted
                format={fmtCompact}
                columns={slots.map((at) => ({ label: timeIn(at, timeZone), segments: lines.map((l) => ({ label: l.name, value: bySlot.get(at)!.get(l.id) ?? 0, className: colors(l.id).fill })) }))}
                legend={lines.map((l) => ({ label: l.name, className: colors(l.id).fill }))}
              />
            <Note>آخر عمود ممكن يكون لسه بيتملي. يوم TedEn بيبدأ 00:00 بتوقيت UTC، الساعة {timeIn(slots[0], timeZone)} بتوقيت المصنع.</Note>
          </>
        )}
      </EnergyCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <EnergyCard title="الحمل الحالي لكل عداد" hint="آخر قراءة لكل عداد (kWh في 15 دقيقة) ومتوسط الحمل فيها بالكيلووات (× 4).">
          {load.length === 0 ? (
            <Empty>مفيش قراءات.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
              {load.map((m) => {
                const late = newest !== null && m.latest.at < newest
                return (
                  <li key={m.sensorId} className="flex items-center gap-2 py-2">
                    <i aria-hidden className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${colors(m.lineId).bg}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-slate-800 dark:text-slate-100">
                        <bdi>{m.name}</bdi>
                      </span>
                      <span className="block truncate text-xs text-muted">{m.line}</span>
                    </span>
                    {late && <Badge tone="amber" tip="آخر قراءة للعداد ده أقدم من آخر قراءة للمصنع">متأخر · {timeIn(m.latest.at, timeZone)}</Badge>}
                    <span dir="ltr" className="shrink-0 text-end tabular-nums">
                      <span className="block font-semibold">{fmtNum(m.latest.value)} kWh</span>
                      <span className="block text-xs text-muted">≈ {fmtNum(m.latest.value * SLOTS_PER_HOUR)} kW</span>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </EnergyCard>

        <EnergyCard title="تنبيهات القراءات الشاذة" hint="القراءات اللي TedEn علّم عليها إنها شاذة النهارده، الأحدث الأول.">
          {outliers.length === 0 ? (
            <Empty height={100}>مفيش قراءات شاذة النهارده.</Empty>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
              {outliers.map((o) => (
                <li key={`${o.sensorId}-${o.at}`} className="flex items-center gap-2 py-2">
                  <AlertTriangle aria-hidden className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span className="min-w-0 flex-1 truncate font-semibold">
                    <bdi>{meterOf.get(o.sensorId)?.name ?? o.name}</bdi>
                  </span>
                  <span dir="ltr" className="shrink-0 tabular-nums text-muted">{timeIn(o.at, timeZone)}</span>
                  <span dir="ltr" className="shrink-0 font-semibold tabular-nums">{fmtNum(o.value)} kWh</span>
                </li>
              ))}
            </ul>
          )}
        </EnergyCard>
      </div>
    </div>
  )
}

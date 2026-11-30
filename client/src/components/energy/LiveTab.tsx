// Today as it happens: the factory's load now against today's peak, its load every 15 minutes across TedEn's day
// with the usual load of the last week marked, every meter's state, and TedEn's outliers — with when the newest
// reading came and a warning when none has come for an hour. Read again every minute.

import { useMemo } from 'react'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { Card } from '@/components/ui'
import { LIVE_REFRESH_MS, useTedEnergy } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import type { TedResponse } from '@/lib/tedEnergy'
import { cn } from '@/lib/utils'
import { SLOT_MS, averageWholeDay, extremes, isStale, kwOf, linesOfMeters, metersOf, newestAt, quartersOf, sumBySlot, todayByMeter, totalOf } from './derive'
import { EnergyCard, Empty, KindProblem, PulseDot, TabFrame, dataOf, lineOrder, useNow } from './common'
import { Gauge, Sparkline, TimeChart, TONES, toneAt } from './charts'
import { agoIn, dateTimeIn, fmtNum, fmtShare, plural, timeIn, zoneName } from './format'

export const LIVE_KINDS = ['sensorStatus', 'projectDetails', 'last30'] as const
export type LiveData = TedResponse<(typeof LIVE_KINDS)[number]>

const NO_LINE = 'No line'

export function LiveTab() {
  const { factoryTimeZone } = useAuth()
  const query = useTedEnergy(LIVE_KINDS, {}, { refetchInterval: LIVE_REFRESH_MS })
  // The stale warning and "7 min ago" follow the clock, not only the reads.
  const now = useNow()
  return (
    <TabFrame query={query} timeZone={factoryTimeZone} skeleton="live">
      {(data) => <LiveView data={data} now={now} timeZone={factoryTimeZone} />}
    </TabFrame>
  )
}

export function LiveView({ data, now, timeZone }: { data: LiveData; now: Date; timeZone: string }) {
  const status = data.results.sensorStatus
  const v = useMemo(() => {
    const readings = dataOf(status) ?? []
    const meters = metersOf(dataOf(data.results.projectDetails))
    const meterOf = new Map(meters.map((m) => [m.sensorId, m]))
    const today = data.fetchedAt.slice(0, 10)
    const quarters = quartersOf(today)
    const known = sumBySlot(readings)
    const total = new Map(known.map((s) => [s.at, s.value]))
    const curve = quarters.map((q) => (total.has(q) ? kwOf(total.get(q)!) : null))
    const newest = newestAt(readings)
    const peak = extremes(known)?.max ?? null
    const usualDay = averageWholeDay((dataOf(data.results.last30) ?? []).slice(-8), today)
    const byMeter = todayByMeter(readings)
    const ids = [...new Set([...meters.map((m) => m.sensorId), ...byMeter.keys()])]
    const sofar = quarters.slice(0, quarters.indexOf(newest ?? '') + 1)
    const tiles = ids.map((id) => {
      const m = meterOf.get(id)
      const t = byMeter.get(id)
      const at = new Map((t?.slots ?? []).map((s) => [s.at, s.value]))
      return {
        id,
        name: m?.name ?? t?.name ?? String(id),
        lineId: m?.lineId ?? 0,
        line: m?.line ?? NO_LINE,
        latest: t?.latest ?? null,
        // Late: more than one reading behind the factory's newest (a line often lags a quarter of an hour).
        late: !!(t?.latest && newest && Date.parse(newest) - Date.parse(t.latest.at) > SLOT_MS),
        outliers: t?.outliers.length ?? 0,
        slots: sofar.map((q) => at.get(q) ?? null),
      }
    })
    const outliers = readings.filter((r) => r.outlier).sort((a, b) => (a.at < b.at ? 1 : -1))
    return {
      readings, quarters, curve, newest, peak, tiles, outliers, meterOf,
      usualKw: usualDay === null ? null : usualDay / 24,
      lines: linesOfMeters(tiles.map((t) => ({ lineId: t.lineId, line: t.line }))),
      latestKw: newest ? kwOf(total.get(newest) ?? 0) : null,
      order: lineOrder(tiles.map((t) => t.lineId)),
      dayTotal: totalOf(readings),
      labels: quarters.map((q) => timeIn(q, timeZone)),
      titles: quarters.map((q) => `${timeIn(q, timeZone)}–${timeIn(new Date(Date.parse(q) + SLOT_MS).toISOString(), timeZone)}`),
    }
  }, [data, status, timeZone])

  if (!status) return null
  if (!status.ok) return <KindProblem error={status.error} />
  const stale = isStale(v.newest, now)
  const reporting = v.tiles.filter((t) => t.latest && !t.late).length
  const startLocal = timeIn(v.quarters[0], timeZone)
  const nowIndex = v.newest ? v.quarters.indexOf(v.newest) : -1
  const peakIndex = v.peak ? v.quarters.indexOf(v.peak.at) : -1
  const ofPeak = v.latestKw !== null && v.peak && v.peak.value > 0 ? (v.latestKw / kwOf(v.peak.value)) * 100 : null

  return (
    <div className="space-y-4">
      {stale && (
        <div role="alert" className="flex items-start gap-3 rounded-xl bg-warning-50 p-4 text-sm text-warning-900 ring-1 ring-inset ring-warning-200 dark:bg-warning-500/10 dark:text-warning-100 dark:ring-warning-500/25">
          <AlertTriangle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-warning-600 dark:text-warning-300" />
          <div>
            <p className="font-semibold">The readings are out of date</p>
            <p className="mt-0.5">
              {v.newest ? (
                <>
                  The newest reading from TedEn is from <b className="tabular-nums">{dateTimeIn(v.newest, timeZone)}</b> ({agoIn(v.newest, now)}). TedEn should write one every 15 minutes: the meters or their connection may be down.
                </>
              ) : (
                'TedEn has sent no reading today yet.'
              )}
            </p>
          </div>
        </div>
      )}

      {v.readings.length === 0 ? (
        <Empty height={220}>No readings from TedEn today yet. TedEn’s day starts at 00:00 UTC ({startLocal} {zoneName(timeZone)}); the first reading comes 15 minutes later.</Empty>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Card className="flex flex-col p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-slate-900 dark:text-white">Load now</h2>
              <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold', stale ? 'bg-warning-50 text-warning-800 dark:bg-warning-500/10 dark:text-warning-300' : 'bg-success-50 text-success-700 dark:bg-success-500/10 dark:text-success-400')}>
                <PulseDot tone={stale ? 'stale' : 'fresh'} />
                {stale ? 'Stale' : 'Live'}
              </span>
            </div>
            <div className="mt-4">
              <Gauge value={v.latestKw} max={v.peak ? kwOf(v.peak.value) : 0} label={`Load now ${fmtNum(v.latestKw)} kW${ofPeak !== null ? `, ${fmtShare(ofPeak)} of today's peak` : ''}`}>
                <span className="text-4xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white">{fmtNum(v.latestKw)}</span>
                <span className="text-sm font-medium text-slate-500 dark:text-slate-400">kW</span>
              </Gauge>
              <div className="mx-auto mt-1 flex max-w-[17rem] justify-between text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                <span>0</span>
                <span>Today’s peak {v.peak ? fmtNum(kwOf(v.peak.value)) : '—'}</span>
              </div>
            </div>
            <p className="mt-3 text-center text-sm text-slate-600 dark:text-slate-300">
              {ofPeak !== null && v.peak ? `${fmtShare(ofPeak)} of today’s peak, reached at ${timeIn(v.peak.at, timeZone)}.` : 'No peak yet today.'}
            </p>
            <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-100 pt-4 text-center dark:border-slate-800">
              <div>
                <dt className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Today so far</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-white">{fmtNum(v.dayTotal)} kWh</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Newest reading</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-white">{v.newest ? timeIn(v.newest, timeZone) : '—'}</dd>
                {v.newest && <dd className="text-[11px] text-slate-500 dark:text-slate-400">{agoIn(v.newest, now)}</dd>}
              </div>
              <div>
                <dt className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Reporting</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                  {reporting} of {v.tiles.length}
                </dd>
              </div>
            </dl>
          </Card>

          <EnergyCard
            title="Load today, every 15 minutes"
            subtitle={`The whole factory in kW (each 15-minute reading × 4), across TedEn’s day: ${startLocal} to ${startLocal} ${zoneName(timeZone)}.${v.usualKw !== null ? ' The line marks the average load of the last 7 full days.' : ''}`}
          >
            <TimeChart
              unit="kW"
              height={260}
              labels={v.labels}
              titles={v.titles}
              ticks={v.quarters.flatMap((_, i) => (i % 16 === 0 ? [i] : []))}
              series={[{ key: 'kw', label: 'Load', values: v.curve, tone: TONES[0] }]}
              reference={v.usualKw !== null ? { value: v.usualKw, label: '7-day average load' } : undefined}
              markers={[
                ...(peakIndex >= 0 && peakIndex !== nowIndex ? [{ index: peakIndex, series: 'kw', label: `Peak ${fmtNum(kwOf(v.peak!.value))}`, tone: 'peak' as const }] : []),
                ...(nowIndex >= 0 ? [{ index: nowIndex, series: 'kw', label: `Now ${fmtNum(v.latestKw)}`, tone: 'now' as const }] : []),
              ]}
              summary={`The factory's load every 15 minutes today: now ${fmtNum(v.latestKw)} kW at ${v.newest ? timeIn(v.newest, timeZone) : '—'}${v.peak ? `, peak ${fmtNum(kwOf(v.peak.value))} kW at ${timeIn(v.peak.at, timeZone)}` : ''}.`}
            />
          </EnergyCard>
        </div>
      )}

      {v.outliers.length === 0 ? (
        <p role="status" className="flex items-center gap-2 rounded-xl bg-success-50 px-4 py-2.5 text-sm text-success-800 ring-1 ring-inset ring-success-200 dark:bg-success-500/10 dark:text-success-300 dark:ring-success-500/25">
          <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0" />
          No outliers today: TedEn has flagged no reading as unusual.
        </p>
      ) : (
        <EnergyCard title="Outlier alerts" subtitle="Readings TedEn flagged as unusual today, newest first">
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {v.outliers.map((o) => (
              <li key={`${o.sensorId}-${o.at}`} className="flex items-start gap-3 rounded-xl bg-rose-50/70 p-3 ring-1 ring-inset ring-rose-200 dark:bg-rose-500/10 dark:ring-rose-500/30">
                <AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    <bdi>{v.meterOf.get(o.sensorId)?.name ?? o.name}</bdi>
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    <span className="tabular-nums">{timeIn(o.at, timeZone)}</span> · {fmtNum(o.value)} kWh in 15 minutes ({fmtNum(kwOf(o.value))} kW)
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </EnergyCard>
      )}

      <EnergyCard title="Every meter now" subtitle={`Each meter’s newest reading as a load in kW, and its day so far. ${plural(v.tiles.length, 'meter')}, read again every minute.`}>
        {v.tiles.length === 0 ? (
          <Empty>No meters.</Empty>
        ) : (
          <div className="space-y-4">
            {v.lines.map(({ id, name }) => (
              <section key={id} aria-label={name}>
                <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <i aria-hidden className={cn('inline-block h-2.5 w-2.5 rounded-sm', toneAt(v.order(id)).bg)} />
                  {name}
                </h3>
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                  {v.tiles
                    .filter((t) => t.lineId === id)
                    .sort((a, b) => (b.latest?.value ?? -1) - (a.latest?.value ?? -1))
                    .map((t) => (
                      <li key={t.id} className={cn('min-w-0 rounded-xl p-3 ring-1 ring-inset', t.outliers ? 'bg-rose-50/60 ring-rose-200 dark:bg-rose-500/10 dark:ring-rose-500/30' : 'bg-slate-50/70 ring-slate-100 dark:bg-slate-800/40 dark:ring-slate-800')}>
                        <div className="flex items-start justify-between gap-1">
                          <p className="truncate text-sm font-medium text-slate-900 dark:text-white" title={t.name}>
                            {t.name}
                          </p>
                          <TileState late={t.late} none={!t.latest} outliers={t.outliers} at={t.latest ? timeIn(t.latest.at, timeZone) : ''} />
                        </div>
                        <p className="mt-1 text-lg font-semibold tabular-nums text-slate-900 dark:text-white">
                          {t.latest ? fmtNum(kwOf(t.latest.value)) : '—'}
                          {t.latest && <span className="ms-1 text-xs font-normal text-slate-500 dark:text-slate-400">kW</span>}
                        </p>
                        <Sparkline values={t.slots} tone={toneAt(v.order(t.lineId))} height={22} className="mt-1" />
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </EnergyCard>
    </div>
  )
}

function TileState({ late, none, outliers, at }: { late: boolean; none: boolean; outliers: number; at: string }) {
  if (none) return <span className="shrink-0 rounded px-1 text-[10px] font-semibold uppercase text-slate-500 ring-1 ring-inset ring-slate-300 dark:text-slate-400 dark:ring-slate-600">No data</span>
  if (outliers) return <span className="shrink-0 rounded bg-rose-600 px-1 text-[10px] font-semibold uppercase text-white">Outlier</span>
  if (late) return <span data-tip="Its newest reading is older than the factory's" className="shrink-0 rounded bg-warning-100 px-1 text-[10px] font-semibold text-warning-800 dark:bg-warning-500/15 dark:text-warning-300">Late · {at}</span>
  return (
    <span className="mt-1 inline-flex shrink-0 items-center" data-tip="Reporting">
      <i aria-hidden className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
      <span className="sr-only">Reporting</span>
    </span>
  )
}

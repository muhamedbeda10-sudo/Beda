// ============================================================================
// Energy (a trial): the factory's electricity from its meters in TedEn CP —
// how this month is going, every machine, the production lines, cost,
// trends and the load now. Read-only, through the n8n proxy
// (lib/tedEnergy.ts); it changes nothing anywhere. A header says when the
// figures were read, refreshes them, and tells what they are.
// ============================================================================

import { useRef, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { Activity, Coins, Cpu, Factory, Info, LayoutDashboard, LineChart, RefreshCw, Zap } from 'lucide-react'
import { SectionTabs, type SectionTab } from '@/components/layout/SectionTabs'
import { FloatingPanel } from '@/components/dashboard/filters'
import { OverviewTab } from '@/components/energy/OverviewTab'
import { MachinesTab } from '@/components/energy/MachinesTab'
import { LinesTab } from '@/components/energy/LinesTab'
import { CostTab } from '@/components/energy/CostTab'
import { TrendsTab } from '@/components/energy/TrendsTab'
import { LiveTab } from '@/components/energy/LiveTab'
import { PulseDot, useNow } from '@/components/energy/common'
import { SLOT_MS } from '@/components/energy/derive'
import { agoIn, dateTimeIn, timeIn, zoneName } from '@/components/energy/format'
import { ENERGY_KEY, useEnergyFreshness } from '@/services/energy'
import { useAuth } from '@/store/AuthContext'
import { cn } from '@/lib/utils'

interface Part extends SectionTab {
  render: () => JSX.Element
}

export const ENERGY_PARTS: readonly Part[] = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard, hint: 'This month against the last, what stands out, and where the energy goes', render: () => <OverviewTab /> },
  { key: 'machines', label: 'Machines', icon: Cpu, hint: 'Every metered machine, today and over the last 7 days, against its usual', render: () => <MachinesTab /> },
  { key: 'lines', label: 'Lines', icon: Factory, hint: 'The production lines side by side: today, the week, cost and categories', render: () => <LinesTab /> },
  { key: 'cost', label: 'Cost', icon: Coins, hint: 'Cost so far, the month-end estimate, and what a kWh costs', render: () => <CostTab /> },
  { key: 'trends', label: 'Trends', icon: LineChart, hint: 'Months, the last 30 days, weekdays and today’s peak hours', render: () => <TrendsTab /> },
  { key: 'live', label: 'Live', icon: Activity, hint: 'The load now, today every 15 minutes, and every meter’s state', render: () => <LiveTab /> },
]

/** The overview is the tab opened bare; every other part has its own address. */
const pathOf = (key: string) => (key === 'overview' ? '/energy' : `/energy/${key}`)

/**
 * The header's controls: when the figures shown were read (a dot pulsing while fresh, and the time ago — or that a
 * read failed), Refresh, and About this data. Apart from the page, so a read starting or ending redraws them alone.
 */
function HeaderActions({ timeZone }: { timeZone: string }) {
  const client = useQueryClient()
  const fetching = useIsFetching({ queryKey: ENERGY_KEY }) > 0
  return (
    <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
      <span className="min-w-0 flex-1 sm:flex-none">
        <FreshnessPill timeZone={timeZone} />
      </span>
      <button
        type="button"
        onClick={() => void client.invalidateQueries({ queryKey: ENERGY_KEY })}
        disabled={fetching}
        aria-label="Refresh the figures"
        className="btn-secondary h-10 min-h-0 gap-1.5 px-3 py-0 text-13 touch:h-11 touch:min-w-[44px]"
      >
        <RefreshCw aria-hidden className={cn('h-4 w-4', fetching && 'animate-spin')} />
        <span className="hidden sm:inline">{fetching ? 'Refreshing…' : 'Refresh'}</span>
      </button>
      <AboutData timeZone={timeZone} />
    </div>
  )
}

function FreshnessPill({ timeZone }: { timeZone: string }) {
  const now = useNow(30_000)
  const { fetchedAt, failed, failedSections } = useEnergyFreshness()
  const old = fetchedAt ? now.getTime() - Date.parse(fetchedAt) > SLOT_MS : false
  const partial = failedSections.length > 0
  const tone = failed || partial ? 'warn' : !fetchedAt || old ? 'old' : 'fresh'
  return (
    <span
      role="status"
      data-tip={fetchedAt ? `Read from TedEn ${dateTimeIn(fetchedAt, timeZone)}` : undefined}
      className={cn(
        'inline-flex min-h-10 min-w-0 items-center gap-2 rounded-lg px-3 py-1 text-xs font-medium ring-1 ring-inset touch:min-h-[44px]',
        tone === 'warn' ? 'bg-warning-50 text-warning-800 ring-warning-200 dark:bg-warning-500/10 dark:text-warning-200 dark:ring-warning-500/25' : 'bg-white text-slate-600 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700',
      )}
    >
      <PulseDot tone={tone === 'warn' ? 'stale' : tone === 'old' ? 'none' : 'fresh'} />
      <span className={cn(partial ? 'min-w-0' : 'truncate')}>
        {partial ? <>Partial data <span className="block text-[11px]">Missing {failedSections.join(', ')}</span></> : !fetchedAt ? (failed ? 'Couldn’t reach TedEn' : 'Reading TedEn…') : failed ? `Couldn’t refresh · read ${agoIn(fetchedAt, now)}` : `Updated ${agoIn(fetchedAt, now)}`}
      </span>
    </span>
  )
}

/** What the figures are, in one place: the source, the resolution, the days and times, the cost, and TedEn's quirks. */
function AboutData({ timeZone }: { timeZone: string }) {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const dayStart = timeIn(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`, timeZone)
  const zone = zoneName(timeZone)
  const item = (title: string, text: string) => (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{title}</dt>
      <dd className="mt-0.5 text-13 leading-relaxed text-slate-700 dark:text-slate-200">{text}</dd>
    </div>
  )
  return (
    <>
      <button ref={anchor} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog" className="btn-secondary h-10 min-h-0 gap-1.5 px-3 py-0 text-13 touch:h-11 touch:min-w-[44px]">
        <Info aria-hidden className="h-4 w-4" />
        <span className="hidden sm:inline">About this data</span>
        <span className="sr-only sm:hidden">About this data</span>
      </button>
      <FloatingPanel anchor={anchor} open={open} onClose={() => setOpen(false)} width={380} label="About this data">
        <dl className="space-y-3 p-3">
          {item('Source', 'The factory’s meters in TedEn CP, read through a read-only link. These pages change nothing in TedEn.')}
          {item('Resolution', 'Every meter sends a reading every 15 minutes. A load in kW is a 15-minute reading × 4.')}
          {item('Days and times', `TedEn’s days and months run on UTC: a day starts at 00:00 UTC, ${dayStart} ${zone}. Times on these pages are ${zone}.`)}
          {item('Cost', 'As TedEn reports it; TedEn states no currency, so none is shown. Cost per kWh is worked out (cost ÷ kWh). Month-end figures are estimates at the month’s pace so far, always drawn dashed.')}
          {item('Known gaps', 'A month TedEn has no figures for shows as a gap, never a zero, and is named under its chart. TedEn’s monthly totals by line don’t add up to the factory’s. Today is still filling in. TedEn serves today’s 15-minute readings only, so there is no curve for yesterday.')}
          {item('Refresh', 'Live reads again every minute; the other tabs when you come back to the window, or with Refresh.')}
        </dl>
      </FloatingPanel>
    </>
  )
}

export function EnergyPage() {
  const { section } = useParams()
  const { factoryTimeZone } = useAuth()
  const current = ENERGY_PARTS.find((p) => p.key === (section ?? 'overview'))
  if (!current || section === 'overview') return <Navigate to="/energy" replace />
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-600 text-white shadow-glow">
            <Zap aria-hidden className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">Energy</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">Factory electricity from TedEn meters · {zoneName(factoryTimeZone)}</p>
          </div>
        </div>
        <HeaderActions timeZone={factoryTimeZone} />
      </header>
      <SectionTabs name="Energy" tabs={ENERGY_PARTS} current={current} pathOf={pathOf} />
      <div key={current.key} className="min-w-0 animate-page-in">
        {current.render()}
      </div>
    </div>
  )
}

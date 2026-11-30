// ============================================================================
// The Energy pages' reads from TedEn (lib/tedEnergy.ts), through React Query:
// one request per set of kinds a tab shows, cached by its kinds and
// parameters. TedEn writes a reading every 15 minutes; the Live tab asks
// again every minute, the others when the window is looked at again.
// ============================================================================

import { useSyncExternalStore } from 'react'
import { useQueries, useQuery, useQueryClient, type QueryCache } from '@tanstack/react-query'
import { fetchTedEnergy, type TedKind, type TedParams, type TedResponse } from '@/lib/tedEnergy'

/** How often the Live tab reads again. */
export const LIVE_REFRESH_MS = 60_000
/** A read is fresh this long: tabs opened one after another within it share it. */
const STALE_MS = 60_000
/** Every Energy read's key starts with this: the section's Refresh reads them all again. */
export const ENERGY_KEY = ['energy'] as const

const query = <K extends TedKind>(kinds: readonly K[], params: TedParams, refetchInterval?: number, enabled = true) => ({
  queryKey: [...ENERGY_KEY, [...kinds].sort().join(','), params] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => fetchTedEnergy(kinds, params, signal),
  staleTime: STALE_MS,
  refetchInterval,
  enabled,
})

/** These kinds, in one request; `refetchInterval` to keep them current (the Live tab). */
export function useTedEnergy<K extends TedKind>(kinds: readonly K[], params: TedParams = {}, opts: { refetchInterval?: number; enabled?: boolean } = {}) {
  return useQuery<TedResponse<K>>(query(kinds, params, opts.refetchInterval, opts.enabled))
}

/** The same kinds for several parameter sets at once (a line's every category), a request each. */
export function useTedEnergyEach<K extends TedKind>(kinds: readonly K[], each: readonly TedParams[]) {
  return useQueries({ queries: each.map((params) => query(kinds, params)) })
}

const SECTION_LABELS: Record<TedKind, string> = {
  project: 'Project',
  projectDetails: 'Line and meter list',
  types: 'Reading types',
  cards: 'Month’s energy',
  costCard: 'Month’s cost',
  percent: 'Consumption change',
  totalCost: 'Monthly costs',
  monthlyConsumption: 'Monthly energy',
  comparePower: 'Energy comparison',
  compareCost: 'Cost comparison',
  last30: 'Daily energy',
  last30Power: 'Daily power',
  yearlyConsumption: 'Yearly energy',
  linesWeek: 'Lines’ weekly energy',
  linesMonth: 'Lines’ monthly energy',
  lineCost: 'Line costs',
  lineDaily: 'Line readings today',
  lineWeekly: 'Line readings this week',
  catDaily: 'Category readings today',
  catWeekly: 'Category readings this week',
  sensorStatus: 'Meter readings today',
  sensorToday: 'Machine readings today',
  sensorWeekly: 'Machine readings this week',
  allSensorsWeekly: 'Weekly meter readings',
}

type FreshnessSnapshot = [fetchedAt: string | null, failed: boolean, failedSections: string[]]

/** The oldest read on screen and any failures among the active Energy queries. */
export function energyFreshnessSnapshot(cache: QueryCache): FreshnessSnapshot {
  let oldest: string | null = null
  let failed = false
  const sections = new Set<string>()
  for (const query of cache.findAll({ queryKey: ENERGY_KEY, type: 'active' })) {
    const data = query.state.data as TedResponse<TedKind> | undefined
    if (data && (!oldest || data.fetchedAt < oldest)) oldest = data.fetchedAt
    if (query.state.status === 'error') failed = true
    for (const [kind, result] of Object.entries(data?.results ?? {})) {
      if (result?.ok === false) sections.add(SECTION_LABELS[kind as TedKind])
    }
  }
  return [oldest, failed, [...sections].sort()]
}

export function useEnergyFreshness() {
  const cache = useQueryClient().getQueryCache()
  const snapshot = useSyncExternalStore(
    (changed) => cache.subscribe(changed),
    () => JSON.stringify(energyFreshnessSnapshot(cache)),
    () => '[null,false,[]]',
  )
  const [fetchedAt, failed, failedSections] = JSON.parse(snapshot) as FreshnessSnapshot
  return { fetchedAt, failed, failedSections }
}

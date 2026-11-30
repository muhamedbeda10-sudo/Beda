// ============================================================================
// The Energy pages' reads from TedEn (lib/tedEnergy.ts), through React Query:
// one request per set of kinds a tab shows, cached by its kinds and
// parameters. TedEn writes a reading every 15 minutes; the Live tab asks
// again every minute, the others when the window is looked at again.
// ============================================================================

import { useSyncExternalStore } from 'react'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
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

/**
 * When the Energy figures on screen were read and whether any read in use failed, from React Query's cache: the
 * oldest moment the proxy read TedEn among the reads the page shows, and an error on any of them. It changes only
 * when one of those does.
 */
export function useEnergyFreshness(): { fetchedAt: string | null; failed: boolean } {
  const client = useQueryClient()
  const cache = client.getQueryCache()
  const key = useSyncExternalStore(
    (changed) => cache.subscribe(changed),
    () => {
      let oldest = ''
      let failed = false
      for (const q of cache.findAll({ queryKey: ENERGY_KEY, type: 'active' })) {
        const at = (q.state.data as { fetchedAt?: string } | undefined)?.fetchedAt
        if (at && (!oldest || at < oldest)) oldest = at
        if (q.state.status === 'error') failed = true
      }
      return `${oldest}|${failed}`
    },
    () => '|false',
  )
  const [at, failed] = key.split('|')
  return { fetchedAt: at || null, failed: failed === 'true' }
}

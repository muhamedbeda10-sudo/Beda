// ============================================================================
// The Energy pages' reads from TedEn (lib/tedEnergy.ts), through React Query:
// one request per set of kinds a tab shows, cached by its kinds and
// parameters. TedEn writes a reading every 15 minutes; the Live tab asks
// again every minute, the others when the window is looked at again.
// ============================================================================

import { useQueries, useQuery } from '@tanstack/react-query'
import { fetchTedEnergy, type TedKind, type TedParams, type TedResponse } from '@/lib/tedEnergy'

/** How often the Live tab reads again. */
export const LIVE_REFRESH_MS = 60_000
/** A read is fresh this long: tabs opened one after another within it share it. */
const STALE_MS = 60_000

const query = <K extends TedKind>(kinds: readonly K[], params: TedParams, refetchInterval?: number, enabled = true) => ({
  queryKey: ['energy', [...kinds].sort().join(','), params] as const,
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

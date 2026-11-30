import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { expect, it } from 'vitest'
import { parseResponse } from '@/lib/tedEnergy'
import { ENERGY_KEY, energyFreshnessSnapshot } from './energy'

it('reports failed kinds in successful active envelopes and clears them after recovery', () => {
  const client = new QueryClient()
  const fetchedAt = '2026-11-30T04:16:00.000Z'
  const envelope = (ok: boolean) => parseResponse(['lineWeekly'], {
    ok: true, fetchedAt, results: { lineWeekly: ok ? { ok, data: [] } : { ok, error: 'upstream failure' } },
  })
  const observe = (lineId: number) => {
    const queryKey = [...ENERGY_KEY, 'lineWeekly', { lineId }]
    const data = envelope(false)
    const observer = new QueryObserver(client, { queryKey, initialData: data, queryFn: () => data, staleTime: Infinity })
    return { queryKey, unsubscribe: observer.subscribe(() => {}) }
  }
  const first = observe(1)
  const second = observe(2)
  try {
    expect(client.getQueryState(first.queryKey)?.status).toBe('success')
    expect(energyFreshnessSnapshot(client.getQueryCache())).toEqual([fetchedAt, false, ['Line readings this week']])
    second.unsubscribe()
    client.setQueryData(first.queryKey, envelope(true))
    expect(energyFreshnessSnapshot(client.getQueryCache())).toEqual([fetchedAt, false, []])
  } finally {
    first.unsubscribe()
    second.unsubscribe()
    client.clear()
  }
})

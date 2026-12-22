import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { QaAnalysis } from '@qc/shared/qaAnalysis'
import { api, qs } from '@/lib/api'

/** The registers' figures over a period; the last period stays drawn while the next is read. */
export function useQaAnalysis(from: string, to: string, enabled: boolean) {
  return useQuery({ queryKey: ['qa-analysis', from, to], queryFn: () => api<QaAnalysis>(`/qa/analysis${qs({ from, to })}`), enabled, placeholderData: keepPreviousData, staleTime: 0 })
}

// Forms: issuing a form, the forms issued so far, and the assistant's proposals on one.

import { useInfiniteQuery, useQuery, type QueryClient } from '@tanstack/react-query'
import type { FormAssistRequest, FormAssistResponse, IssuedForm, IssuedFormsResponse, IssueFormRequest } from '@qc/shared/issuedForms'
import { api, qs } from '@/lib/api'

const issuedKeys = { all: ['issued-forms'] as const, list: (f: IssuedFilters) => ['issued-forms', 'list', f] as const, one: (id: string) => ['issued-forms', id] as const }

export interface IssuedFilters {
  q?: string
  from?: string
  to?: string
}

export function useIssuedForms(filters: IssuedFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: issuedKeys.list(filters),
    queryFn: ({ pageParam }) => api<IssuedFormsResponse>(`/issued-forms${qs({ ...filters, before: pageParam })}`),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.forms.at(-1)?.number : undefined),
    enabled,
  })
}

/** An issued form whole; it never changes. */
export function useIssuedForm(id: string | null) {
  return useQuery({ queryKey: issuedKeys.one(id ?? ''), queryFn: () => api<IssuedForm>(`/issued-forms/${encodeURIComponent(id ?? '')}`), enabled: id !== null, staleTime: Infinity })
}

export async function issueForm(qc: QueryClient, body: IssueFormRequest): Promise<IssuedForm> {
  const issued = await api<IssuedForm>('/issued-forms', { method: 'POST', body })
  qc.setQueryData(issuedKeys.one(issued.id), issued)
  void qc.invalidateQueries({ queryKey: [...issuedKeys.all, 'list'] })
  return issued
}

export const askFormAssist = (body: FormAssistRequest, signal?: AbortSignal): Promise<FormAssistResponse> => api<FormAssistResponse>('/issued-forms/assist', { method: 'POST', body, signal })
